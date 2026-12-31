'use strict';
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');

// Slice H (items 71-80): notification preferences, DND, away auto-reply,
// presence last-seen, reply-time stats, and the outbox delivery gate.
//
// Pure helpers (isDndActiveNow, medianMinutes, computeReplyLatencies,
// mentionsRecipient, decideOutboxDelivery, buildMessageDeepLink) are kept
// free of I/O so the unit tests exercise the exact decision logic the
// worker and the routes run.

const db = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');

const NOTIFICATION_LEVELS = new Set(['all', 'mentions', 'none']);
const DIGEST_DELAY_MINUTES = 60;
const DEFAULT_AWAY_MESSAGE = 'Thanks for your message. I reply within a day.';
const DEFAULT_DND_AUTO_REPLY = 'Thanks for your message. I am away right now and will reply when I am back.';

function parseTimeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

// Wall-clock minutes (0-1439) for `now` in the given IANA timezone.
// Falls back to UTC when the zone is unknown so a bad stored zone never
// throws inside the notification path.
function wallClockMinutes(now, timeZone) {
  const date = now instanceof Date ? now : new Date(now);
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: timeZone || 'America/New_York',
    }).formatToParts(date);
    const hour = Number(parts.find((p) => p.type === 'hour').value) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute').value);
    return hour * 60 + minute;
  } catch {
    return date.getUTCHours() * 60 + date.getUTCMinutes();
  }
}

