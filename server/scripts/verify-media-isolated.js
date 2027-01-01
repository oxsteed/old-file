'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const { Pool } = require('pg');
const fixtures = require('./media-isolated-fixtures');

async function main() {
  fixtures.assertIsolated();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: false });
  const base = 'http://127.0.0.1:5000/api';
  const postIds = [];
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'media-isolated-'));
  const headers = user => user ? { authorization: `Bearer ${jwt.sign({ id: user, role: 'helper', typ: 'access', sid: 'isolated-media' },
    process.env.JWT_SECRET, { expiresIn: '10m', algorithm: 'HS256' })}` } : {};
  async function api(route, user, body, method = 'GET') {
    const form = body instanceof FormData;
    const routePath = route.startsWith('/admin/') ? route : `/media${route}`;
    const response = await fetch(`${base}${routePath}`, { method, headers: { ...headers(user),
      ...(!form && body ? { 'content-type': 'application/json' } : {}) },
    body: body == null ? undefined : form ? body : JSON.stringify(body) });
    const data = await response.json();
    if (response.status === 500) throw new Error(`Isolated ${method} ${routePath} returned 500 (${data.code || data.error || 'server error'})`);
    return { status: response.status, data };
  }
  async function draft(user, extra = {}) {
    const result = await api('/posts', user, { body: `Synthetic Media check ${randomUUID()}`, draft: true, ...extra }, 'POST');
    assert.equal(result.status, 201,
      `verified publisher must create a private draft (received ${result.status}: ${JSON.stringify(result.data)})`);
    postIds.push(result.data.post.id); return result.data.post.id;
  }
  function file(post, bytes, name, type, replace = true) {
    const body = new FormData(); body.append('post_id', post); body.append('replace_assets', String(replace));
    body.append('file', new Blob([bytes], { type }), name); return body;
  }
  try {
    await fixtures.seed(pool);
    const { approveIsolatedPendingAction } = require('./media-isolated-pending-approve');
    const { admin, checker, helper, business, restaurant, customer, blocked } = fixtures.personas;
    // Real ownership, request, resubmission and administrator review, rather
    // than treating seeded verification flags as evidence of that journey.
    for (const [type,owner,entityId,table,flag] of [
      ['business',business,905,'businesses','is_business_verified'],
      ['restaurant',restaurant,901,'food_restaurants','is_verified'],
    ]) {
      await pool.query(`UPDATE ${table} SET ${flag}=false WHERE id=$1`,[entityId]);
      assert.equal((await api('/verification/requests',customer,{ entity_type:type,entity_id:String(entityId) },'POST')).status,404);
      const requested=await api('/verification/requests',owner,{ entity_type:type,entity_id:String(entityId),details:{ notes:'Synthetic verification evidence' } },'POST');
      assert.equal(requested.status,201);
      const requestId=requested.data.request.id;
      assert.deepEqual(requested.data.request.details,{notes:'Synthetic verification evidence'});
      const family=require('../security/mediaVerificationDetails');
      assert.deepEqual([family.WRITE_ACTIVE,family.STRICT_READ_ACTIVE,family.BACKFILL_ACTIVE,family.EXACT_MAINTENANCE_ACTIVE],[true,false,false,false]);
      const {testOnly}=family;
      const currentKey=require('../utils/encryptionKeyring').keyringStatus(process.env).activeKeyIds.jsonb;
      const assertStoredNotes=async(note)=>{
        const {rows:[receipt]}=await pool.query(`SELECT id,requester_user_id,entity_type,entity_id,details FROM media_verification_requests
         WHERE id=$1 AND requester_user_id=$2 AND entity_type=$3 AND entity_id=$4`,[requestId,owner,type,String(entityId)]);
        assert(receipt,'exact owner-scoped verification row must exist');
        assert.equal(typeof receipt.details.notes.$encPath,'string');
        assert.equal(require('../utils/encryptionKeyring').classifyCiphertext(receipt.details.notes.$encPath).keyId,currentKey);
        assert(!JSON.stringify(receipt.details).includes(note),'runtime must bind only typed ciphertext');
        assert.deepEqual(testOnly.decodeBoundDetails(receipt.details,receipt,{strict:true,env:process.env}),{notes:note});
        assert.throws(()=>testOnly.decodeBoundDetails(receipt.details,{...receipt,requester_user_id:customer},{strict:true,env:process.env}),/authenticate/);
        return receipt.details;
      };
      const originalTyped=await assertStoredNotes('Synthetic verification evidence');
      const duplicate=await api('/verification/requests',owner,{entity_type:type,entity_id:String(entityId),details:{notes:'Synthetic duplicate'}},'POST');
      assert.equal(duplicate.status,409);
      assert.deepEqual(duplicate.data.request.details,{notes:'Synthetic verification evidence'});
      // No fixture conversion: the real mounted runtime writer produced
      // and authenticated the exact marker before its transaction committed.
      // Deliberate isolated negative legacy fixture, not owner conversion.
      // Restore the exact original typed wire value even if the assertion fails.
      const fixtureLegacy={notes:'Synthetic legacy marker refusal'};
      const downgraded=await pool.query(`UPDATE media_verification_requests SET details=$2::jsonb
         WHERE id=$1 AND requester_user_id=$3 AND details=$4::jsonb`,
        [requestId,JSON.stringify(fixtureLegacy),owner,JSON.stringify(originalTyped)]);
      assert.equal(downgraded.rowCount,1);
      try {
        const readableLegacy=await api('/verification',owner);
        assert.equal(readableLegacy.status,200);
        assert.deepEqual(readableLegacy.data[type==='business'?'businesses':'restaurants'].find(entity=>String(entity.id)===String(entityId)).request_details,fixtureLegacy);
        const readableReview=await api('/admin/media/verification-requests?status=submitted',admin);
        assert.equal(readableReview.status,200);
        assert.deepEqual(readableReview.data.requests.find(row=>row.id===requestId).details,fixtureLegacy);
      } finally {
        const restored=await pool.query(`UPDATE media_verification_requests SET details=$2::jsonb
         WHERE id=$1 AND requester_user_id=$3 AND details=$4::jsonb`,
          [requestId,JSON.stringify(originalTyped),owner,JSON.stringify(fixtureLegacy)]);
        assert.equal(restored.rowCount,1);
      }
      await assertStoredNotes('Synthetic verification evidence');
      const compatibleCenter=await api('/verification',owner);
      assert.equal(compatibleCenter.status,200);
      const ownEntity=compatibleCenter.data[type==='business'?'businesses':'restaurants']
        .find(entity=>String(entity.id)===String(entityId));
      assert.deepEqual(ownEntity.request_details,{notes:'Synthetic verification evidence'});
      const compatibleReview=await api('/admin/media/verification-requests?status=submitted',admin);
      assert.equal(compatibleReview.status,200);
      assert.deepEqual(compatibleReview.data.requests.find(row=>row.id===requestId).details,
        {notes:'Synthetic verification evidence'});
      assert.equal((await api(`/admin/media/verification-requests/${requestId}/review`,customer,{ status:'approved' },'POST')).status,403);
      assert.equal((await api(`/admin/media/verification-requests/${requestId}/review`,admin,{ status:'needs_changes',note:'Add synthetic ownership evidence' },'POST')).status,200);
      const resubmitted=await api('/verification/requests',owner,{ entity_type:type,entity_id:String(entityId),details:{ notes:'Synthetic revised ownership evidence' } },'POST');
      assert.equal(resubmitted.status,201);
      assert.deepEqual(resubmitted.data.request.details,{notes:'Synthetic revised ownership evidence'});
      await assertStoredNotes('Synthetic revised ownership evidence');
      assert.equal(resubmitted.data.request.id,requestId);
      const queued=await api(`/admin/media/verification-requests/${requestId}/review`,admin,{ status:'approved' },'POST');
      assert.equal(queued.status,202);
      assert.equal(queued.data.pendingAction.actionType,'media_verification_approve');
      assert.equal(queued.data.pendingAction.status,'pending');
      const pending=await api('/verification',owner);
      assert.equal(pending.status,200);
      assert(!pending.data[type==='business'?'businesses':'restaurants'].some(entity=>String(entity.id)===String(entityId)&&entity.is_verified),
        'entity must stay unverified until a second admin approves the queued action');
      const decided=await approveIsolatedPendingAction(pool,{ actionId:queued.data.pendingAction.id, decidedBy:checker, oversight:true });
      assert.equal(decided.pendingAction.status,'approved');
      const center=await api('/verification',owner);
      assert.equal(center.status,200);
      assert(center.data[type==='business'?'businesses':'restaurants'].some(entity=>String(entity.id)===String(entityId)&&entity.is_verified));
    }
    const scan = await require('../services/fileScanService').scanBuffer(Buffer.from('Synthetic harmless scanner check'));
    assert.equal(scan.provider, 'clamav'); assert.equal(scan.clean, true); assert.equal(scan.skipped, false);
    execFileSync('/usr/bin/ffmpeg', ['-version'], { stdio: 'ignore' });
    for (const [user, extra] of [[helper, {}], [business, { business_id: 905 }], [restaurant, {}]]) await draft(user, extra);
    const id = postIds[0];
    assert.equal((await api(`/posts/${id}`, null)).status, 404, 'private drafts must not be public');
    assert.equal((await api('/posts', customer, { body: 'Unauthorized publication' }, 'POST')).status, 403);
    const photo = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#e95008' } }).jpeg().toBuffer();
    const antivirusTest=Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*','ascii');
    const rejected=await api('/assets/photo-uploads',helper,file(id,Buffer.concat([photo,antivirusTest]),'rejected.jpg','image/jpeg'),'POST');
    assert.equal(rejected.status,400);
    assert.equal(rejected.data.code,'media_scan_rejected');
    assert.equal((await pool.query('SELECT count(*)::int AS count FROM media_post_assets WHERE post_id=$1',[id])).rows[0].count,0,
      'rejected malware must not become a stored attachment');
    assert.equal((await api('/assets/photo-uploads', customer, file(id, photo, 'photo.jpg', 'image/jpeg'), 'POST')).status, 403);
    const upload = await api('/assets/photo-uploads', helper, file(id, photo, 'photo.jpg', 'image/jpeg'), 'POST');
    assert.equal(upload.status, 201);
    const replay = await api('/assets/photo-uploads', helper, file(id, photo, 'photo.jpg', 'image/jpeg'), 'POST');
    assert.equal(replay.data.asset.id, upload.data.asset.id, 'lost response retry must reuse the same asset');
    assert.equal((await api(`/posts/${id}/publish`, helper, {}, 'POST')).status, 200);
    for (const [postId, owner, name] of [[postIds[1], business, 'business.jpg'], [postIds[2], restaurant, 'restaurant.jpg']]) {
      assert.equal((await api('/assets/photo-uploads', owner, file(postId, photo, name, 'image/jpeg'), 'POST')).status, 201);
      assert.equal((await api(`/posts/${postId}/publish`, owner, {}, 'POST')).status, 200);
    }
    assert.equal((await api(`/posts/${id}`, null)).status, 200);
    const reply=await api('/posts',customer,{ body:'Synthetic member reply',parent_id:id },'POST');
    assert.equal(reply.status,201,'unverified members may reply');
    assert.equal(reply.data.draft,true,'createPost always inserts an unlisted draft (A7)');
    postIds.push(reply.data.post.id);
    // Dec 2 audit batch (A7/D-1101): the reply is an unlisted draft until
    // publishPost flips it public. The customer carries a fresh Didit
    // record in the seed, so publish succeeds; only the retired legacy
    // is_verified flag is false for this persona.
    assert.equal((await api(`/posts/${reply.data.post.id}/publish`,customer,{},'POST')).status,200);
    const replies=await api(`/posts/${id}/replies`,null);
    assert.equal(replies.status,200);
    assert(replies.data.replies.some(post=>post.id===reply.data.post.id),'member reply must remain visible after reload');
    const quote=await api('/posts',business,{ body:'Synthetic quote',quoted_post_id:id,business_id:905 },'POST');
    assert.equal(quote.status,201);
    postIds.push(quote.data.post.id);
    // A7: the quote is an unlisted draft until the verified business publishes it.
    assert.equal((await api(`/posts/${quote.data.post.id}/publish`,business,{},'POST')).status,200);
    assert.equal((await api(`/posts/${quote.data.post.id}`,null)).data.post.quoted.id,id);
    assert.equal((await api(`/posts/${id}`, blocked)).status, 404, 'both directions of blocking hide public posts');
    assert.equal((await api('/assets/photo-uploads', helper, file(id, photo, 'photo.jpg', 'image/jpeg'), 'POST')).status, 409);

    // The personal-action API requires a specific desired boolean, not a
    // toggle: retrying a lost response must preserve that same intention.
    async function assertPersonalAction(action, field, countField, actor) {
      const route = `/posts/${id}/${action}`;
      const missing = await api(route, actor, {}, 'POST');
      assert.equal(missing.status, 400, `${action} without an explicit state must be rejected`);
      const on = await api(route, actor, { [field]: true }, 'POST');
      assert.equal(on.status, 200);
      assert.equal(on.data[field], true);
      const replayOn = await api(route, actor, { [field]: true }, 'POST');
      assert.equal(replayOn.status, 200);
      assert.equal(replayOn.data[field], true);
      assert.equal(replayOn.data[countField], on.data[countField], `${action} replay must not increment the count`);
      const off = await api(route, actor, { [field]: false }, 'POST');
      assert.equal(off.status, 200);
      assert.equal(off.data[field], false);
      assert.equal(Number(off.data[countField]), Number(on.data[countField]) - 1);
      const replayOff = await api(route, actor, { [field]: false }, 'POST');
      assert.equal(replayOff.status, 200);
      assert.equal(replayOff.data[field], false);
      assert.equal(replayOff.data[countField], off.data[countField], `${action} replay must not decrement the count`);
    }
    await assertPersonalAction('like', 'liked', 'like_count', customer);
    await assertPersonalAction('bookmark', 'bookmarked', 'bookmark_count', customer);
    const bookmarkOn = await api(`/posts/${id}/bookmark`, customer, { bookmarked: true }, 'POST');
    assert.equal(bookmarkOn.status, 200);
    assert.equal(bookmarkOn.data.bookmarked, true);
    const saved = await api('/posts/bookmarks', customer);
    assert(saved.data.posts.some(post => String(post.id) === String(id)), 'saved posts must return the bookmarked post');
    await assertPersonalAction('repost', 'reposted', 'repost_count', helper);
    const shareOn = await api(`/posts/${id}/share`, null, {}, 'POST');
    assert.equal(shareOn.status, 200);
    assert.equal(shareOn.data.shared, true);
    assert.equal((await api(`/posts/${id}/share`, null, {}, 'POST')).data.shared, false,
      'guest shares must be unique for one request fingerprint');
    const viewOn = await api(`/posts/${id}/view`, null, {}, 'POST');
    assert.equal(viewOn.status, 200);
    assert.equal(viewOn.data.recorded, true);
    assert.equal((await api(`/posts/${id}/view`, null, {}, 'POST')).data.recorded, false,
      'guest views must be unique for one request fingerprint');
    const reportOn = await api(`/posts/${id}/flags`, customer, { reason: 'spam' }, 'POST');
    assert.equal(reportOn.status, 201);
    assert.equal((await api(`/posts/${id}/flags`, customer, { reason: 'spam' }, 'POST')).status, 409,
      'open duplicate reports must be rejected');

    const ownerPost = await draft(helper);
    assert.equal((await api('/assets/photo-uploads', helper, file(ownerPost, photo, 'owner.jpg', 'image/jpeg'), 'POST')).status, 201);
    assert.equal((await api(`/posts/${ownerPost}/publish`, helper, {}, 'POST')).status, 200);
    assert.equal((await api(`/posts/${ownerPost}`, customer, { body: 'Unauthorized edit' }, 'PATCH')).status, 404,
      'non-owners cannot edit a published post');
    assert.equal((await api(`/posts/${ownerPost}`, helper, { body: 'Owner edit' }, 'PATCH')).status, 200);
    assert.equal((await api(`/posts/${ownerPost}`, helper, {}, 'DELETE')).status, 200);
    assert.equal((await api(`/posts/${ownerPost}`, null)).status, 404, 'deleted posts are no longer public');

    const firstPage = await api('/feed?limit=2', null);
    assert.equal(firstPage.status, 200);
    assert.equal(firstPage.data.posts.length, 2, 'feed pagination should honor the requested page size');
    assert(firstPage.data.next_cursor, 'feed should return a cursor when another published post remains');
    const secondPage = await api(`/feed?limit=2&cursor=${encodeURIComponent(firstPage.data.next_cursor)}`, null);
    assert.equal(secondPage.status, 200);
    const pageIds = [...firstPage.data.posts, ...secondPage.data.posts].map(post => String(post.id));
    assert.equal(new Set(pageIds).size, pageIds.length, 'cursor pages must not repeat a post');
    const nearby = await api('/feed?limit=3&city=Springfield&state=OH', null);
    assert.equal(nearby.status, 200);
    assert.equal(nearby.data.location.city, 'springfield');
    assert.equal(nearby.data.location.state, 'oh');
    const followedActor = firstPage.data.posts.find(post => String(post.owner_user_id) !== String(customer))?.actor_id;
    assert(followedActor, 'published fixture feed must expose an actor to follow');
    const followOn = await api(`/actors/${followedActor}/follow`, customer, {}, 'POST');
    assert.equal(followOn.status, 200);
    assert.equal(followOn.data.following, true);
    const followingFeed = await api('/feed?tab=following&limit=3', customer);
    assert.equal(followingFeed.status, 200);
    assert(followingFeed.data.posts.some(post => String(post.actor_id) === String(followedActor)),
      'Following should include posts from the followed actor');
    assert.equal((await api(`/actors/${followedActor}/follow`, customer, {}, 'POST')).data.following, false,
      'follow retries must remove the same relationship');
    const blockedFeed = await api('/feed?limit=3', blocked);
    assert.equal(blockedFeed.status, 200);
    assert(blockedFeed.data.posts.every(post => String(post.owner_user_id) !== String(helper)),
      'blocked authors must be excluded from every feed page');

    const videoId = await draft(helper);
    const videoPath = path.join(tmp, 'video.mp4');
    execFileSync('/usr/bin/ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=orange:s=320x240:d=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath], { stdio: 'ignore' });
    const video = await fs.readFile(videoPath);
    assert.equal((await api('/assets/video-uploads', customer, file(videoId, video, 'video.mp4', 'video/mp4'), 'POST')).status, 403);
    const videoUpload = await api('/assets/video-uploads', helper, file(videoId, video, 'video.mp4', 'video/mp4'), 'POST');
    assert.equal(videoUpload.status, 202);
    let ready = false;
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const state = await api(`/posts/${videoId}/draft`, helper);
      if (state.data.draft.processing_status === 'ready') { ready = true; break; }
      assert.notEqual(state.data.draft.processing_status, 'failed');
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    assert(ready, 'actual malware/quarantine/FFmpeg processing must reach ready');
    assert.equal((await api(`/posts/${videoId}/publish`, helper, {}, 'POST')).status, 200);
    const playback = await api(`/posts/${videoId}`, null);
    assert.equal(playback.status, 200);
    assert(playback.data.post.assets[0].renditions.length > 0);
    const asset = await fetch(playback.data.post.assets[0].url);
    assert.equal(asset.status, 200, 'ready rendition must be served');
    assert.equal((await api(`/posts/${id}/like`, customer, { liked: true }, 'POST')).status, 200);
    console.log(JSON.stringify({ ok: true, evidence: ['helper/business/restaurant drafts', 'ownership', 'guests',
      'two-way blocks', 'durable photo retries', 'personal action state', 'saved posts', 'reports',
      'owner edit/delete', 'entity verification request/resubmission/admin approval', 'unverified member replies',
      'quotes', 'malware rejection and recovery', 'real ClamAV', 'real FFmpeg', 'public rendition delivery'] }));
  } finally {
    // No financial writes. Keep moderation and artifact history scoped to this
    // disposable database; use the normal owner API for post removal.
    await pool.query("UPDATE media_posts SET visibility='removed',deleted_at=NOW() WHERE id=ANY($1::uuid[])", [postIds]).catch(() => {});
    await pool.end(); await fs.rm(tmp, { recursive: true, force: true });
    // The pending-approve helper loads the Credit services in-process, so
    // their shared pool (require('../db')) is a second pool this script
    // opens and must close; ending only the script's own pool leaves the
    // process alive on idle service connections.
    await require('../db').end().catch(() => {});
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => {
    // Safety net: if cleanup ever hangs (e.g. a pool waiting on a locked
    // row), force-exit instead of burning the CI job's 30-minute timeout.
    // The timer is unref'd, so a clean run still exits on its own as soon
    // as the loop drains; it only fires while something else keeps the
    // loop alive.
    const guard = setTimeout(() => process.exit(process.exitCode || 0), 10000);
    guard.unref();
  });
