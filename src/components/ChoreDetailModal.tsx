import React, { useEffect, useState } from 'react';
import { 
  ActivityIndicator, 
  Alert, 
  Image, 
  Keyboard,
  KeyboardAvoidingView,
  Modal, 
  Platform,
  ScrollView, 
  StyleSheet, 
  Text, 
  TextInput, 
  TouchableOpacity, 
  View 
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { db } from '../firebase';
import { doc, updateDoc, deleteDoc } from "@react-native-firebase/firestore";
import { Chore, Profile } from '../types';
import { namesMatch } from '../utils/nameMatch';
import { choreIcon } from '../utils/choreIcon';
import { toDate } from '../utils/date';
import { cardShadow, colors, field, fonts, placeholderColor, radii, text } from '../theme';

interface ChoreDetailModalProps {
  visible: boolean;
  chore: Chore | null;
  profile: Profile;
  onClose: () => void;
  onUploadProof: (chore: Chore) => Promise<void>;
  onApprove: (chore: Chore) => Promise<void>;
  onRedo: (chore: Chore, feedback: string) => Promise<void>;
  /** Turn down a kid's extra chore (extras get Decline instead of Needs Redo). */
  onDecline?: (chore: Chore) => Promise<void>;
  uploading: boolean;
  deciding?: boolean;
}

// Same wording as the chore cards: "Due Fri, Dec 18, 5:00 PM".
const dueLine = (chore: Chore) => {
  if (chore.isExtra) return `Extra chore${chore.extraDateKey ? ` · turned in ${chore.extraDateKey}` : ''}`;
  const dueAt = toDate(chore.dueAt);
  if (!dueAt) return 'Any time';
  return `Due ${dueAt.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
};

export const ChoreDetailModal: React.FC<ChoreDetailModalProps> = ({
  visible,
  chore,
  profile,
  onClose,
  onUploadProof,
  onApprove,
  onRedo,
  onDecline,
  uploading,
  deciding = false,
}) => {
  const insets = useSafeAreaInsets();
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editPoints, setEditPoints] = useState("0");
  const [showRedoForm, setShowRedoForm] = useState(false);
  const [redoFeedback, setRedoFeedback] = useState('');
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    setShowRedoForm(false);
    setRedoFeedback('');
    setIsEditing(false);
    setPreviewPhotoUrl(null);
  }, [chore?.id, visible]);

  if (!chore) return null;
  const isAssignee = Boolean(
    (chore.assignedToUid && chore.assignedToUid === profile.uid) ||
    namesMatch(chore.assignedTo, profile.displayName)
  );
  const isBountyAvailable =
    Boolean(chore.isBounty) &&
    !chore.assignedToUid &&
    chore.status !== 'submitted' &&
    chore.status !== 'approved';
  const canActOnChore = isAssignee || isBountyAvailable;
  // A typed-in extra starts at 0 points; the parent picks points on the Review
  // card (or with Edit Details) before it can be approved.
  const needsPoints = chore.isExtra === true && chore.extraSource === 'custom' && !(Number(chore.points) > 0);

  const handleUpdate = async () => {
    try {
      await updateDoc(doc(db, "chores", chore.id), {
        title: editTitle.trim(),
        points: parseInt(editPoints) || 0,
      });
      setIsEditing(false);
    } catch {
      Alert.alert("Error", "Update failed.");
    }
  };

  const handleDelete = async () => {
    Alert.alert("Delete", "Are you sure?", [
      { text: "Cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
        try {
          await deleteDoc(doc(db, "chores", chore.id));
          onClose();
        } catch {
          Alert.alert("Error", "Delete failed.");
        }
      }}
    ]);
  };

  const toggleStep = async (idx: number) => {
    const updated = [...(chore.steps || [])];
    updated[idx] = updated[idx].startsWith("✓ ") ? updated[idx].substring(2) : "✓ " + updated[idx];
    try {
      await updateDoc(doc(db, "chores", chore.id), { 
        steps: updated, 
        status: "in_progress" 
      });
    } catch (e) {
      console.error("Error toggling step:", e);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      statusBarTranslucent={previewPhotoUrl !== null}
      onRequestClose={() => {
        if (previewPhotoUrl) {
          setPreviewPhotoUrl(null);
        } else if (showRedoForm || isEditing || Keyboard.isVisible()) {
          Keyboard.dismiss();
        } else if (!uploading) {
          onClose();
        }
      }}
    >
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={[styles.modalContent, { paddingBottom: 16 + insets.bottom }]}>
          <View style={styles.modalHeader}>
            {isEditing ? (
              <Text style={styles.modalTitle}>Edit Chore</Text>
            ) : (
              <View style={styles.heroRow}>
                <View style={[styles.heroIcon, chore.isBounty && styles.heroIconBounty]}>
                  <Ionicons name={choreIcon(chore.title)} size={26} color={colors.white} />
                </View>
                <View style={styles.heroCopy}>
                  <Text style={styles.heroTitle}>{chore.title}</Text>
                  <Text style={styles.heroMeta}>{dueLine(chore)}</Text>
                </View>
                <View style={styles.pointsPill}>
                  <Ionicons name="star" size={14} color={colors.points} />
                  <Text style={styles.pointsPillText}>{needsPoints ? '?' : `+${chore.points}`}</Text>
                </View>
              </View>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.closeButton}
              onPress={() => { if (!uploading) { onClose(); setIsEditing(false); } }}
            >
              <Ionicons name="close" size={22} color={colors.ink} />
            </TouchableOpacity>
          </View>
          
          <ScrollView keyboardShouldPersistTaps="handled">
            {!isEditing ? (
              <>
                {chore.description ? (
                  <Text style={styles.description}>{chore.description}</Text>
                ) : null}
                
                {chore.steps && chore.steps.length > 0 && (
                  <View style={styles.stepsCard}>
                    <Text style={styles.detailLabel}>STEPS</Text>
                    {chore.steps.map((s, i) => (
                      <TouchableOpacity 
                        key={i} 
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: s.startsWith("✓ ") }}
                        style={styles.stepRow} 
                        disabled={!canActOnChore || chore.status === 'approved'} 
                        onPress={() => toggleStep(i)}
                      >
                        <View style={[styles.checkbox, s.startsWith("✓ ") && styles.checkboxActive]}>
                          {s.startsWith("✓ ") ? <Ionicons name="checkmark" size={16} color={colors.white} /> : null}
                        </View>
                        <Text style={[styles.stepText, s.startsWith("✓ ") && styles.stepTextDone]}>
                          {s.startsWith("✓ ") ? s.substring(2) : s}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {chore.status === 'redo' && chore.feedback ? (
                  <View style={styles.feedbackCard}>
                    <Text style={styles.feedbackLabel}>What needs another try</Text>
                    <Text style={styles.feedbackText}>{chore.feedback}</Text>
                  </View>
                ) : null}
                
                {chore.photoUrls && chore.photoUrls.length > 0 && (
                  <View style={styles.detailItem}>
                    <Text style={styles.detailLabel}>PROOF</Text>
                    <ScrollView horizontal>
                      {chore.photoUrls.map((url, index) => (
                        <TouchableOpacity
                          key={url}
                          accessibilityRole="button"
                          accessibilityLabel={`View proof photo ${index + 1} full screen`}
                          style={styles.galleryButton}
                          onPress={() => setPreviewPhotoUrl(url)}
                        >
                          <Image source={{ uri: url }} style={styles.galleryImage} />
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                    <Text style={styles.galleryHint}>Tap a photo to view it full screen.</Text>
                  </View>
                )}

                <View style={styles.modalActions}>
                  {chore.status !== 'approved' && chore.status !== 'submitted' && canActOnChore && (
                    <TouchableOpacity 
                      style={[styles.primaryBtn, uploading && { opacity: 0.7 }]} 
                      disabled={uploading} 
                      onPress={() => onUploadProof(chore)}
                    >
                      {uploading ? <ActivityIndicator color={colors.white} /> : <Text style={styles.primaryBtnText}>Complete & Submit</Text>}
                    </TouchableOpacity>
                  )}
                  
                  {profile.role === 'parent' && chore.status === 'submitted' && (
                    <View>
                      {showRedoForm ? (
                        <View style={styles.redoCard}>
                          <Text style={styles.inputLabel}>What specifically needs another try?</Text>
                          <TextInput
                            style={[styles.input, styles.redoInput]}
                            value={redoFeedback}
                            onChangeText={setRedoFeedback}
                            multiline
                            placeholder="Example: Please wipe the counter behind the toaster too."
                            placeholderTextColor={placeholderColor}
                          />
                          <View style={styles.row}>
                            <TouchableOpacity
                              accessibilityRole="button"
                              style={[styles.secondaryBtn, styles.flexButton, styles.buttonSpacer]}
                              disabled={deciding}
                              onPress={() => setShowRedoForm(false)}
                            >
                              <Text style={styles.secondaryBtnText}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              accessibilityRole="button"
                              style={[styles.redoBtn, styles.flexButton, deciding && styles.disabledBtn]}
                              disabled={deciding}
                              onPress={async () => {
                                await onRedo(chore, redoFeedback);
                              }}
                            >
                              <Text style={styles.primaryBtnText}>Send Back</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : (
                        <View>
                        {needsPoints ? (
                          <Text style={styles.galleryHint}>Set points on the Review card or with Edit Details, then approve.</Text>
                        ) : null}
                        <View style={styles.row}>
                          <TouchableOpacity
                            accessibilityRole="button"
                            style={[styles.secondaryBtn, styles.flexButton, styles.buttonSpacer]}
                            disabled={deciding}
                            onPress={() => {
                              if (chore.isExtra) {
                                if (onDecline) void onDecline(chore);
                              } else {
                                setShowRedoForm(true);
                              }
                            }}
                          >
                            <Text style={styles.secondaryBtnText}>{chore.isExtra ? 'Decline' : 'Needs Redo'}</Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            accessibilityRole="button"
                            style={[styles.approveBtn, styles.flexButton, (deciding || needsPoints) && styles.disabledBtn]}
                            disabled={deciding || needsPoints}
                            onPress={() => onApprove(chore)}
                          >
                            <Text style={styles.primaryBtnText}>
                              {needsPoints ? 'Pick points first' : chore.isExtra ? `Approve +${chore.points}` : 'Approve & Pay'}
                            </Text>
                          </TouchableOpacity>
                        </View>
                        </View>
                      )}
                    </View>
                  )}

                  {profile.role === 'parent' && (
                    <>
                      <TouchableOpacity 
                        style={[styles.secondaryBtn, { marginTop: 12 }]} 
                        onPress={() => {
                          setEditTitle(chore.title);
                          setEditPoints(String(chore.points || 0));
                          setIsEditing(true);
                        }}
                      >
                        <Text style={styles.secondaryBtnText}>Edit Details</Text>
                      </TouchableOpacity>
                      
                      <TouchableOpacity 
                        style={[styles.secondaryBtn, styles.deleteBtn]} 
                        onPress={handleDelete}
                      >
                        <Text style={[styles.secondaryBtnText, styles.deleteBtnText]}>Delete Chore</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </>
            ) : (
              <View style={styles.formCard}>
                <Text style={styles.inputLabel}>Title</Text>
                <TextInput style={styles.input} value={editTitle} onChangeText={setEditTitle} />
                <Text style={styles.inputLabel}>Points</Text>
                <TextInput style={styles.input} value={editPoints} onChangeText={setEditPoints} keyboardType="numeric" />
                <TouchableOpacity style={styles.primaryBtn} onPress={handleUpdate}>
                  <Text style={styles.primaryBtnText}>Save Changes</Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
        {previewPhotoUrl ? (
          <View style={styles.proofViewer}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Close full-screen proof photo"
              style={[styles.proofCloseButton, { top: insets.top + 12 }]}
              onPress={() => setPreviewPhotoUrl(null)}
            >
              <Text style={styles.proofCloseText}>Close</Text>
            </TouchableOpacity>
            <Image
              accessibilityLabel="Full-screen chore proof"
              source={{ uri: previewPhotoUrl }}
              style={styles.proofFullImage}
              resizeMode="contain"
            />
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalOverlay: { flex: 1, backgroundColor: 'rgba(27,27,58,0.45)', justifyContent: 'flex-end' },
  modalContent: { backgroundColor: colors.ground, borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl, paddingHorizontal: 20, paddingTop: 18, maxHeight: '90%' },
  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 },
  modalTitle: { ...text.screenTitle, flex: 1 },
  heroRow: { flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 10 },
  heroIcon: { width: 52, height: 52, borderRadius: 16, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  heroIconBounty: { backgroundColor: colors.bounty },
  heroCopy: { flex: 1, marginRight: 8 },
  heroTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 27, color: colors.ink },
  heroMeta: { ...text.meta, marginTop: 2 },
  pointsPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.pointsSoft, borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 5 },
  pointsPillText: { fontFamily: fonts.displayBold, fontSize: 15, color: colors.pointsInk },
  closeButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  description: { ...text.body, fontSize: 16, lineHeight: 23, marginBottom: 14 },
  stepsCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 16, marginBottom: 14, ...cardShadow },
  detailItem: { marginBottom: 16 },
  detailLabel: { ...text.eyebrow, marginBottom: 8 },
  stepRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingVertical: 4 },
  checkbox: { width: 28, height: 28, borderRadius: 9, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.ground, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  checkboxActive: { backgroundColor: colors.done, borderColor: colors.done },
  stepText: { flex: 1, fontFamily: fonts.bodyBold, fontSize: 16, color: colors.ink },
  stepTextDone: { textDecorationLine: 'line-through', color: colors.inkMuted },
  galleryButton: { marginRight: 10, borderRadius: radii.sm, overflow: 'hidden' },
  galleryImage: { width: 100, height: 100 },
  galleryHint: { ...text.meta, fontSize: 12, marginTop: 8 },
  proofViewer: { ...StyleSheet.absoluteFill, zIndex: 10, elevation: 10, backgroundColor: 'rgba(0, 0, 0, 0.97)', alignItems: 'center', justifyContent: 'center' },
  proofCloseButton: { position: 'absolute', top: 48, right: 20, zIndex: 1, borderRadius: 999, backgroundColor: 'rgba(15, 23, 42, 0.8)', paddingHorizontal: 18, paddingVertical: 10 },
  proofCloseText: { color: '#FFF', fontSize: 16, fontWeight: '700' },
  proofFullImage: { width: '100%', height: '100%' },
  modalActions: { marginTop: 6, marginBottom: 4 },
  primaryBtn: { backgroundColor: colors.primary, borderRadius: radii.md, paddingVertical: 16, alignItems: 'center', width: '100%' },
  primaryBtnText: { color: colors.white, fontFamily: fonts.displayBold, fontSize: 17 },
  secondaryBtn: { backgroundColor: colors.surface, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center', width: '100%', borderWidth: 2, borderColor: colors.line },
  secondaryBtnText: { color: colors.ink, fontFamily: fonts.bodyHeavy, fontSize: 15 },
  deleteBtn: { backgroundColor: colors.redoSoft, borderColor: colors.redoBorder, marginTop: 12 },
  deleteBtnText: { color: colors.redo },
  approveBtn: { backgroundColor: colors.done, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  redoBtn: { backgroundColor: colors.redo, borderRadius: radii.md, paddingVertical: 14, alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
  flexButton: { flex: 1, width: undefined },
  buttonSpacer: { marginRight: 8 },
  disabledBtn: { opacity: 0.6 },
  redoCard: { backgroundColor: colors.redoSoft, borderRadius: radii.md, padding: 14, borderWidth: 1, borderColor: colors.redoBorder },
  redoInput: { minHeight: 90, textAlignVertical: 'top' },
  feedbackCard: { backgroundColor: colors.redoSoft, borderRadius: radii.md, padding: 14, marginBottom: 14, borderWidth: 1, borderColor: colors.redoBorder },
  feedbackLabel: { ...text.eyebrow, color: colors.redo },
  feedbackText: { fontFamily: fonts.bodyBold, color: colors.ink, fontSize: 15, lineHeight: 21, marginTop: 5 },
  formCard: { backgroundColor: colors.surface, borderRadius: radii.lg, padding: 20, width: '100%', ...cardShadow },
  inputLabel: { ...text.label, marginTop: 12 },
  input: { ...field, marginBottom: 12 },
});
