'use strict';

const { diditVerifiedSql } = require('../utils/diditGate');

// Entity-level verification belongs to the represented entity, not to any
// verified business or restaurant the owner happens to have.
//
// Dec 2 audit batch (D-1101): a person actor is verified only by a fresh
// Didit record, never by the super-admin-flippable users.is_verified
// flag. A restaurant actor needs BOTH its admin restaurant verification
// AND its owner's fresh Didit: the admin toggle alone (verifyRestaurant)
// proves nothing about the owner's identity. Business actors keep their
// own entity verification (is_business_verified); the owner identity
// check there is out of scope for this batch.
function verifiedActorSql(actor = 'a') {
  return `CASE
    WHEN ${actor}.actor_type = 'user' THEN EXISTS (
      SELECT 1 FROM users media_user
       WHERE media_user.id = ${actor}.owner_user_id
         AND media_user.is_active = TRUE AND media_user.is_banned = FALSE
         AND media_user.deleted_at IS NULL AND ${diditVerifiedSql('media_user')})
    WHEN ${actor}.actor_type = 'helper' THEN EXISTS (
      SELECT 1 FROM helper_profiles hp JOIN users hu ON hu.id = hp.user_id
       WHERE hp.user_id = ${actor}.owner_user_id AND ${diditVerifiedSql('hu')}
         AND hu.is_active = TRUE AND hu.is_banned = FALSE AND hu.deleted_at IS NULL)
    WHEN ${actor}.actor_type = 'business' THEN EXISTS (
      SELECT 1 FROM businesses b WHERE b.id = ${actor}.business_id
        AND b.user_id = ${actor}.owner_user_id AND b.deleted_at IS NULL
        AND b.is_active = TRUE AND b.is_business_verified = TRUE
        AND EXISTS (SELECT 1 FROM users bu WHERE bu.id = ${actor}.owner_user_id
          AND bu.deleted_at IS NULL AND bu.is_active = TRUE AND bu.is_banned = FALSE))
    WHEN ${actor}.actor_type = 'restaurant' THEN EXISTS (
      SELECT 1 FROM food_restaurants r WHERE r.id = ${actor}.restaurant_id
        AND r.owner_user_id = ${actor}.owner_user_id
        AND r.status <> 'suspended' AND r.is_verified = TRUE
        AND EXISTS (SELECT 1 FROM users ru WHERE ru.id = ${actor}.owner_user_id
          AND ru.deleted_at IS NULL AND ru.is_active = TRUE AND ru.is_banned = FALSE
          AND ${diditVerifiedSql('ru')}))
    ELSE FALSE END`;
}
module.exports = { verifiedActorSql };
