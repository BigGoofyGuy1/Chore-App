import { useState } from 'react';
import { Alert } from 'react-native';
import { doc, collection, updateDoc, runTransaction, serverTimestamp } from '@react-native-firebase/firestore';
import { getDownloadURL, putFile, ref } from '@react-native-firebase/storage';
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { db, storage } from '../firebase';
import { Chore, Profile } from '../types';
import { triggerHapticSuccess } from '../utils/sendPushNotification';
import { namesMatch } from '../utils/nameMatch';
import { addConsistencyDay } from '../utils/schedule';
import { toDate } from '../utils/date';
import {
  notifyChoreDecision,
  notifyChoreSubmitted,
  submitExtraChore as submitExtraChoreCallable,
  SubmitExtraChoreParams,
} from '../utils/callableFunctions';
import { snapshotExists } from '../utils/firestoreSnapshot';

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function useChoreActions(profile: Profile | null, familyMembers: Profile[]) {
  const [uploading, setUploading] = useState(false);
  const [decidingChoreId, setDecidingChoreId] = useState<string | null>(null);

  const recordConsistencyDay = async (memberUid: string, doneAt: Date | null) => {
    if (!profile) return 0;

    return runTransaction(db, async (transaction) => {
      const memberRef = doc(collection(db, "members"), memberUid);
      const memberSnap = await transaction.get(memberRef);
      if (!snapshotExists(memberSnap)) throw new Error("Member does not exist.");

      const member = { uid: memberSnap.id, ...memberSnap.data() } as Profile;
      const result = addConsistencyDay(member.weeklyConsistency, doneAt);
      if (!result) return 0;
      const { next: nextConsistency, earnedBonus } = result;

      if (earnedBonus) {
        const bonusLogRef = doc(
          collection(db, "pointsLogs"),
          `weekly_consistency_${memberUid}_${nextConsistency.weekKey}`
        );
        const bonusLogSnap = await transaction.get(bonusLogRef);
        if (!snapshotExists(bonusLogSnap)) {
          transaction.update(memberRef, {
            weeklyConsistency: nextConsistency,
            points: (member.points || 0) + nextConsistency.bonusPoints,
          });
          transaction.set(bonusLogRef, {
            familyCode: member.familyCode,
            memberUid: member.uid,
            memberName: member.displayName,
            pointsDelta: nextConsistency.bonusPoints,
            note: `Weekly consistency bonus: ${nextConsistency.completedDays.length} chore days`,
            createdAt: serverTimestamp(),
            createdByUid: profile.uid,
            createdByName: profile.displayName,
            source: "weekly_consistency_bonus",
          });
          return nextConsistency.bonusPoints;
        }
      }

      transaction.update(memberRef, { weeklyConsistency: nextConsistency });
      return 0;
    });
  };

  /**
   * Approve a turned-in chore, or with `late` give credit for a missed
   * scheduled chore. Late credit pays the points but skips the weekly streak,
   * since the kid didn't do it on the day. `points` sets what a kid's extra
   * chore is worth in the same write (a typed-in extra starts at 0).
   */
  const handleApprove = async (chore: Chore, options: { late?: boolean; points?: number } = {}) => {
    if (!profile) return;
    const late = options.late === true;
    const pointsOverride = chore.isExtra && options.points !== undefined
      ? Math.max(0, Math.round(Number(options.points) || 0))
      : null;
    setDecidingChoreId(chore.id);
    try {
      const approval = await runTransaction(db, async (transaction) => {
        const choreRef = doc(collection(db, "chores"), chore.id);
        const logRef = doc(collection(db, "pointsLogs"), `chore_approved_${chore.id}`);
        const choreSnap = await transaction.get(choreRef);
        if (!snapshotExists(choreSnap)) throw new Error("Chore does not exist.");

        const latestChore = { id: choreSnap.id, ...choreSnap.data() } as Chore;
        if (latestChore.status !== (late ? "missed" : "submitted")) {
          throw new Error("This chore has already been decided.");
        }
        if (latestChore.familyCode !== profile.familyCode) {
          throw new Error("Chore belongs to another family.");
        }

        const recipientUid = latestChore.completedByUid || latestChore.assignedToUid;
        let childMember = recipientUid
          ? familyMembers.find(m => m.uid === recipientUid)
          : null;
        if (!childMember) {
          const name = latestChore.completedBy || latestChore.assignedTo;
          childMember = familyMembers.find(m => namesMatch(m.displayName, name));
        }
        if (!childMember || childMember.familyCode !== profile.familyCode) {
          throw new Error("The chore recipient is not a current family member.");
        }

        const memberRef = doc(collection(db, "members"), childMember.uid);
        const memberSnap = await transaction.get(memberRef);
        if (!snapshotExists(memberSnap)) throw new Error("Member does not exist!");

        const latestMember = { uid: memberSnap.id, ...memberSnap.data() } as Profile;
        if (latestMember.familyCode !== profile.familyCode) {
          throw new Error("The chore recipient is not in your family.");
        }

        const awardedPoints = pointsOverride ?? (Number(latestChore.points) || 0);
        if (awardedPoints < 0) throw new Error("Chore points cannot be negative.");
        const currentPoints = (memberSnap.data() as Profile).points || 0;
        const newPoints = currentPoints + awardedPoints;

        transaction.update(memberRef, { points: newPoints });
        transaction.update(choreRef, late
          ? { status: "approved", completedAt: serverTimestamp(), lateCredit: true }
          : { status: "approved", completedAt: serverTimestamp(), points: awardedPoints });
        transaction.set(logRef, {
          familyCode: childMember.familyCode,
          memberUid: childMember.uid,
          memberName: childMember.displayName,
          pointsDelta: awardedPoints,
          note: late
            ? `Done late: ${latestChore.title}`
            : latestChore.isExtra
              ? `Extra chore approved: ${latestChore.title}`
              : `Chore approved: ${latestChore.title}`,
          createdAt: serverTimestamp(),
          createdByUid: profile.uid,
          createdByName: profile.displayName,
          source: "chore_approved",
          choreId: latestChore.id,
        });

        return {
          member: childMember,
          points: awardedPoints,
          title: latestChore.title,
          // completedAt holds the kid's submit time until we overwrite it
          // with the approval time above, so grab it for the streak.
          submittedAt: toDate(latestChore.completedAt),
        };
      });

      // Points are already saved at this point, so a failure here must not
      // surface as "Approve failed". Log it and continue with no bonus.
      let consistencyBonus = 0;
      // Extras count too: the kid did a chore that day, unprompted.
      if (!late && (chore.isExtra || (!chore.isBounty && chore.required !== false))) {
        try {
          consistencyBonus = await recordConsistencyDay(approval.member.uid, approval.submittedAt);
        } catch (consistencyError) {
          console.warn("Consistency bonus update failed:", consistencyError);
        }
      }

      let notificationWarning: string | null = null;
      try {
        await notifyChoreDecision(chore.id, consistencyBonus);
      } catch (notificationError) {
        notificationWarning = getErrorMessage(
          notificationError,
          "The child notification could not be sent."
        );
        console.warn("Approval notification failed:", notificationError);
      }

      triggerHapticSuccess();
      if (notificationWarning) {
        Alert.alert(
          "Chore Approved",
          "Points were saved, but the child notification failed: " + notificationWarning
        );
      }
      return true;
    } catch (error: unknown) {
      console.error("Approve Error:", error);
      Alert.alert("Error", "Approve failed: " + getErrorMessage(error, "Unknown error"));
      return false;
    } finally {
      setDecidingChoreId(null);
    }
  };

  const handleRedo = async (chore: Chore, feedback: string) => {
    if (!profile) return false;
    const normalizedFeedback = feedback.trim();
    if (!normalizedFeedback) {
      Alert.alert("Feedback Required", "Tell them exactly what needs another try.");
      return false;
    }

    setDecidingChoreId(chore.id);
    try {
      await updateDoc(doc(collection(db, "chores"), chore.id), {
        status: "redo",
        feedback: normalizedFeedback,
      });

      let notificationWarning: string | null = null;
      try {
        await notifyChoreDecision(chore.id);
      } catch (notificationError) {
        notificationWarning = getErrorMessage(
          notificationError,
          "The child notification could not be sent."
        );
        console.warn("Redo notification failed:", notificationError);
      }
      if (notificationWarning) {
        Alert.alert(
          "Chore Sent Back",
          "Your feedback was saved, but the child notification failed: " + notificationWarning
        );
      }
      return true;    } catch (error: unknown) {
      console.error("Redo Error:", error);
      Alert.alert("Redo Failed", getErrorMessage(error, "Unable to send feedback."));
      return false;
    } finally {
      setDecidingChoreId(null);
    }
  };

  /** Turn down a kid's extra chore. No points move. */
  const handleDecline = async (chore: Chore, note = "") => {
    if (!profile || !chore.isExtra) return false;
    setDecidingChoreId(chore.id);
    try {
      await updateDoc(doc(collection(db, "chores"), chore.id), {
        status: "declined",
        feedback: note.trim(),
        declinedAt: serverTimestamp(),
      });
      try {
        await notifyChoreDecision(chore.id);
      } catch (notificationError) {
        console.warn("Decline notification failed:", notificationError);
      }
      return true;
    } catch (error: unknown) {
      console.error("Decline Error:", error);
      Alert.alert("Decline Failed", getErrorMessage(error, "Unable to decline this chore."));
      return false;
    } finally {
      setDecidingChoreId(null);
    }
  };

  const uploadProofPhotos = async (choreId: string, assets: Array<{ uri: string }>) => {
    if (!profile) return [];
    return Promise.all(assets.map(async (asset, i) => {
      const manipResult = await ImageManipulator.manipulateAsync(
        asset.uri,
        [{ resize: { width: 1200 } }],
        { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG }
      );
      const reference = ref(storage, `choreProofs/${profile.familyCode}/${choreId}/${Date.now()}-${i}.jpg`);
      await putFile(reference, manipResult.uri, {
        contentType: "image/jpeg",
        customMetadata: { choreId, uploaderUid: profile.uid },
      });
      return getDownloadURL(reference);
    }));
  };

  /**
   * A kid turns in a chore nobody assigned. The server makes the chore (with
   * points from the template, never from the kid); photos are attached after.
   */
  const submitExtraChore = async (params: SubmitExtraChoreParams, photos: Array<{ uri: string }> = []) => {
    if (!profile) return false;
    setUploading(true);
    try {
      const { choreId } = await submitExtraChoreCallable(params);

      let photoWarning: string | null = null;
      if (photos.length) {
        try {
          const urls = await uploadProofPhotos(choreId, photos.slice(0, 6));
          await updateDoc(doc(collection(db, "chores"), choreId), { photoUrls: urls });
        } catch (photoError) {
          photoWarning = getErrorMessage(photoError, "The photo could not be uploaded.");
          console.warn("Extra chore photo upload failed:", photoError);
        }
      }

      try {
        await notifyChoreSubmitted(choreId);
      } catch (notificationError) {
        console.warn("Parent notification failed:", notificationError);
      }

      triggerHapticSuccess();
      if (photoWarning) {
        Alert.alert("Sent Without Photo", "Your chore was sent, but the photo didn't upload: " + photoWarning);
      }
      return true;
    } catch (error: unknown) {
      console.error("Extra chore error:", error);
      Alert.alert("Couldn't Send", getErrorMessage(error, "Try again in a moment."));
      return false;
    } finally {
      setUploading(false);
    }
  };

  const uploadProof = async (chore: Chore) => {
    if (!profile) return;
    const res = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!res.granted) { Alert.alert("Required", "Access to photos is needed to upload proof."); return; }
    
    const picker = await ImagePicker.launchImageLibraryAsync({ 
      mediaTypes: ['images'],
      allowsMultipleSelection: true, 
      quality: 0.7 
    });
    
    if (picker.canceled || !picker.assets?.length) return;

    setUploading(true);
    try {
      const urls = await Promise.all(picker.assets.map(async (asset, i) => {
        // 1. Optimize image
        const manipResult = await ImageManipulator.manipulateAsync(
          asset.uri,
          [{ resize: { width: 1200 } }],
          { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG }
        );

        // 2. Prepare Storage Reference
        const fileName = `${Date.now()}-${i}.jpg`;
        const storagePath = `choreProofs/${profile.familyCode}/${chore.id}/${fileName}`;
        const reference = ref(storage, storagePath);

        // 3. Upload using putFile (Native optimized)
        await putFile(reference, manipResult.uri, {
          contentType: "image/jpeg",
          customMetadata: {
            choreId: chore.id,
            uploaderUid: profile.uid,
          },
        });
        
        // 4. Get Download URL
        return await getDownloadURL(reference);
      }));

      // 5. Update Firestore
      const updateData: Partial<Chore> = { 
        status: "submitted", 
        photoUrls: urls, 
        completedBy: profile.displayName,
        completedByUid: profile.uid,
        completedAt: serverTimestamp() 
      };
      if (chore.isBounty && !chore.assignedToUid) {
        updateData.assignedTo = profile.displayName;
        updateData.assignedToUid = profile.uid;
      }

      await updateDoc(doc(collection(db, "chores"), chore.id), updateData);

      // 6. Notify parents without exposing their device tokens to the child.
      let parentNotificationWarning: string | null = null;
      try {
        await notifyChoreSubmitted(chore.id);
      } catch (notificationError) {
        parentNotificationWarning = getErrorMessage(
          notificationError,
          "The parent notification could not be sent."
        );
        console.warn("Parent notification failed:", notificationError);
      }

      triggerHapticSuccess();
      if (parentNotificationWarning) {
        Alert.alert(
          "Chore Submitted",
          "Your proof was saved, but the parent notification failed: " + parentNotificationWarning
        );
      }
      return true;
    } catch (error: unknown) {
      console.error("Upload Error:", error);
      Alert.alert("Upload Failed", getErrorMessage(error, "An error occurred during upload."));
      return false;
    } finally {
      setUploading(false);
    }
  };

  return {
    handleApprove,
    handleRedo,
    handleDecline,
    uploadProof,
    submitExtraChore,
    uploading,
    decidingChoreId,
  };
}
