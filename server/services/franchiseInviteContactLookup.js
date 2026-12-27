'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const { normalizeEmail, userEmailBlindIndex } = require('../security/contactFields');

// The legacy invitations store contact rather than user_id. Resolve only the
// specified application's invitations; never decrypt all users or reuse an
// unverified blind-index match as a membership grant. Return parallel binding
// arrays, rechecked in the final membership query against the live invitation,
// current user blind index, and owning ID. No user contact is returned.
async function invitationContactBindings(queryable, applicationId, acceptedOnly) {
  if (!contactRead.encrypted) throw new Error('Encrypted invitation lookup unavailable');
  const { rows: inviteRows } = await queryable.query(
    `SELECT id, email FROM franchise_territory_invitations WHERE application_id = $1${acceptedOnly ? " AND status = 'accepted'" : ''}`,
    [applicationId],
  );
  const invites = inviteRows.filter(row => normalizeEmail(row.email));
  if (!invites.length) return [[], [], [], []];
  const candidates = [invites.map(row => row.id), invites.map(row => row.email), invites.map(row => userEmailBlindIndex(row.email))];
  const { rows } = await queryable.query(
    `SELECT i.id AS invitation_id, i.email AS invite_email, u.id, ${contactRead.project(['email'], 'u')}
       FROM franchise_territory_invitations i
       JOIN unnest($2::uuid[], $3::text[], $4::text[]) AS v(invitation_id, email, contact_index)
         ON v.invitation_id = i.id AND LOWER(v.email) = LOWER(i.email)
       JOIN users u ON u.email_blind_index = v.contact_index AND u.deleted_at IS NULL${acceptedOnly ? ' AND u.is_active = TRUE AND u.email_verified = TRUE' : ''}
      WHERE i.application_id = $1${acceptedOnly ? " AND i.status = 'accepted'" : ''}` ,
    [applicationId, ...candidates],
  );
  const seen = new Set();
  const verified = rows.map(row => {
    if (seen.has(row.invitation_id)) throw new Error('Ambiguous encrypted invitation identity');
    seen.add(row.invitation_id);
    const user = contactRead.hydrate(row, ['email'], { matchedEmail: row.invite_email });
    return { invitationId: row.invitation_id, inviteEmail: row.invite_email, userId: user.id, index: userEmailBlindIndex(user.email) };
  });
  return [verified.map(row => row.invitationId), verified.map(row => row.inviteEmail), verified.map(row => row.index), verified.map(row => row.userId)];
}

// Explicit separate callsites: all-status display does not establish membership.
const acceptedInviteContactBindings = (queryable, applicationId) => invitationContactBindings(queryable, applicationId, true);
const displayInviteContactBindings = (queryable, applicationId) => invitationContactBindings(queryable, applicationId, false);

// Static SQL used only with parameters [applicationId, ...verifiedBindings].
// Callers retain their original invitation status/application predicates and
// any roster/helper/owner checks. A removed or changed invitation cannot
// survive the final recheck, nor can a user whose contact changed.
const VERIFIED_ACCEPTED_INVITE_JOIN = `JOIN unnest($2::uuid[], $3::text[], $4::text[], $5::uuid[]) AS v(invitation_id, email, contact_index, user_id)
         ON i.id = v.invitation_id AND LOWER(i.email) = LOWER(v.email)
       JOIN users iu ON iu.id = v.user_id AND iu.email_blind_index = v.contact_index AND iu.deleted_at IS NULL AND iu.is_active = TRUE AND iu.email_verified = TRUE`;

const VERIFIED_INVITE_DISPLAY_JOIN = `LEFT JOIN unnest($2::uuid[], $3::text[], $4::text[], $5::uuid[]) AS v(invitation_id, email, contact_index, user_id)
         ON i.id = v.invitation_id AND LOWER(i.email) = LOWER(v.email)
       LEFT JOIN users iu ON iu.id = v.user_id AND iu.email_blind_index = v.contact_index AND iu.deleted_at IS NULL`;

module.exports = { acceptedInviteContactBindings, displayInviteContactBindings, VERIFIED_ACCEPTED_INVITE_JOIN, VERIFIED_INVITE_DISPLAY_JOIN };