// YYYY-MM-DD for `now` in the given IANA timezone (DND period key).
function wallClockDate(now, timeZone) {
  const date = now instanceof Date ? now : new Date(now);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: timeZone || 'America/New_York',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function isDndActiveNow(schedule, now = new Date()) {
  if (!schedule || !schedule.enabled) return false;
  const start = parseTimeToMinutes(schedule.start_time);
  const end = parseTimeToMinutes(schedule.end_time);
  if (start == null || end == null || start === end) return false;
  const current = wallClockMinutes(now, schedule.timezone);
  if (start < end) return current >= start && current < end;
  return current >= start || current < end;
}

// Minutes from `now` until the end of the active DND window. Returns null
// when DND is not active. Used to defer (never drop) a notification.
function dndEndsInMinutes(schedule, now = new Date()) {
  if (!isDndActiveNow(schedule, now)) return null;
  const start = parseTimeToMinutes(schedule.start_time);
  const end = parseTimeToMinutes(schedule.end_time);
  const current = wallClockMinutes(now, schedule.timezone);
  if (start < end) return end - current;
  if (current >= start) return (24 * 60 - current) + end;
  return end - current;
}

function medianMinutes(values) {
  const sorted = [...(values || [])]
    .map((v) => Number(v))
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

// First-reply latencies (minutes) for `providerId`: for each inbound message
// from the other side, the time until the provider's next message. Messages
// must be ascending by created_at.
function computeReplyLatencies(messages, providerId) {
  const latencies = [];
  let pendingInboundAt = null;
  for (const message of messages || []) {
    if (!message || !message.created_at) continue;
    const at = new Date(message.created_at).getTime();
    if (!Number.isFinite(at)) continue;
    if (String(message.sender_id) === String(providerId)) {
      if (pendingInboundAt != null) {
        latencies.push(Math.round((at - pendingInboundAt) / 60000));
        pendingInboundAt = null;
      }
    } else if (pendingInboundAt == null) {
      pendingInboundAt = at;
    }
  }
  return latencies;
}

function mentionsRecipient(body, recipientFirstName) {
  const text = String(body || '');
  if (/@all\b/i.test(text)) return true;
  const name = String(recipientFirstName || '').trim();
  if (!name) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`@${escaped}\\b`, 'i').test(text);
}

function buildMessageDeepLink(conversationId, messageId) {
  if (!conversationId || !messageId) return `/messages/${conversationId || ''}`;
  return `/messages/${conversationId}#msg-${messageId}`;
}

// The delivery gate the outbox worker applies before sending. Pure:
// `messageRead` is the current is_read state of the message (only
// meaningful when digestDelayed is true).
function decideOutboxDelivery({
  level = 'all',
  dndSchedule = null,
  now = new Date(),
  body = '',
  recipientFirstName = '',
  messageRead = false,
  digestDelayed = false,
} = {}) {
  if (digestDelayed && messageRead) {
    return { action: 'suppress', reason: 'read_before_digest' };
  }
  if (level === 'none') return { action: 'suppress', reason: 'level_none' };
  if (level === 'mentions' && !mentionsRecipient(body, recipientFirstName)) {
    return { action: 'suppress', reason: 'level_mentions_no_mention' };
  }
  if (isDndActiveNow(dndSchedule, now)) {
    const minutes = dndEndsInMinutes(dndSchedule, now);
    return {
      action: 'defer',
      reason: 'dnd_active',
      deferUntil: new Date(new Date(now).getTime() + (minutes || 60) * 60000 + 60000),
    };
  }
  return { action: 'send', reason: 'ok' };
}

// ── Preferences ─────────────────────────────────────────────────────────────

async function getConversationPrefs(dbClient, userId, conversationId) {
  const { rows } = await dbClient.query(
    `SELECT level, email_digest FROM msg_notify_conversation_prefs
      WHERE user_id = $1 AND conversation_id = $2`,
    [userId, conversationId]
  );
  const row = rows[0];
  return {
    level: row?.level || 'all',
    email_digest: Boolean(row?.email_digest),
  };
}

async function upsertConversationPrefs(dbClient, userId, conversationId, { level, emailDigest }) {
  const nextLevel = NOTIFICATION_LEVELS.has(level) ? level : null;
  const { rows } = await dbClient.query(
    `INSERT INTO msg_notify_conversation_prefs (user_id, conversation_id, level, email_digest, updated_at)
       VALUES ($1, $2, COALESCE($3::text, 'all'), COALESCE($4::boolean, FALSE), NOW())
     ON CONFLICT (user_id, conversation_id)
       DO UPDATE SET level = COALESCE($3, msg_notify_conversation_prefs.level),
         email_digest = COALESCE($4, msg_notify_conversation_prefs.email_digest), updated_at = NOW()
     RETURNING level, email_digest`,
    [userId, conversationId, nextLevel, emailDigest ?? null]
  );
  return { level: rows[0].level, email_digest: Boolean(rows[0].email_digest) };
}

// Minutes to hold an outbox row when the recipient asked for the 1-hour
// email digest on this conversation (item 74). Fail-open: any lookup error
// returns 0 so the message notifies immediately instead of being lost.
async function getDigestDelayMinutes(dbClient, userId, conversationId) {
  try {
    const prefs = await getConversationPrefs(dbClient, userId, conversationId);
    return prefs.email_digest ? DIGEST_DELAY_MINUTES : 0;
  } catch {
    return 0;
  }
}

// ── DND / away ──────────────────────────────────────────────────────────────

function normalizeDndInput(input = {}) {
  const start = parseTimeToMinutes(input.start_time ?? input.startTime);
  const end = parseTimeToMinutes(input.end_time ?? input.endTime);
  let timezone = typeof (input.timezone ?? input.timeZone) === 'string'
    ? (input.timezone ?? input.timeZone).trim()
    : 'America/New_York';
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone || 'America/New_York' });
  } catch {
    timezone = 'America/New_York';
  }
  return {
    enabled: Boolean(input.enabled),
    start_time: start == null ? '22:00' : String(input.start_time ?? input.startTime).slice(0, 5),
    end_time: end == null ? '08:00' : String(input.end_time ?? input.endTime).slice(0, 5),
    timezone,
    auto_reply_enabled: Boolean(input.auto_reply_enabled ?? input.autoReplyEnabled),
    auto_reply_text: String(input.auto_reply_text ?? input.autoReplyText ?? '').slice(0, 500),
  };
}

