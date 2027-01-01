'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');


const crypto = require('crypto');
const pool = require('../db');
const { WRITE_ACTIVE, writeDetails, readRequest, readCenterRequest, lockActorIfWriting, readWrittenRequestIfActive } = require('../security/mediaVerificationDetails');
const logger = require('../utils/logger');
const { sendMediaError } = require('../utils/mediaError');
const { normalizeStoredPublicUrl } = require('../utils/storage');
const { isDiditVerificationFresh } = require('../utils/diditGate');

const ENTITY_TYPES = new Set(['business', 'restaurant']);
const ACTIVE_STATUSES = ['submitted', 'in_review'];

function cleanDetails(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const notes = typeof value.notes === 'string' ? value.notes.trim().slice(0, 4000) : '';
  return notes ? { notes } : {};
}

async function getCenter(req, res) {
  try {
    const userId = req.user.id;
    const [userResult, businessResult, restaurantResult] = await Promise.all([
      pool.query(
        `SELECT u.id, u.first_name, u.last_name, ${contactRead.encrypted?'NULL AS email':'u.email'}, u.profile_photo_url,
                u.city, u.state, COALESCE(u.is_verified, FALSE) AS is_verified,
                COALESCE(didit_status, 'pending') AS didit_status,
                didit_verified_at,
                (SELECT ma.id FROM media_actors ma
                  WHERE ma.owner_user_id = u.id AND ma.actor_type = 'user'
                  ORDER BY ma.created_at ASC LIMIT 1) AS personal_media_actor_id,
                (SELECT ma.id FROM media_actors ma
                  WHERE ma.owner_user_id = u.id AND ma.actor_type = 'helper'
                  ORDER BY ma.created_at ASC LIMIT 1) AS media_actor_id
           FROM users u WHERE u.id = $1`,
        [userId]
      ),
      pool.query(
        `SELECT b.id::text, b.business_name, b.logo_url, b.service_city, b.service_state,
                COALESCE(b.is_business_verified, FALSE) AS is_verified,
                (SELECT ma.id FROM media_actors ma
                  WHERE ma.business_id = b.id AND ma.actor_type = 'business'
                  ORDER BY ma.created_at ASC LIMIT 1) AS media_actor_id,
                req.id AS request_id, req.status AS request_status, req.details AS request_details,
                req.reviewer_note, req.submitted_at, req.reviewed_at
           FROM businesses b
           LEFT JOIN LATERAL (
             SELECT r.*
               FROM media_verification_requests r
              WHERE r.requester_user_id = $1
                AND r.entity_type = 'business'
                AND r.entity_id = b.id::text
              ORDER BY r.updated_at DESC
              LIMIT 1
           ) req ON TRUE
          WHERE (b.user_id = $1 OR EXISTS (
            -- Dec 2 audit batch (B11, D-1109): a business manager sees
            -- the business publisher in Compose, with the same
            -- owner/manager grant the Business Hub uses (an active
            -- manager membership; see canEditProfile in
            -- utils/businessOwnership.js).
            SELECT 1 FROM business_members bm
             WHERE bm.business_id = b.id AND bm.member_id = $1
               AND bm.role = 'manager' AND bm.status = 'active'
               AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
          )) AND COALESCE(b.deleted_at IS NULL, TRUE)
          ORDER BY b.is_primary DESC, b.created_at ASC`,
        [userId]
      ),
      pool.query(
        `SELECT r.id::text, r.display_name, r.logo_url, r.address_city, r.address_state,
                COALESCE(r.is_verified, FALSE) AS is_verified,
                (SELECT ma.id FROM media_actors ma
                  WHERE ma.restaurant_id = r.id AND ma.actor_type = 'restaurant'
                  ORDER BY ma.created_at ASC LIMIT 1) AS media_actor_id,
                req.id AS request_id, req.status AS request_status, req.details AS request_details,
                req.reviewer_note, req.submitted_at, req.reviewed_at
           FROM food_restaurants r
           LEFT JOIN LATERAL (
             SELECT vr.*
               FROM media_verification_requests vr
              WHERE vr.requester_user_id = $1
                AND vr.entity_type = 'restaurant'
                AND vr.entity_id = r.id::text
              ORDER BY vr.updated_at DESC
              LIMIT 1
           ) req ON TRUE
          WHERE r.owner_user_id = $1 AND r.status <> 'suspended'
          ORDER BY r.created_at ASC`,
        [userId]
      ),
    ]);

    const member = userResult.rows[0] || { is_verified: false, didit_status: 'pending', didit_verified_at: null };
    // Dec 2 audit batch (D-1101): identity is a fresh Didit record, never
    // the super-admin-flippable users.is_verified flag. The query still
    // selects is_verified for the `helper` payload below; no gate reads it.
    const memberDiditVerified = member.didit_status === 'verified' && isDiditVerificationFresh(member.didit_verified_at);
    const memberName = `${member.first_name || ''} ${member.last_name || ''}`.trim() || member.email || 'OxSteed member';
    const publishers = [{
      key: `user:${member.personal_media_actor_id || member.id}`,
      actor_id: member.personal_media_actor_id || null,
      actor_type: 'user',
      display_name: memberName,
      avatar_url: normalizeStoredPublicUrl(member.profile_photo_url || null),
      // Dec 2 audit batch (B10): the personal publisher used to report
      // available: true with text/photo eligibility for everyone, so
      // Compose offered a Publish button that publishPost then refused
      // with media_not_verified_poster (publishPost requires a current
      // verified actor). It now mirrors the business/restaurant branches:
      // available only while the owner holds a fresh Didit record.
      // Replies are unaffected: they carry no publisher selection and
      // getOrCreateReplyActor runs server-side in createPost.
      available: memberDiditVerified,
      verified: memberDiditVerified,
      verification_required: memberDiditVerified !== true,
      eligibility: { text: memberDiditVerified, photo: memberDiditVerified, video: memberDiditVerified },
      location: { city: member.city || null, region: member.state || null },
    }];
    if (memberDiditVerified) publishers.push({
      key: `helper:${member.media_actor_id || member.id}`,
      actor_id: member.media_actor_id || null,
      actor_type: 'helper',
      display_name: memberName,
      avatar_url: normalizeStoredPublicUrl(member.profile_photo_url || null),
      available: true,
      verified: true,
      eligibility: { text: true, photo: true, video: true },
      location: { city: member.city || null, region: member.state || null },
    });
    for (const business of businessResult.rows) publishers.push({
      key: `business:${business.id}`,
      actor_id: business.media_actor_id || null,
      actor_type: 'business', entity_id: business.id,
      display_name: business.business_name, avatar_url: normalizeStoredPublicUrl(business.logo_url || null),
      verified: business.is_verified === true,
      available: business.is_verified === true,
      verification_required: business.is_verified !== true,
      eligibility: { text: business.is_verified === true, photo: business.is_verified === true, video: business.is_verified === true && memberDiditVerified },
      location: { city: business.service_city || null, region: business.service_state || null },
    });
    for (const restaurant of restaurantResult.rows) publishers.push({
      key: `restaurant:${restaurant.id}`,
      actor_id: restaurant.media_actor_id || null,
      actor_type: 'restaurant', entity_id: restaurant.id,
      display_name: restaurant.display_name, avatar_url: normalizeStoredPublicUrl(restaurant.logo_url || null),
      verified: restaurant.is_verified === true,
      available: restaurant.is_verified === true,
      verification_required: restaurant.is_verified !== true,
      eligibility: { text: restaurant.is_verified === true, photo: restaurant.is_verified === true, video: restaurant.is_verified === true && memberDiditVerified },
      location: { city: restaurant.address_city || null, region: restaurant.address_state || null },
    });

    return res.json({
      helper: member,
      businesses: businessResult.rows.map(row=>readCenterRequest(row,{requester_user_id:userId,entity_type:'business',entity_id:row.id})),
      restaurants: restaurantResult.rows.map(row=>readCenterRequest(row,{requester_user_id:userId,entity_type:'restaurant',entity_id:row.id})),
      publishers,
    });
  } catch (err) {
    logger.error('mediaVerification.getCenter error', { message: err.message, userId: req.user?.id });
    return sendMediaError(res, err, 'Failed to load verification status.', { fallbackCode: 'media_verification_load_failed' });
  }
}

