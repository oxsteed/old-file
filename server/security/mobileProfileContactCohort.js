'use strict';

// Independent source-only cohort: cannot be enabled by environment, caller,
// account, or owner maintenance. The shared auth and profile prerequisites
// must be separately proved before a reviewed release changes this literal.
const ENABLED = false;
const { selfProfileContactRead, selfProfileUserProjection, primarySessionContactRead } = require('./userContactRead');
const { NORMALIZERS } = require('../utils/blindIndex');
const { isPracticeMode } = require('../practice/runtime');
const AppError = require('../utils/appError');
const ELIGIBLE = `deleted_at IS NULL AND is_active IS TRUE
 AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL AND is_restricted IS NOT TRUE
 AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until<=NOW()))`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const conflict = () => new AppError('Profile state changed', 409, 'profile_state_conflict');
function generation(value) {
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value) || BigInt(value) > 9223372036854775807n) throw conflict();
  return BigInt(value);
}
function requireOrdinary(req) {
  if (!selfProfileContactRead.encrypted || !primarySessionContactRead.encrypted)
    throw new AppError('Profile contact protection unavailable', 503, 'profile_contact_unavailable');
  const u = req.user;
  if (!u || typeof u.id !== 'string' || !UUID.test(u.id) ||
      req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null ||
      u.internal_access_route != null || u.internal_access_id != null ||
      u.practice_world_id != null || u.practice_persona != null || isPracticeMode())
    throw new AppError('Profile access denied', 403, 'profile_access_denied');
}
function matchesActor(row, actor) {
  return row && row.id === actor.id && row.role === actor.role &&
    (row.default_mode ?? null) === (actor.default_mode ?? null) &&
    (row.country ?? null) === (actor.country ?? null);
}
const PROFILE_METADATA = 'phone_verified, phone_verified_at, contact_credential_generation::text AS profile_generation';
async function current(client, req, lock) {
  requireOrdinary(req);
  const { rows } = await client.query(
    `SELECT id,role,default_mode,country,${selfProfileContactRead.project(['email','phone'])},${PROFILE_METADATA}
       FROM users WHERE id=$1 AND ${ELIGIBLE}${lock ? ' FOR UPDATE' : ''}`,
    [req.user.id]);
  if (rows.length !== 1 || !matchesActor(rows[0], req.user)) throw conflict();
  const row = selfProfileContactRead.hydrate(rows[0], ['email','phone'], {rowId:req.user.id});
  generation(row.profile_generation);
  return row;
}
function planPhone(locked, raw) {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return {phone:null, changed:false};
  if (typeof raw !== 'string' || raw.trim().length>40) throw new AppError('Invalid phone',400,'invalid_phone');
  const phone = raw.trim();
  if (!/^\+?[0-9(). -]+$/.test(phone) || phone.replace(/\D/g,'').length<7 || phone.replace(/\D/g,'').length>15)
    throw new AppError('Invalid phone',400,'invalid_phone');
  if (phone === locked.phone) return {phone:null, changed:false};
  return {phone, changed: !locked.phone || NORMALIZERS.phone(phone)!==NORMALIZERS.phone(locked.phone)};
}
function timestamp(v) { return v == null ? null : new Date(v).getTime(); }
function verifyFinal(row, locked, contact, changed, expectedActor) {
  if (!matchesActor(row,expectedActor)) throw conflict();
  const final = selfProfileContactRead.hydrate(row,['email','phone'],{rowId:locked.id});
  if (generation(final.profile_generation)!==generation(locked.profile_generation)+(contact?.phone?1n:0n) ||
      final.email!==locked.email || final.phone!==(contact?.phone || locked.phone) ||
      (changed ? final.phone_verified!==false || final.phone_verified_at!==null :
        final.phone_verified!==locked.phone_verified || timestamp(final.phone_verified_at)!==timestamp(locked.phone_verified_at))) throw conflict();
  delete final.profile_generation;
  delete final.phone_verified;
  delete final.phone_verified_at;
  return final;
}
module.exports=Object.freeze({enabled:()=>ENABLED,requireOrdinary,current,planPhone,verifyFinal,conflict,
  eligible:ELIGIBLE,projection:()=>selfProfileUserProjection()+', '+PROFILE_METADATA});