async function getDndSchedule(dbClient, userId) {
  const { rows } = await dbClient.query(
    `SELECT enabled, start_time, end_time, timezone, auto_reply_enabled, auto_reply_text
       FROM msg_notify_dnd_schedule WHERE user_id = $1`,
    [userId]
  );
  const row = rows[0];
  if (!row) {
    return {
      enabled: false, start_time: '22:00', end_time: '08:00',
      timezone: 'America/New_York', auto_reply_enabled: false, auto_reply_text: '',
    };
  }
  return {
    enabled: Boolean(row.enabled),
    start_time: String(row.start_time).slice(0, 5),
    end_time: String(row.end_time).slice(0, 5),
    timezone: row.timezone,
    auto_reply_enabled: Boolean(row.auto_reply_enabled),
    auto_reply_text: row.auto_reply_text || '',
  };
}

async function lockNotifySettingWriter(client,userId){
  const {rows:[user]}=await client.query(
    'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR UPDATE',[userId]);
  if(!user)throw Object.assign(new Error('Notification setting unavailable'),{status:403,code:'notification_setting_unavailable'});
}

// The staged auto-reply locks the same user row even when either setting
// is absent. This prevents a new opt-in or a period rollover from racing
// that reply's current preference snapshot. Source-OFF writes stay exact.
async function upsertDndSchedule(dbClient,userId,input){
  if(!primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)return writeDndSchedule(dbClient,userId,input);
  return withTransaction(dbClient,async client=>{
    await lockNotifySettingWriter(client,userId);
    return writeDndSchedule(client,userId,input);
  },'msg_notify_stage_dnd_settings');
}

async function writeDndSchedule(dbClient, userId, input) {
  const fields = normalizeDndInput(input);
  const { rows } = await dbClient.query(
    `INSERT INTO msg_notify_dnd_schedule
       (user_id, enabled, start_time, end_time, timezone, auto_reply_enabled, auto_reply_text, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
     ON CONFLICT (user_id)
       DO UPDATE SET enabled = EXCLUDED.enabled, start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time, timezone = EXCLUDED.timezone,
         auto_reply_enabled = EXCLUDED.auto_reply_enabled,
         auto_reply_text = EXCLUDED.auto_reply_text, updated_at = NOW()
     RETURNING enabled, start_time, end_time, timezone, auto_reply_enabled, auto_reply_text`,
    [userId, fields.enabled, fields.start_time, fields.end_time, fields.timezone,
      fields.auto_reply_enabled, fields.auto_reply_text]
  );
  const row = rows[0];
  return {
    enabled: Boolean(row.enabled),
    start_time: String(row.start_time).slice(0, 5),
    end_time: String(row.end_time).slice(0, 5),
    timezone: row.timezone,
    auto_reply_enabled: Boolean(row.auto_reply_enabled),
    auto_reply_text: row.auto_reply_text || '',
  };
}

async function getAwaySettings(dbClient, userId) {
  const { rows } = await dbClient.query(
    `SELECT away, message, away_since FROM msg_notify_away_settings WHERE user_id = $1`,
    [userId]
  );
  const row = rows[0];
  if (!row) return { away: false, message: '', away_since: null };
  return {
    away: Boolean(row.away),
    message: row.message || '',
    away_since: row.away_since ? new Date(row.away_since).toISOString() : null,
  };
}

// Turning away on starts a new period (away_since = NOW) and clears the
// per-conversation reply log for that user, so the next away period replies
// once per conversation again (D-1529).
async function upsertAwaySettings(dbClient,userId,input){
  if(!primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)return writeAwaySettings(dbClient,userId,input);
  return withTransaction(dbClient,async client=>{
    await lockNotifySettingWriter(client,userId);
    return writeAwaySettings(client,userId,input,{staged:true});
  },'msg_notify_stage_away_settings');
}