async function loadOwnedEntity(client, userId, entityType, entityId) {
  if (entityType === 'business') {
    const { rows } = await client.query(
      `SELECT id::text, business_name AS display_name, COALESCE(is_business_verified, FALSE) AS is_verified
         FROM businesses
        WHERE id::text = $1 AND user_id = $2 AND COALESCE(deleted_at IS NULL, TRUE)${WRITE_ACTIVE?' FOR SHARE':''}`,
      [String(entityId), userId]
    );
    return rows[0] ? { ...rows[0], entity_type: entityType } : null;
  }
  const { rows } = await client.query(
    `SELECT id::text, display_name, COALESCE(is_verified, FALSE) AS is_verified
       FROM food_restaurants
      WHERE id::text = $1 AND owner_user_id = $2 AND status <> 'suspended'${WRITE_ACTIVE?' FOR SHARE':''}`,
    [String(entityId), userId]
  );
  return rows[0] ? { ...rows[0], entity_type: entityType } : null;
}

async function createRequest(req, res) {
  const entityType = String(req.body?.entity_type || '').trim().toLowerCase();
  const entityId = String(req.body?.entity_id || '').trim();
  if (!ENTITY_TYPES.has(entityType) || !entityId || entityId.length > 80) {
    return res.status(400).json({ error: 'Choose a valid business or restaurant.', code: 'media_verification_invalid_entity' });
  }

  const details = cleanDetails(req.body?.details);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if(!await lockActorIfWriting(client,req.user.id)){
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'That entity is not available in your account.', code: 'media_verification_entity_not_found' });
    }
    const entity = await loadOwnedEntity(client, req.user.id, entityType, entityId);
    if (!entity) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'That entity is not available in your account.', code: 'media_verification_entity_not_found' });
    }
    if (entity.is_verified) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This entity is already verified.', code: 'media_verification_already_approved' });
    }

    const existing = await client.query(
      `SELECT * FROM media_verification_requests
        WHERE requester_user_id = $1 AND entity_type = $2 AND entity_id = $3
        ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
      [req.user.id, entityType, entityId]
    );
    let request,expectedRequestId;
    if (existing.rows[0] && ACTIVE_STATUSES.includes(existing.rows[0].status)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'A verification request is already in review.', code: 'media_verification_request_exists', request: readRequest(existing.rows[0]) });
    }
    if (existing.rows[0] && existing.rows[0].status === 'needs_changes') {
      expectedRequestId=existing.rows[0].id;
      const updated = await client.query(
        `UPDATE media_verification_requests
            SET status = 'submitted', details = $4::jsonb, reviewer_note = NULL,
                reviewed_by = NULL, reviewed_at = NULL, submitted_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND requester_user_id = $2 AND entity_type = $3
          RETURNING *`,
        [existing.rows[0].id, req.user.id, entityType, JSON.stringify(writeDetails(details, existing.rows[0].id, existing.rows[0]))]
      );
      request = updated.rows[0];
    } else {
      const requestId = crypto.randomUUID();
      expectedRequestId=requestId;
      const inserted = await client.query(
        `INSERT INTO media_verification_requests
          (requester_user_id, entity_type, entity_id, details, id)
         VALUES ($1, $2, $3, $4::jsonb, $5)
         RETURNING *`,
        [req.user.id, entityType, entityId, JSON.stringify(writeDetails(details, requestId, {requester_user_id:req.user.id,entity_type:entityType,entity_id:entity.id})), requestId]
      );
      request = inserted.rows[0];
    }
    // Active mode authenticates the persisted result inside the same
    // transaction; a failed/altered note cannot commit before 500.
    const verified=readWrittenRequestIfActive(request,{id:expectedRequestId,requester_user_id:req.user.id,entity_type:entityType,entity_id:entity.id},details);
    await client.query('COMMIT');
    if(verified)return res.status(201).json({request:verified});
    return res.status(201).json({ request: readRequest(request) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    logger.error('mediaVerification.createRequest error', { message: err.message, userId: req.user?.id });
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A verification request is already in review.', code: 'media_verification_request_exists' });
    }
    return sendMediaError(res, err, 'Could not submit verification request.', { fallbackCode: 'media_verification_submit_failed' });
  } finally {
    client.release();
  }
}

module.exports = { getCenter, createRequest };
