'use strict';

// These SQL predicates use s for the selected Station and u for its owner
// (or the authenticated user in a holder check). Keep both paths in sync.
const APPROVED="s.status='active' AND s.training_completed_at IS NOT NULL AND s.identity_verified_at IS NOT NULL";
const ACTIVE="u.is_active IS TRUE AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT (coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>now()))";
module.exports={APPROVED,ACTIVE};