async function writeAwaySettings(dbClient, userId, { away, message }, {staged=false}={}) {
  const nextAway = Boolean(away);
  const nextMessage = String(message ?? '').slice(0, 500);
  const current = await getAwaySettings(dbClient, userId);
  const startingPeriod = nextAway && !current.away;
  const startedAt=staged&&startingPeriod
    ?(await dbClient.query('SELECT clock_timestamp() AS now')).rows[0].now:new Date();
  const { rows } = await dbClient.query(
    `INSERT INTO msg_notify_away_settings (user_id, away, message, away_since, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id)
       DO UPDATE SET away = EXCLUDED.away, message = EXCLUDED.message,
         away_since = EXCLUDED.away_since, updated_at = NOW()
     RETURNING away, message, away_since`,
    [userId, nextAway, nextMessage, startingPeriod ? startedAt.toISOString() : (nextAway ? current.away_since : null)]
  );
  // A distinct away_since already defines a new period. Do not wipe
  // current cooldown or DND evidence after the staged setting update.
  // Older code preserves its existing clear-all behavior while OFF.
  if (startingPeriod&&!staged) {
    await dbClient.query(
      'DELETE FROM msg_notify_away_reply_log WHERE sender_user_id = $1',
      [userId]
    );
  }
  const row = rows[0];
  return {
    away: Boolean(row.away),
    message: row.message || '',
    away_since: row.away_since ? new Date(row.away_since).toISOString() : null,
  };
}

// ── Presence ────────────────────────────────────────────────────────────────

async function recordLastSeen(dbClient, userId) {
  if (!userId) return;
  await dbClient.query(
    `INSERT INTO msg_notify_presence_last_seen (user_id, last_seen_at)
       VALUES ($1, NOW())
     ON CONFLICT (user_id) DO UPDATE SET last_seen_at = NOW()`,
    [userId]
  );
}

async function getPresence(dbClient, userIds, isOnline) {
  const ids = [...new Set((userIds || []).map(String).filter(Boolean))].slice(0, 100);
  const presence = {};
  for (const id of ids) presence[id] = { online: false, lastSeenAt: null };
  if (!ids.length) return presence;
  try {
    const online = typeof isOnline === 'function'
      ? ids.filter((id) => { try { return isOnline(id); } catch { return false; } })
      : [];
    for (const id of online) presence[id].online = true;
    const { rows } = await dbClient.query(
      `SELECT user_id, last_seen_at FROM msg_notify_presence_last_seen
        WHERE user_id = ANY($1::uuid[])`,
      [ids]
    );
    for (const row of rows) {
      const key = String(row.user_id);
      if (presence[key]) {
        presence[key].lastSeenAt = row.last_seen_at
          ? new Date(row.last_seen_at).toISOString()
          : null;
      }
    }
  } catch (err) {
    logger.warn('msgNotify: presence lookup failed', { error: err.message });
  }
  return presence;
}

// ── Mark all as read (item 79) ──────────────────────────────────────────────

async function markAllConversationsRead(dbClient, userId) {
  const { rows } = await dbClient.query(
    `UPDATE messages
        SET is_read = TRUE, read_at = NOW()
      WHERE sender_id != $1 AND is_read = FALSE
        AND conversation_id IN (
          SELECT id FROM conversations
          WHERE customer_id = $1 OR helper_id = $1
        )
      RETURNING conversation_id`,
    [userId]
  );
  return {
    marked: rows.length,
    conversationIds: [...new Set(rows.map((r) => String(r.conversation_id)))],
  };
}

// ── Reply-time stats (item 72) ──────────────────────────────────────────────

async function getReplyStats(dbClient, conversationId, providerId, limit = 300) {
  const { rows } = await dbClient.query(
    `SELECT sender_id, created_at FROM messages
      WHERE conversation_id = $1 AND deleted_at IS NULL
      ORDER BY created_at DESC, id DESC
      LIMIT $2`,
    [conversationId, Math.max(1, Math.min(Number(limit) || 300, 1000))]
  );
  const ascending = [...rows].reverse();
  const latencies = computeReplyLatencies(ascending, providerId);
  return { medianMinutes: medianMinutes(latencies), samples: latencies.length };
}

