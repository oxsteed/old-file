'use strict';

const pool = require('../db');
const { AppError } = require('../utils/apiError');
const { withTransaction } = require('../utils/transaction');
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const { messageScopeClause } = require('../middleware/requireBusinessMessageAccess');
const { businessMessageScopeSql } = require('../services/businessMemberScope');
const { ensureBusinessConversation } = require('../services/businessConversationSync');
const inbound = require('../security/guestInboundBodyEncryption');

// Match the two inbox read cursors, independently of paging, filters and search.
// No previews, customer identifiers or message bodies go to the merchant rail.
async function unread(req, res, next) {
  try {
    const params = [req.business.id, req.user.id];
    const scope = messageScopeClause(req, params, 'bc');
    const guestScope = businessMessageScopeSql({
      businessExpr: 'g.business_id', helperExpr: 'g.helper_id', userParam: '$2', action: 'view',
    });
    const { rows: [row] } = await pool.query(`
      SELECT (
        SELECT count(*) FROM business_conversations bc
        JOIN business_messages m ON m.conversation_id = bc.id AND m.deleted_at IS NULL
        LEFT JOIN business_conversation_participants p ON p.conversation_id = bc.id AND p.user_id = $2
        WHERE bc.business_id = $1 AND bc.status IN ('active','resolved')${scope}
          AND m.sender_id IS DISTINCT FROM $2 AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)
      ) + (
        SELECT COALESCE(sum(gm.unread + CASE WHEN gm.total = 0 AND r.last_read_at IS NULL
          AND (${inbound.READ_GUEST_INBOUND_BODY ? inbound.presence('g') : 'g.message IS NOT NULL'})
          THEN 1 ELSE 0 END),0)
        FROM guest_profile_chat_inbound g
        LEFT JOIN guest_profile_chat_read_cursors r ON r.session_id = g.id AND r.reader_id = $2
        CROSS JOIN LATERAL (
          SELECT count(*) AS total, count(*) FILTER (WHERE m.id > COALESCE(r.last_read_message_id,0)) AS unread
          FROM guest_profile_chat_messages m WHERE m.session_id = g.id AND m.sender_type = 'guest'
        ) gm
        WHERE g.business_id = $1 AND g.claimed_user_id IS NULL AND (${guestScope})
      ) AS unread`, params);
    res.json({ businessId: req.business.id, unread: Number(row.unread) });
  } catch (error) { next(error); }
}

const unavailable = () => new AppError('Order conversation unavailable', 404, 'order_conversation_unavailable');
const positive = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// A click opens the existing customer channel. It never submits a message.
// The usual business reply pipeline still checks blocks, delivery and assignment.
async function openOrder(req, res, next) {
  try {
    const { restaurantId, orderId } = req.params;
    const businessId = req.business.id;
    const actor = req.user.id;
    if (!positive(restaurantId) || !positive(orderId)) throw unavailable();
    const canReadOrders = req.businessRole === 'owner' ||
      ['orders.view','orders.manage','kitchen.view','kitchen.update'].some(code => req.permissions.has(code));
    if (!req.messageAccess?.canReply || !canReadOrders) {
      throw new AppError('Order access required', 403, 'order_access_required');
    }
    const conversationId = await withTransaction(pool, async db => {
      const stores = await getLocationScope({
        id: restaurantId, business_id: businessId, effective_role: req.businessRole,
      }, actor, db);
      const locations = stores.mode === 'all' ? null : (stores.location_ids || []);
      const { rows: [order] } = await db.query(`
        SELECT fo.customer_id, b.user_id AS owner_id, NULLIF(trim(concat_ws(' ',u.first_name,u.last_name)),'') AS name
        FROM food_orders fo
        JOIN food_restaurants fr ON fr.id = fo.restaurant_id AND fr.business_id = fo.business_id
        JOIN businesses b ON b.id = fr.business_id AND b.user_id = fr.owner_user_id
        JOIN users owner_account ON owner_account.id = b.user_id AND owner_account.is_active
          AND owner_account.deleted_at IS NULL AND owner_account.pseudonymized_at IS NULL
        JOIN users u ON u.id = fo.customer_id AND u.is_active AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL
        WHERE fo.id = $1 AND fo.restaurant_id = $2 AND fo.business_id = $3
          AND b.is_active AND b.deleted_at IS NULL AND fo.customer_id NOT IN ($4,b.user_id)
          AND ($5::bigint[] IS NULL OR fo.location_id = ANY($5::bigint[]))
        FOR SHARE OF fo, fr, b, u, owner_account`, [orderId, restaurantId, businessId, actor, locations]);
      if (!order) throw unavailable();
      const customerId = order.customer_id;
      // Take the same first-contact lock as a customer's restaurant inquiry.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        [`restaurant-inquiry:${businessId}:${customerId}`]);
      const { rows: channels } = await db.query(`
        SELECT id, status, archived_at FROM conversations
        WHERE customer_id = $1 AND helper_id = $2 AND job_id IS NULL AND business_id = $3
        LIMIT 2 FOR UPDATE`, [customerId, order.owner_id, businessId]);
      if (channels.length > 1 || channels[0]?.archived_at || channels[0]?.status === 'blocked') throw unavailable();
      let channel = channels[0]?.id;
      const all = req.messageAccess.all === true;
      if (!channel) {
        if (!all) throw unavailable();
        const { rows } = await db.query(`
          INSERT INTO conversations (customer_id, helper_id, business_id, status, last_message_at)
          VALUES ($1,$2,$3,'active',NOW()) ON CONFLICT DO NOTHING RETURNING id`,
        [customerId, order.owner_id, businessId]);
        channel = rows[0]?.id;
        if (!channel) throw unavailable();
      }
      // Never infer an assignment, reopen an archive, or claim another
      // customer's thread. Only full readers can establish a first link.
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        [`business-conversation-sync:customer:${businessId}:${customerId}`]);
      const { rows: links } = await db.query(`
        SELECT id, business_id, customer_id, conversation_type, status, assigned_to_user_id, legacy_conversation_id
        FROM business_conversations WHERE legacy_conversation_id = $1 OR
          (business_id = $2 AND customer_id = $3 AND conversation_type = 'customer' AND legacy_conversation_id IS NULL)
        ORDER BY legacy_conversation_id NULLS LAST LIMIT 2 FOR UPDATE`, [channel, businessId, customerId]);
      const link = links[0];
      if (link && (!link.legacy_conversation_id || String(link.business_id) !== String(businessId) || link.customer_id !== customerId ||
          link.conversation_type !== 'customer' || !['active','resolved'].includes(link.status) ||
          links[1]?.legacy_conversation_id)) throw unavailable();
      if (!all && (!link?.legacy_conversation_id || link.assigned_to_user_id !== actor)) throw unavailable();
      if (link?.legacy_conversation_id) return link.id;
      const id = await ensureBusinessConversation({ businessId, customerId, legacyConversationId: channel,
        customerName: order.name, createdById: actor, exactLink: true }, db);
      if (!id) throw unavailable();
      return id;
    }, 'restaurant_order_inbox');
    res.json({ businessId, orderId, conversationId });
  } catch (error) { next(error); }
}

module.exports = { unread, openOrder };
