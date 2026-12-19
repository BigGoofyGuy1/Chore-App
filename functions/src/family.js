const functions = require("firebase-functions/v1");
const { FieldValue, Timestamp } = require("firebase-admin/firestore");
const { db, publicOnCall } = require("./core");
const { generateCode, getMember, getParentMembership, hasVerifiedEmail, normalizeDisplayName, normalizeKnownRole, normalizeName, normalizePushToken, requireVerifiedEmail } = require("./members");

const INVITE_TTL_HOURS_DEFAULT = 168; // 7 days
const INVITE_USES_DEFAULT = 1;

const repairMyMembershipHandler = async (_data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const uid = context.auth.uid;
  const memberRef = db.collection("members").doc(uid);
  const publicMemberRef = db.collection("membersPublic").doc(uid);

  return db.runTransaction(async (tx) => {
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Your family membership could not be found."
      );
    }

    const member = memberSnap.data();
    const familyCode = normalizeName(member.familyCode).toUpperCase();
    if (!familyCode) {
      throw new functions.https.HttpsError(
        "failed-precondition",
        "Your family membership is missing a family code."
      );
    }

    const publicMemberSnap = await tx.get(publicMemberRef);
    const familySnap = await tx.get(db.collection("families").doc(familyCode));
    const publicMember = publicMemberSnap.exists ? publicMemberSnap.data() : null;
    const family = familySnap.exists ? familySnap.data() : null;

    let role = normalizeKnownRole(member.role) || normalizeKnownRole(publicMember?.role);
    if (!role && family?.ownerUid === uid) {
      role = "parent";
    }
    if (!role) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Your family role could not be verified."
      );
    }

    const emailName = normalizeName(context.auth.token.email).split("@")[0];
    const displayName =
      normalizeName(member.displayName) ||
      normalizeName(publicMember?.displayName) ||
      emailName ||
      (role === "parent" ? "Parent" : "Family Member");
    const repairedMember = {
      ...member,
      uid,
      displayName,
      familyCode,
      role,
    };

    tx.set(memberRef, repairedMember, { merge: true });
    tx.set(
      publicMemberRef,
      { displayName, familyCode, role },
      { merge: true }
    );

    return repairedMember;
  });
};

exports.repairMyMembershipApi = publicOnCall(repairMyMembershipHandler);

const createFamilyHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  requireVerifiedEmail(context, "A verified parent email is required to create a family.");

  const displayName = normalizeDisplayName(data?.displayName);
  const pushToken = normalizePushToken(data?.pushToken);

  const uid = context.auth.uid;

  // Prevent creating multiple families for the same user.
  const existingMember = await getMember(uid);
  if (existingMember) {
    throw new functions.https.HttpsError("failed-precondition", "Member already exists.");
  }

  let familyCode = null;
  for (let i = 0; i < 5; i += 1) {
    const candidate = generateCode(8);
    const familyRef = db.collection("families").doc(candidate);

    try {
      await db.runTransaction(async (tx) => {
        const familySnap = await tx.get(familyRef);
        if (familySnap.exists) {
          throw new Error("code-exists");
        }

        const now = FieldValue.serverTimestamp();
        tx.set(familyRef, {
          familyCode: candidate,
          ownerUid: uid,
          createdAt: now,
        });

        const memberData = {
          uid,
          displayName,
          familyCode: candidate,
          role: "parent",
          points: 0,
        };
        tx.set(db.collection("members").doc(uid), memberData);
        tx.set(db.collection("memberPrivate").doc(uid), {
          familyCode: candidate,
          pushToken,
          updatedAt: now,
        });
        tx.set(db.collection("membersPublic").doc(uid), {
          displayName,
          role: "parent",
          familyCode: candidate,
        });
      });

      familyCode = candidate;
      break;
    } catch (err) {
      if (err && err.message === "code-exists") {
        continue;
      }
      throw new functions.https.HttpsError("internal", "Failed to create family.");
    }
  }

  if (!familyCode) {
    throw new functions.https.HttpsError("internal", "Unable to allocate family code.");
  }

  return { familyCode };
};

exports.createFamilyApi = publicOnCall(createFamilyHandler);

const createInviteHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const requestedFamilyCode = normalizeName(data?.familyCode).toUpperCase();
  const member = await getParentMembership(context.auth.uid, requestedFamilyCode);
  if (!member) {
    console.warn("Invite creation denied: parent membership not found", {
      uid: context.auth.uid,
      requestedFamilyCode: requestedFamilyCode || null,
    });
    throw new functions.https.HttpsError("permission-denied", "Parent access required.");
  }
  requireVerifiedEmail(context, "A verified parent email is required to create invites.");

  const role = data?.role === "parent" ? "parent" : "child";
  const ttlHours = Number.isFinite(data?.ttlHours) ? data.ttlHours : INVITE_TTL_HOURS_DEFAULT;
  const uses = Number.isFinite(data?.uses) ? data.uses : INVITE_USES_DEFAULT;
  if (ttlHours <= 0 || uses <= 0) {
    throw new functions.https.HttpsError("invalid-argument", "ttlHours and uses must be positive.");
  }

  let inviteCode = null;
  for (let i = 0; i < 5; i += 1) {
    const candidate = generateCode(7);
    const inviteRef = db.collection("invites").doc(candidate);
    try {
      await db.runTransaction(async (tx) => {
        const inviteSnap = await tx.get(inviteRef);
        if (inviteSnap.exists) {
          throw new Error("code-exists");
        }

        const expiresAt = Timestamp.fromDate(
          new Date(Date.now() + ttlHours * 60 * 60 * 1000)
        );

        tx.set(inviteRef, {
          code: candidate,
          familyCode: member.familyCode,
          role,
          usesRemaining: uses,
          createdBy: context.auth.uid,
          createdAt: FieldValue.serverTimestamp(),
          expiresAt,
        });
      });

      inviteCode = candidate;
      break;
    } catch (err) {
      if (err && err.message === "code-exists") {
        continue;
      }
      throw new functions.https.HttpsError("internal", "Failed to create invite.");
    }
  }

  if (!inviteCode) {
    throw new functions.https.HttpsError("internal", "Unable to allocate invite code.");
  }

  return { code: inviteCode };
};

exports.createInviteApi = publicOnCall(createInviteHandler);

const joinWithInviteHandler = async (data, context) => {
  if (!context.auth) {
    throw new functions.https.HttpsError("unauthenticated", "Sign in required.");
  }

  const displayName = normalizeDisplayName(data?.displayName);
  const code = normalizeName(data?.code).toUpperCase();
  if (!code) {
    throw new functions.https.HttpsError("invalid-argument", "code is required.");
  }
  const pushToken = normalizePushToken(data?.pushToken);

  const uid = context.auth.uid;
  const existingMember = await getMember(uid);
  if (existingMember) {
    throw new functions.https.HttpsError("failed-precondition", "Member already exists.");
  }

  const inviteRef = db.collection("invites").doc(code);

  const result = await db.runTransaction(async (tx) => {
    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists) {
      throw new functions.https.HttpsError("not-found", "Invite not found.");
    }

    const invite = inviteSnap.data();
    if (!invite || invite.usesRemaining <= 0) {
      throw new functions.https.HttpsError("failed-precondition", "Invite exhausted.");
    }
    if (invite.expiresAt && invite.expiresAt.toMillis() < Date.now()) {
      throw new functions.https.HttpsError("failed-precondition", "Invite expired.");
    }
    if (invite.role === "parent" && !hasVerifiedEmail(context)) {
      throw new functions.https.HttpsError(
        "permission-denied",
        "Parent invites require a verified email account."
      );
    }

    const memberData = {
      uid,
      displayName,
      familyCode: invite.familyCode,
      role: invite.role,
      points: 0,
    };

    tx.set(db.collection("members").doc(uid), memberData);
    tx.set(db.collection("memberPrivate").doc(uid), {
      familyCode: invite.familyCode,
      pushToken,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(db.collection("membersPublic").doc(uid), {
      displayName,
      role: invite.role,
      familyCode: invite.familyCode,
    });

    if (invite.usesRemaining === 1) {
      tx.delete(inviteRef);
    } else {
      tx.update(inviteRef, { usesRemaining: invite.usesRemaining - 1 });
    }

    return { familyCode: invite.familyCode, role: invite.role };
  });

  return result;
};

exports.joinWithInviteApi = publicOnCall(joinWithInviteHandler);