// ── Outbox gate (items 73, 74, 76) ─────────────────────────────────────────

async function applyOutboxGate({ dbClient = db, row, payload, now = new Date() } = {}) {
  const conversationId = payload.conversationId || row.conversation_id;
  const messageId = payload.messageId || row.message_id;
  const recipientId = row.recipient_id;
  const prefs = await getConversationPrefs(dbClient, recipientId, conversationId)
    .catch(() => ({ level: 'all', email_digest: false }));
  const dnd = await getDndSchedule(dbClient, recipientId)
    .catch(() => ({ enabled: false }));
  let recipientFirstName = '';
  try {
    const { rows } = await dbClient.query(
      'SELECT first_name FROM users WHERE id = $1', [recipientId]
    );
    recipientFirstName = rows[0]?.first_name || '';
  } catch { /* name match degrades to @all only */ }
  let messageRead = false;
  if (payload.digestDelayed && messageId) {
    try {
      const { rows } = await dbClient.query(
        'SELECT is_read FROM messages WHERE id = $1', [messageId]
      );
      messageRead = Boolean(rows[0]?.is_read);
    } catch { /* fail open: deliver */ }
  }
  return decideOutboxDelivery({
    level: prefs.level,
    dndSchedule: dnd,
    now,
    body: payload.body || '',
    recipientFirstName,
    messageRead,
    digestDelayed: Boolean(payload.digestDelayed),
  });
}

// ── Away auto-reply (items 76, 77) ─────────────────────────────────────────

function stageDndPeriod(schedule,now){
  if(!schedule?.enabled||!schedule.auto_reply_enabled||!isDndActiveNow(schedule,now))return null;
  try{new Intl.DateTimeFormat('en-US',{timeZone:schedule.timezone});}catch{return null;}
  const calendarDay=wallClockDate(now,schedule.timezone);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(calendarDay))return null;
  let startDay=calendarDay;
  if(parseTimeToMinutes(schedule.start_time)>parseTimeToMinutes(schedule.end_time)&&
    wallClockMinutes(now,schedule.timezone)<parseTimeToMinutes(schedule.end_time)){
    const prior=new Date(calendarDay+'T00:00:00Z');
    prior.setUTCDate(prior.getUTCDate()-1);
    startDay=prior.toISOString().slice(0,10);
  }
  // The current legacy writer keyed by calendar date, including the
  // post-midnight part of a single night. Honor both possible old keys
  // conservatively until the older writer has drained.
  return {key:'dnd:'+startDay,legacyKey:'dnd:'+calendarDay};
}

function insertAwayArtifact(client,conversationId,awayUserId,text){
  return primaryMessageEncryption.insertMessage(client,'awayFull',true,[conversationId,awayUserId,text]);
}

