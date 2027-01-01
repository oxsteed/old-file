'use strict';

// Leg 2 is staged, NOT activated. A distinct reviewed source release may
// change this constant only after the owner validates current production
// sweep + full authenticated ciphertext/blind-index congruence evidence,
// key continuity, all runtime reader inventory dispositions and rollout.
// No environment variable, dry-run, request or local test can enable it.
// Candidate 1: primary password login, MFA completion, refresh and login-mode
// switch only. Shared auth middleware, OTP/recovery, passkey, phone/email
// change, and other readers remain on the separately reviewed legacy paths.
// The aggregate flag reports ALL readers and must stay false until then.
// OTP/password recovery has a separate review and activation; no request or
// environment override, no automatic promotion from the primary-session cohort.
// Strict recovery mandates a current recipient recheck; strict OTP issuance/
// consumption also refuses unless verificationResendReads has been selected.
// Required/optional request identity hydration and authenticated/staff
// verification resends are independently gated. User passkey authentication
// challenge-generation binding is a separate disabled prerequisite, not
// activation of a contact reader or the completed passkey flow. Direct
// post-WebAuthn commit is a separate disabled prerequisite and does not
// include the MFA/admin continuation.
// Independent admin actor and self-profile gates. Self-profile requires strict actor admission;
// neither activates cross-entity search, shared authentication or audit collection.
module.exports = Object.freeze({ encryptedReads: false, primarySessionReads: true, recoveryReads: true, sharedAuthReads: false, verificationResendReads: true, userPasskeyChallengeBinding: false, userPasskeyPostVerifyCommit: false, adminAuthReads: true, adminProfileReads: true, adminDiditStalledReads: true, selfProfileContactWrites: true, adminMessageRecipientReads: false, adminPermissionGrantReads: false });