async function stageAwayAutoReply(dbPool,{conversationId,senderId,customerId,helperId,triggerMessageId}){
  if(!triggerMessageId||String(customerId)===String(helperId))return null;
  return withTransaction(dbPool,async client=>{
    const ids=[String(customerId),String(helperId)].sort();
    const {rows:retained}=await client.query(
      'SELECT id FROM users WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE ORDER BY id FOR SHARE NOWAIT',[ids]);
    if(retained.length!==2||!retained.every(row=>ids.includes(String(row.id))))return null;
    const {rows:[conv]}=await client.query(
      'SELECT id,customer_id,helper_id,business_id,status,archived_at FROM conversations WHERE id=$1 FOR UPDATE NOWAIT',[conversationId]);
    if(!conv||conv.business_id!=null||conv.archived_at||['archived','blocked'].includes(conv.status)||
      String(conv.customer_id)!==String(customerId)||String(conv.helper_id)!==String(helperId)||
      !ids.includes(String(senderId)))return null;
    const awayUserId=String(senderId)===String(customerId)?helperId:customerId;
    const {getActiveConversationBlock}=require('./conversationSendPolicy');
    if(await getActiveConversationBlock(client,conversationId,awayUserId,{expire:false}))return null;
    const {rows:[trigger]}=await client.query(
      'SELECT * FROM messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND deleted_at IS NULL FOR SHARE NOWAIT',
      [triggerMessageId,conversationId,senderId]);
    if(!trigger||trigger.message_type==='system')return null;
    // A generated away reply is not itself a manual send trigger, even if
    // an internal caller later passes its message ID.
    const {rows:[generated]}=await client.query('SELECT id FROM msg_notify_away_reply_log WHERE message_id=$1 LIMIT 1',[triggerMessageId]);
    if(generated)return null;
    try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,trigger);}catch{return null;}
    const {rows:[away]}=await client.query('SELECT away,message,away_since FROM msg_notify_away_settings WHERE user_id=$1 FOR SHARE NOWAIT',[awayUserId]);
    const {rows:[dnd]}=await client.query(
      'SELECT enabled,start_time,end_time,timezone,auto_reply_enabled,auto_reply_text,updated_at FROM msg_notify_dnd_schedule WHERE user_id=$1 FOR SHARE NOWAIT',[awayUserId]);
    const {rows:[clock]}=await client.query('SELECT clock_timestamp() AS now');
    const now=new Date(clock.now),triggerAt=new Date(trigger.created_at);
    if(!Number.isFinite(now.getTime())||!Number.isFinite(triggerAt.getTime())||triggerAt>now)return null;
    let text,periodKey,legacyKey;
    if(away?.away){
      if(!away.away_since)return null;
      const started=new Date(away.away_since);
      if(!Number.isFinite(started.getTime())||started>triggerAt)return null;
      text=String(away.message||'').trim()||DEFAULT_AWAY_MESSAGE;
      periodKey='away:'+started.toISOString();
    }else if(dnd){
      const schedule={...dnd,start_time:String(dnd.start_time).slice(0,5),end_time:String(dnd.end_time).slice(0,5)};
      const active=stageDndPeriod(schedule,now),atTrigger=stageDndPeriod(schedule,triggerAt);
      if(!active||!atTrigger||active.key!==atTrigger.key||!dnd.updated_at||new Date(dnd.updated_at)>triggerAt)return null;
      text=String(dnd.auto_reply_text||'').trim()||DEFAULT_DND_AUTO_REPLY;
      periodKey=active.key;legacyKey=active.legacyKey;
    }else return null;
    // Existing cooldown, even a corrupt or incomplete link, is never
    // adopted as success or automatically replaced. No duplicate reply.
    const keys=[...new Set([periodKey,legacyKey].filter(Boolean))];
    const {rows:prior}=await client.query(
      'SELECT id FROM msg_notify_away_reply_log WHERE conversation_id=$1 AND sender_user_id=$2 AND period_key=ANY($3::text[]) FOR SHARE NOWAIT',[conversationId,awayUserId,keys]);
    if(prior.length)return null;
    const {rows:[log]}=await client.query(
      `INSERT INTO msg_notify_away_reply_log(conversation_id,sender_user_id,recipient_user_id,period_key)
        VALUES($1,$2,$3,$4) ON CONFLICT(conversation_id,sender_user_id,period_key) DO NOTHING RETURNING id`,
      [conversationId,awayUserId,senderId,periodKey]);
    if(!log)return null;
    const {rows:[message]}=await insertAwayArtifact(client,conversationId,awayUserId,text);
    if(!message)throw Error('Away reply unavailable');
    const {rows:[bound]}=await client.query(
      'UPDATE msg_notify_away_reply_log SET message_id=$1 WHERE id=$2 RETURNING *',[message.id,log.id]);
    if(!bound||String(bound.message_id)!==String(message.id)||String(bound.conversation_id)!==String(conversationId)||
      String(bound.sender_user_id)!==String(awayUserId)||String(bound.recipient_user_id)!==String(senderId)||bound.period_key!==periodKey)
      throw Error('Away reply link unavailable');
    await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conversationId]);
    return {message,logId:log.id};
  },'msg_notify_stage_away_auto_reply');
}

async function maybeSendAwayAutoReply({
  dbPool = db,
  conversationId,
  senderId,
  customerId,
  helperId,
  now = new Date(),
  triggerMessageId = null,
} = {}) {
  if (!conversationId || !senderId || !customerId || !helperId) return null;
  // Only direct customer<->helper threads get auto-replies; a business rep
  // send has no single away counterpart to answer as.
  if (String(senderId) !== String(customerId) && String(senderId) !== String(helperId)) return null;
  let inserted;
  if(primaryMessageEncryption.STAGE_PRIMARY_MESSAGES){
    inserted=await stageAwayAutoReply(dbPool,{conversationId,senderId,customerId,helperId,triggerMessageId});
  }else{
  const awayUserId = String(senderId) === String(customerId) ? helperId : customerId;
  const away = await getAwaySettings(dbPool, awayUserId).catch(() => null);
  const dnd = await getDndSchedule(dbPool, awayUserId).catch(() => null);
  let text = null;
  let periodKey = null;
  if (away?.away) {
    text = String(away.message || '').trim() || DEFAULT_AWAY_MESSAGE;
    periodKey = `away:${away.away_since || 'unknown'}`;
  } else if (dnd?.enabled && dnd.auto_reply_enabled && isDndActiveNow(dnd, now)) {
    text = String(dnd.auto_reply_text || '').trim() || DEFAULT_DND_AUTO_REPLY;
    periodKey = `dnd:${wallClockDate(now, dnd.timezone)}`;
  }
  if (!text || !periodKey) return null;

  inserted = await withTransaction(dbPool, async (client) => {
    const logResult = await client.query(
      `INSERT INTO msg_notify_away_reply_log
         (conversation_id, sender_user_id, recipient_user_id, period_key)
         VALUES ($1, $2, $3, $4)
       ON CONFLICT (conversation_id, sender_user_id, period_key) DO NOTHING
       RETURNING id`,
      [conversationId, awayUserId, senderId, periodKey]
    );
    if (!logResult.rows.length) return null;
    const logId = logResult.rows[0].id;
    const messageResult = await insertAwayArtifact(client,conversationId,awayUserId,text);
    const message = messageResult.rows[0];
    await client.query(
      'UPDATE msg_notify_away_reply_log SET message_id = $1 WHERE id = $2',
      [message.id, logId]
    );
    await client.query(
      'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
      [conversationId]
    );
    return { message, logId };
  }, 'msg_notify_away_auto_reply');
  }
  if (!inserted) return null;

  // Best-effort realtime fan-out; the row is durable either way. Guarded so
  // a missing socket layer (unit tests, single-process dev) never throws.
  try {
    const socketService = require('./socketService');
    const payload = { ...inserted.message, sender_name: null };
    socketService.broadcastToConversation(conversationId, 'message:new', {
      conversationId, message: payload,
    });
    socketService.broadcastToUser(senderId, 'message:new', {
      conversationId, message: payload,
    });
  } catch (err) {
    logger.warn('msgNotify: away auto-reply broadcast failed', { error: err.message });
  }
  return inserted;
}

module.exports = {
  NOTIFICATION_LEVELS,
  DIGEST_DELAY_MINUTES,
  DEFAULT_AWAY_MESSAGE,
  DEFAULT_DND_AUTO_REPLY,
  parseTimeToMinutes,
  wallClockMinutes,
  wallClockDate,
  isDndActiveNow,
  stageDndPeriod,
  dndEndsInMinutes,
  medianMinutes,
  computeReplyLatencies,
  mentionsRecipient,
  buildMessageDeepLink,
  decideOutboxDelivery,
  getConversationPrefs,
  upsertConversationPrefs,
  getDigestDelayMinutes,
  normalizeDndInput,
  getDndSchedule,
  upsertDndSchedule,
  getAwaySettings,
  upsertAwaySettings,
  recordLastSeen,
  getPresence,
  markAllConversationsRead,
  getReplyStats,
  applyOutboxGate,
  maybeSendAwayAutoReply,
};
