const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const { userContactRead } = require('../security/userContactRead');
const pool = require('../db');
const crypto = require('crypto');
const { isDeepStrictEqual } = require('node:util');
const { sendError, sendSuccess, AppError } = require('../utils/apiError');
const { assertCartItemPrice } = require('../services/marketplaceCartItemPrice');
const { buildCartApprovalSnapshot, cartApprovalRevision } = require('../services/cartApprovalRevision');
const logger = require('../utils/logger');
const { verifyConversationAccess } = require('../utils/conversationAccess');
const { conversationParticipantSql } = require('../services/chatThreadAccess');
const { prepareConversationSend } = require('../services/conversationSendPolicy');
const { enqueueConversationMessageNotifications } = require('../services/messageNotificationService');
const { withTransaction } = require('../utils/transaction');
const { emitDomainEvent } = require('../growth/emit');
const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');

// F-18: shared-cart quantities are whole units in a sane range.
const MAX_SHARED_CART_QUANTITY = 999;
const SHARED_CART_CARD_BODY = 'I have put together a parts list for this job. Open the card below to review it.';
const VALID_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function isValidQuantity(value) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_SHARED_CART_QUANTITY;
}

// F-18: a link shared with a named customer is bound to that customer (and
// the sharer); an open link (no customer_id) stays usable by link holders.
function mayActOnSharedCart(sharedCart, userId) {
  if (!sharedCart.customer_id) return true;
  if (!userId) return false;
  return String(userId) === String(sharedCart.customer_id) || String(userId) === String(sharedCart.shared_by);
}

/**
 * Post the shared-cart card message into a conversation.
 * Mirrors the quote-share flow: the message carries a human-readable
 * fallback line plus a structured `shared_cart` attachment that the
 * client renders as a tappable card (title, item count, total).
 */
async function postSharedCartMessage({
  conversationId,
  senderId,
  senderName,
  sharedCartId,
  cartId,
  clientMessageId = null,
}) {
  const conversation = await verifyConversationAccess(conversationId, senderId, false, { action: 'reply' });

  const totals = await pool.query(
    `SELECT c.name,
            COUNT(i.id) AS item_count,
            COALESCE(SUM(i.quantity * i.unit_price_cents), 0) AS total_cents,
            c.currency
       FROM shopping_carts c
       LEFT JOIN shopping_cart_items i ON i.cart_id = c.id
      WHERE c.id = $1
      GROUP BY c.id`,
    [cartId]
  );
  if (totals.rows.length === 0) {
    throw new Error('Shared cart not found when posting conversation message');
  }
  const { item_count: itemCount, total_cents: totalCents, currency } = totals.rows[0];
  const displayName = totals.rows[0].name || 'Parts list';

  // D-2821: the card carries only the share id. Conversation
  // participants open it through authenticated by-id access; no usable
  // bearer <redacted> is copied into message attachments.
  const attachment = {
    type: 'shared_cart',
    shared_cart_id: sharedCartId,
    cart_name: displayName,
    item_count: Number(itemCount),
    total_cents: Number(totalCents),
    currency: currency || 'USD',
  };
  const content = SHARED_CART_CARD_BODY;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await primaryMessageEncryption.insertMessage(client, 'cartKeyedId', true,
      [conversationId, senderId, content, JSON.stringify([attachment]), clientMessageId]
    );
    let messageId = rows[0] && rows[0].id;
    if (!messageId && clientMessageId) {
      const replay = await client.query(
        'SELECT id FROM messages WHERE conversation_id = $1 AND client_message_id = $2',
        [conversationId, clientMessageId]
      );
      messageId = replay.rows[0] && replay.rows[0].id;
    }
    if (!messageId) throw new Error('Failed to create shared-cart chat message');
    await client.query(
      'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
      [conversationId]
    );
    await client.query('COMMIT');

    try {
      await enqueueConversationMessageNotifications({
        conversationId,
        messageId,
        senderId,
        senderName: senderName || 'Helper',
        body: `${displayName}: ${itemCount} items`,
        actionUrl: `/messages/${conversationId}`,
      });
    } catch (notifyErr) {
      logger.warn('Shared-cart message notification failed', { err: notifyErr.message });
    }
    return { messageId, conversation };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Stage-only conversation share: cart capability, exact card identity
// and durable intent must commit together. A lost-response replay cannot
// reproduce the shown-once token; give recovery metadata only on exact
// verified existing card and share, never mint another token.
async function shareCartToConversation(req,res,{cartId,customerId,canModify,expiresInDays,conversationId,clientMessageId}){
  const helperId=req.user.id;
  if(!VALID_UUID.test(String(clientMessageId||''))||!VALID_UUID.test(String(conversationId||''))||!VALID_UUID.test(String(cartId||'')))
    return sendError(res,400,'Conversation cart sharing requires valid cart, conversation and request IDs','shared_cart_request_required');
  try{
    const result=await withTransaction(pool,async client=>{
      const {rows:[actor]}=await client.query(
        'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[helperId]);
      if(!actor)throw new AppError('Cart sharing unavailable',403,'shared_cart_access_denied');
      const {rows:[conv]}=await client.query(
        `SELECT c.id,c.customer_id,c.helper_id,c.business_id,c.job_id,c.status,c.archived_at
          FROM conversations c WHERE c.id=$1 AND ${conversationParticipantSql('$2',{action:'reply'})} FOR UPDATE OF c`,
        [conversationId,helperId]);
      if(!conv||!conv.customer_id||String(conv.customer_id)===String(helperId)
        ||(customerId!=null&&String(customerId)!==String(conv.customer_id)))
        throw new AppError('Cart recipient does not match this conversation',403,'shared_cart_scope_mismatch');
      const {rows:[recipient]}=await client.query(
        'SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL AND is_active=TRUE FOR SHARE NOWAIT',[conv.customer_id]);
      if(!recipient)throw new AppError('Cart recipient unavailable',403,'shared_cart_scope_mismatch');
      const {rows:[cart]}=await client.query(
        'SELECT id,helper_id,job_id,name,currency FROM shopping_carts WHERE id=$1 AND helper_id=$2 FOR UPDATE',[cartId,helperId]);
      if(!cart)throw new AppError('Cart not found or you do not own this cart',404,'shared_cart_not_found');
      if(cart.job_id&&String(cart.job_id)!==String(conv.job_id))
        throw new AppError('Cart belongs to another job',409,'shared_cart_scope_mismatch');
      const {content}=await prepareConversationSend(client,{conv,conversationId,userId:helperId,rawContent:SHARED_CART_CARD_BODY});
      const {rows:[prior]}=await client.query(
        'SELECT id,conversation_id,sender_id,message_type,client_message_id,content,attachments,reply_to_message_id,deleted_at FROM messages WHERE conversation_id=$1 AND client_message_id=$2 FOR UPDATE',
        [conversationId,clientMessageId]);
      if(prior){
        const conflict=()=>new AppError('This message request is already in use',409,'shared_cart_request_conflict');
        const card=Array.isArray(prior.attachments)&&prior.attachments.length===1?prior.attachments[0]:null;
        if(String(prior.sender_id)!==String(helperId)||prior.deleted_at!=null
          ||prior.message_type!=='text'||prior.content!==content||prior.reply_to_message_id!=null
          ||!card||card.type!=='shared_cart'||!VALID_UUID.test(String(card.shared_cart_id||''))
          ||!isDeepStrictEqual(Object.keys(card).sort(),['cart_name','currency','item_count','shared_cart_id','total_cents','type'])
          ||typeof card.cart_name!=='string'||typeof card.currency!=='string'
          ||!Number.isSafeInteger(card.item_count)||card.item_count<0
          ||!Number.isSafeInteger(card.total_cents)||card.total_cents<0)
          throw conflict();
        try{await primaryMessageEncryption.verifyExistingPrimaryReplayShadow(client,prior);}
        catch{throw conflict();}
        const {rows:[share]}=await client.query(
          `SELECT id FROM shared_carts WHERE id=$1 AND cart_id=$2 AND shared_by=$3
            AND customer_id=$4 AND (expires_at IS NULL OR expires_at>NOW()) FOR SHARE`,
          [card.shared_cart_id,cartId,helperId,conv.customer_id]);
        if(!share)throw conflict();
        return {conflict:true,sharedCartId:share.id,messageId:prior.id};
      }
      // Parent FOR UPDATE blocks new FK-bound item insert; actual item row
      // locks keep the existing displayed amount snapshot stable. No price,
      // currency conversion, quote, payment or approval state is changed.
      const {rows:[totals]}=await client.query(
        `WITH locked AS (SELECT id,quantity,unit_price_cents FROM shopping_cart_items WHERE cart_id=$1 FOR SHARE)
         SELECT COUNT(id) AS item_count,COALESCE(SUM(quantity*unit_price_cents),0) AS total_cents FROM locked`,[cartId]);
      const itemCount=Number(totals.item_count),totalCents=Number(totals.total_cents);
      if(!Number.isSafeInteger(itemCount)||itemCount<0||!Number.isSafeInteger(totalCents)||totalCents<0)
        throw new AppError('Cart total unavailable',409,'shared_cart_total_unavailable');
      const {token:shareToken,stored}=issueBearerToken();
      const expiresAt=expiresInDays?new Date(Date.now()+expiresInDays*24*60*60*1000):null;
      const {rows:[share]}=await client.query(
        `INSERT INTO shared_carts(cart_id,share_token,shared_by,customer_id,can_modify,expires_at)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING id,created_at,expires_at,can_modify`,
        [cartId,stored,helperId,conv.customer_id,canModify,expiresAt]);
      if(!share)throw new AppError('Cart share unavailable',503,'shared_cart_unavailable');
      await emitDomainEvent(client,'marketplace.cart_shared',{entity_id:String(share.id)},{userId:helperId,req});
      const displayName=cart.name||'Parts list';
      const card={type:'shared_cart',shared_cart_id:share.id,cart_name:displayName,
        item_count:itemCount,total_cents:totalCents,currency:cart.currency||'USD'};
      const {rows:[message]}=await primaryMessageEncryption.insertMessage(client,'cartKeyedId',true,
        [conversationId,helperId,content,JSON.stringify([card]),clientMessageId]);
      if(!message)throw new AppError('This message request is already in use',409,'shared_cart_request_conflict');
      const {rows:[writtenCard]}=await client.query('SELECT attachments FROM messages WHERE id=$1',[message.id]);
      if(!writtenCard||!isDeepStrictEqual(writtenCard.attachments,[card]))
        throw new AppError('Cart card could not be verified',503,'shared_cart_unavailable');
      await client.query('UPDATE conversations SET last_message_at=NOW(),updated_at=NOW() WHERE id=$1',[conversationId]);
      await enqueueConversationMessageNotifications({dbClient:client,conversationId,messageId:message.id,
        senderId:helperId,senderName:[req.user.first_name,req.user.last_name].filter(Boolean).join(' ')||'Helper',
        body:displayName+': '+totals.item_count+' items',actionUrl:'/messages/'+conversationId});
      return {share,shareToken,messageId:message.id};
    },'share_cart_with_primary_message');
    if(result.conflict)return sendError(res,409,'This cart card already exists. Open the conversation; the original link cannot be shown again.',
      'shared_cart_already_posted',{sharedCartId:result.sharedCartId,messageId:result.messageId,tokenReissue:false});
    return sendSuccess(res,{sharedCartId:result.share.id,shareToken:result.shareToken,
      shareUrl:(process.env.CLIENT_URL||'http://localhost:5173')+'/shared-cart/'+result.shareToken,
      expiresAt:result.share.expires_at,canModify:result.share.can_modify,messageId:result.messageId},201);
  }catch(err){
    if(err instanceof AppError)return sendError(res,err.statusCode||err.status,err.message,err.code);
    if(err.code==='55P03')return sendError(res,503,'Cart temporarily unavailable. Please try again.','shared_cart_busy');
    // The encryption helper's AppError class is distinct in some modules.
    if(err.status===503)return sendError(res,503,'Cart temporarily unavailable. Please try again.','shared_cart_unavailable');
    logger.error('Error sharing cart transaction', {code:err.code||'shared_cart_error'});
    return sendError(res,500,'Failed to share cart');
  }
}

/**
 * List shared carts assigned to the logged-in customer
 * GET /api/shared-carts/my
 */
const listMySharedCarts = async (req, res) => {
  try {
    const customerId = req.user.id;

    const query = `
      SELECT
        sc.id,
        sc.cart_id,
        sc.shared_by,
        sc.customer_id,
        sc.can_modify,
        sc.expires_at,
        sc.view_count,
        sc.last_viewed_at,
        sc.created_at,
        c.name,
        c.description,
        c.status,
        c.subtotal_cents,
        c.tax_cents,
        c.total_cents,
        c.currency,
        COALESCE(NULLIF(TRIM(COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')), ''), ${userContactRead.encrypted ? "'OxSteed member'" : 'u.email'}) AS shared_by_name,
        COALESCE(item_counts.item_count, 0)::int AS item_count
      FROM shared_carts sc
      JOIN shopping_carts c ON sc.cart_id = c.id
      LEFT JOIN users u ON u.id = sc.shared_by
      LEFT JOIN (
        SELECT cart_id, COUNT(*) AS item_count
        FROM shopping_cart_items
        GROUP BY cart_id
      ) item_counts ON item_counts.cart_id = c.id
      WHERE sc.customer_id = $1
        AND (sc.expires_at IS NULL OR sc.expires_at > NOW())
      ORDER BY sc.created_at DESC
    `;

    const result = await pool.query(query, [customerId]);

    sendSuccess(res, {
      sharedCarts: result.rows.map((row) => ({
        id: row.id,
        tokenOnFile: true,
        cartId: row.cart_id,
        sharedBy: row.shared_by,
        sharedByName: row.shared_by_name,
        customerId: row.customer_id,
        canModify: row.can_modify,
        expiresAt: row.expires_at,
        viewCount: row.view_count,
        lastViewedAt: row.last_viewed_at,
        createdAt: row.created_at,
        name: row.name,
        description: row.description,
        status: row.status,
        subtotalCents: row.subtotal_cents,
        taxCents: row.tax_cents,
        totalCents: row.total_cents,
        currency: row.currency,
        itemCount: row.item_count,
        reviewUrl: `/shared-cart/by-id/${row.id}`,
      })),
      count: result.rows.length,
    });
  } catch (err) {
    logger.error('Error listing customer shared carts', err);
    sendError(res, 500, 'Failed to load shared carts');
  }
};

/**
 * Share a cart with a unique token
 * POST /api/shared-carts
 * Body: { cartId, customerId?, canModify?, expiresInDays? }
 */
const shareCart = async (req, res) => {
  try {
    const helperId = req.user.id;
    const { cartId, customerId, canModify = true, expiresInDays, conversationId, clientMessageId } = req.body;

    if (!cartId) {
      return sendError(res, 400, 'Cart ID is required');
    }

    if(conversationId&&primaryMessageEncryption.STAGE_PRIMARY_MESSAGES)
      return shareCartToConversation(req,res,{cartId,customerId,canModify,expiresInDays,conversationId,clientMessageId});

    // Verify cart ownership
    const cartCheck = await pool.query(
      'SELECT id FROM shopping_carts WHERE id = $1 AND helper_id = $2',
      [cartId, helperId]
    );

    if (cartCheck.rows.length === 0) {
      return sendError(res, 404, 'Cart not found or you do not own this cart');
    }

    // Verify conversation access BEFORE creating the share so a denied post
    // cannot leave an orphaned share behind.
    let effectiveCustomerId = customerId || null;
    if (conversationId) {
      try {
        const conversation = await verifyConversationAccess(conversationId, helperId, false, { action: 'reply' });
        // D-2821: the card is opened by authenticated by-id access, so a
        // conversation share binds to that conversation's customer when
        // the caller did not name one (the parts-list panel does not).
        if (!effectiveCustomerId && conversation.customer_id
          && String(conversation.customer_id) !== String(helperId)) {
          effectiveCustomerId = conversation.customer_id;
        }
      } catch (accessErr) {
        return sendError(res, 403, 'You do not have access to this conversation');
      }
    }

    if(conversationId&&(!clientMessageId||typeof clientMessageId!=='string'||clientMessageId.length>160))return sendError(res,400,'Conversation share requires an operation identity','validation_failed');
    const operationDigest=conversationId?crypto.createHash('sha256').update(JSON.stringify([String(helperId),String(conversationId),clientMessageId])).digest('hex'):null;
    const payloadDigest=operationDigest?crypto.createHash('sha256').update(JSON.stringify([operationDigest,String(cartId),effectiveCustomerId||null,canModify,expiresInDays||null])).digest('hex'):null;
    const { token: shareToken, stored: storedShareToken } = issueBearerToken();
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000)
      : null;

    const query = `
      INSERT INTO shared_carts (cart_id, share_token, shared_by, customer_id, can_modify, expires_at,conversation_operation_digest,conversation_payload_digest)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      RETURNING id, created_at, expires_at, can_modify
    `;

    const result = await withTransaction(pool, async (client) => {
      if(operationDigest){
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['shared-cart-operation:'+operationDigest]);
        const {rows:[prior]}=await client.query('SELECT id,created_at,expires_at,can_modify,conversation_payload_digest FROM shared_carts WHERE shared_by=$1 AND conversation_operation_digest=$2 FOR UPDATE',[helperId,operationDigest]);
        if(prior){
          if(prior.conversation_payload_digest!==payloadDigest)throw new AppError('Share operation has different content',409,'shared_cart_operation_conflict');
          return {rows:[prior],replayed:true};
        }
      }
      const inserted = await client.query(query, [
        cartId,
        storedShareToken,
        helperId,
        effectiveCustomerId,
        canModify,
        expiresAt,operationDigest,payloadDigest,
      ]);
      const shareRecord = inserted.rows[0];
      await emitDomainEvent(client, 'marketplace.cart_shared', {
        ...(shareRecord?.id != null ? { entity_id: String(shareRecord.id) } : {}),
      }, { userId: helperId, req });
      return inserted;
    }, 'marketplace_cart_shared_growth');

    const shareRecord = result.rows[0];

    logger.info('Cart shared', {
      cartId,
      helperId,
      customerId: effectiveCustomerId || 'public',
      expiresAt: expiresAt?.toISOString(),
    });

    let postedMessageId = null;
    if (conversationId) {
      const senderName = [req.user.first_name, req.user.last_name].filter(Boolean).join(' ') || null;
      const posted = await postSharedCartMessage({
        conversationId,
        senderId: helperId,
        senderName,
        sharedCartId: shareRecord.id,
        cartId,
        clientMessageId: clientMessageId || null,
      });
      postedMessageId = posted.messageId;
      logger.info('Shared-cart card posted to conversation', { conversationId, messageId: postedMessageId });
    }

    sendSuccess(res, {
      sharedCartId: shareRecord.id,
      // Shown once (D-2821): only the v1 hash is stored, so this
      // response is the one place the plaintext link exists.
      shareToken:result.replayed?null:shareToken,
      shareUrl:result.replayed?null:`${process.env.CLIENT_URL || 'http://localhost:5173'}/shared-cart/${shareToken}`,
      replayed:Boolean(result.replayed),
      expiresAt: shareRecord.expires_at,
      canModify: shareRecord.can_modify,
      messageId: postedMessageId,
    }, 201);
  } catch (err) {
    if(err instanceof AppError)return sendError(res,err.status,err.message,err.code);
    logger.error('Error sharing cart', err);
    sendError(res, 500, 'Failed to share cart');
  }
};


/**
 * Resolve a share by public token (dual-read candidates, D-2821) or by
 * authenticated share id (conversation card / customer list). By-id
 * access is bound to the named customer or the sharer; an open link
 * (no customer) has no by-id reader, only its shown-once token.
 * Returns { row } or { status, error, code }.
 */
async function findSharedCart(req, columns, db = pool, lock = false) {
  const byId = req.params.sharedCartId;
  if (byId) {
    if (!req.user?.id) return { status: 401, error: 'Authentication required' };
    const { rows } = await db.query(
      `SELECT ${columns} FROM shared_carts sc
        WHERE sc.id = $1 AND (sc.expires_at IS NULL OR sc.expires_at > NOW())${lock === 'update' ? ' FOR UPDATE OF sc' : lock ? ' FOR SHARE OF sc' : ''}`,
      [byId]
    );
    const row = rows[0];
    if (!row || !row.customer_id || !mayActOnSharedCart(row, req.user.id)) {
      return { status: 404, error: 'Shared cart not found or link has expired' };
    }
    return { row };
  }
  const candidates = bearerTokenCandidates(req.params.shareToken);
  if (!candidates.length) return { status: 404, error: 'Shared cart not found or link has expired' };
  const { rows } = await db.query(
    `SELECT ${columns} FROM shared_carts sc
      WHERE sc.share_token = ANY($1::text[])
        AND (sc.expires_at IS NULL OR sc.expires_at > NOW())${lock === 'update' ? ' FOR UPDATE OF sc' : lock ? ' FOR SHARE OF sc' : ''}`,
    [candidates]
  );
  if (!rows[0]) return { status: 404, error: 'Shared cart not found or link has expired' };
  return { row: rows[0] };
}

/**
 * View a shared cart (public token, or authenticated by-id)
 * GET /api/shared-carts/:shareToken
 */
const viewSharedCart = async (req, res) => {
  try {
    const found = await findSharedCart(req,
      'sc.id, sc.cart_id, sc.shared_by, sc.customer_id, sc.can_modify, sc.expires_at, sc.view_count, sc.last_viewed_at');
    if (!found.row) return sendError(res, found.status, found.error, found.code);
    const sharedCart = found.row;

    // A named share is a collaborator-bound capability, not a public link.
    // Keep open links usable, but do not disclose a named cart to an
    // unrelated signed-in user or an anonymous link holder.
    if (!mayActOnSharedCart(sharedCart, req.user?.id)) {
      return sendError(res, 403, 'This cart was shared with a specific customer', 'shared_cart_customer_mismatch');
    }

    const { rows: cartRows } = await pool.query(
      `SELECT json_build_object(
          'id', c.id, 'name', c.name, 'description', c.description,
          'status', c.status, 'subtotalCents', c.subtotal_cents,
          'taxCents', c.tax_cents, 'totalCents', c.total_cents,
          'currency', c.currency
        ) AS cart
         FROM shopping_carts c WHERE c.id = $1`,
      [sharedCart.cart_id]
    );
    if (!cartRows.length) return sendError(res, 404, 'Shared cart not found or link has expired');
    sharedCart.cart = cartRows[0].cart;

    // Get cart items
    const itemsQuery = `
      SELECT
        sci.id, sci.product_id, sci.quantity, sci.unit_price_cents, sci.notes,
        mp.name as product_name, mp.category, mp.product_image_url, mp.affiliate_url,
        mp.is_active, mp.is_available,to_jsonb(sci)->>'business_variant_id' AS business_variant_id
      FROM shopping_cart_items sci
      JOIN marketplace_products mp ON sci.product_id = mp.id
      WHERE sci.cart_id = $1 AND mp.is_active = TRUE AND mp.is_available = TRUE
      ORDER BY sci.sort_order ASC
    `;

    const itemsResult = await pool.query(itemsQuery, [sharedCart.cart_id]);

    // Update view count
    await pool.query(
      `UPDATE shared_carts
       SET view_count = view_count + 1, last_viewed_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [sharedCart.id]
    );

    // Log view event
    const userId = req.user?.id || null;
    const userAgent = req.headers['user-agent'] || '';
    const ipHash = crypto
      .createHash('sha256')
      .update(req.ip || req.connection.remoteAddress || '')
      .digest('hex');

    await pool.query(
      `INSERT INTO shared_cart_views (shared_cart_id, viewed_by_id, user_agent, ip_hash, action)
       VALUES ($1, $2, $3, $4, 'view')`,
      [sharedCart.id, userId, userAgent, ipHash]
    );

    logger.info('Shared cart viewed', { sharedCartId: sharedCart.id });

    sendSuccess(res, {
      sharedCartId: sharedCart.id,
      cartId: sharedCart.cart_id,
      sharedBy: sharedCart.shared_by,
      customerId: sharedCart.customer_id,
      canModify: sharedCart.can_modify,
      expiresAt: sharedCart.expires_at,
      cart: sharedCart.cart,
      items: itemsResult.rows,
      reviewRevision: itemsResult.rows.some(row=>row.business_variant_id!=null)?null:cartApprovalRevision(buildCartApprovalSnapshot(sharedCart.cart, itemsResult.rows), sharedCart.id, req.user?.id),
      unsupportedVariants:itemsResult.rows.some(row=>row.business_variant_id!=null),
      viewCount: sharedCart.view_count + 1,
    });
  } catch (err) {
    logger.error('Error viewing shared cart', err);
    sendError(res, 500, 'Failed to load shared cart');
  }
};

/**
 * Modify items in a shared cart (if permitted)
 * PUT /api/shared-carts/:shareToken/items/:itemId
 * Body: { quantity?, notes? }
 */
const modifySharedCart = async (req, res) => {
  try {
    const { itemId } = req.params;
    const { quantity, notes } = req.body;

    const result = await withTransaction(pool,async client=>{
    const found = await findSharedCart(req,
      'sc.id, sc.cart_id, sc.can_modify, sc.expires_at, sc.customer_id, sc.shared_by',client,'update');
    if(!found.row)throw new AppError(found.error,found.status,found.code);
    const sharedCart = found.row;

    if (!sharedCart.can_modify) {
      throw new AppError('This cart cannot be modified',403);
    }
    // F-18: a cart shared with a named customer can only be changed by that
    // customer (or the sharer), not by anyone holding the link.
    if (!mayActOnSharedCart(sharedCart, req.user?.id)) {
      throw new AppError('This cart was shared with a specific customer',403,'shared_cart_customer_mismatch');
    }

    // Update item
    const updates = [];
    const params = [itemId, sharedCart.cart_id];
    let paramCount = 3;

    if (quantity !== undefined) {
      if (!isValidQuantity(quantity)) {
        throw new AppError(`Quantity must be a whole number from 1 to ${MAX_SHARED_CART_QUANTITY}`,400);
      }
      updates.push(`quantity = $${paramCount}`);
      params.push(quantity);
      paramCount++;
    }

    if (notes !== undefined) {
      updates.push(`notes = $${paramCount}`);
      params.push(notes?.trim() || null);
      paramCount++;
    }

    if (updates.length === 0) {
      throw new AppError('No fields to update',400);
    }

    updates.push(`updated_at = CURRENT_TIMESTAMP`);

    const query = `
      UPDATE shopping_cart_items
      SET ${updates.join(', ')}
      WHERE id = $1 AND cart_id = $2
      RETURNING id, quantity, notes
    `;

    const changed = await client.query(query, params);

    if (changed.rows.length === 0) {
      throw new AppError('Item not found in cart',404);
    }

    // Log modification event
    const userId = req.user?.id || null;
    await client.query(
      `INSERT INTO shared_cart_views (shared_cart_id, viewed_by_id, action)
       VALUES ($1, $2, 'modify')`,
      [sharedCart.id, userId]
    );

    logger.info('Shared cart modified', { sharedCartId: sharedCart.id });

    return changed.rows[0];
    },'shared_cart_item_modify');
    sendSuccess(res,result);
  } catch (err) {
    if(err instanceof AppError)return sendError(res,err.status,err.message,err.code);
    logger.error('Error modifying shared cart', err);
    sendError(res, 500, 'Failed to modify cart');
  }
};

/**
 * Add item to shared cart (if permitted)
 * POST /api/shared-carts/:shareToken/items
 * Body: { productId, quantity }
 */
const addItemToSharedCart = async (req, res) => {
  try {
    const { productId, quantity = 1 } = req.body;

    if (!productId) {
      return sendError(res, 400, 'Product ID is required');
    }

    if (!isValidQuantity(quantity)) {
      return sendError(res, 400, `Quantity must be a whole number from 1 to ${MAX_SHARED_CART_QUANTITY}`);
    }

    const result = await withTransaction(pool, async (client) => {
      // Reuse the same token/by-id access checks, but lock the authorized
      // share, cart and current catalog snapshot through the insert.
      // Existing open-link, named-recipient, expiry and can_modify rules
      // are unchanged; no draft-only or new settlement policy.
      const found = await findSharedCart(req,
        'sc.id, sc.cart_id, sc.can_modify, sc.expires_at, sc.customer_id, sc.shared_by', client, true);
      if (!found.row) return found;
      const sharedCart = found.row;

      if (!sharedCart.can_modify) {
        return { status: 403, error: 'This cart cannot be modified' };
      }
      // F-18: a named customer's share cannot be changed by unrelated
      // holders of the bearer link.
      if (!mayActOnSharedCart(sharedCart, req.user?.id)) {
        return { status: 403, error: 'This cart was shared with a specific customer', code: 'shared_cart_customer_mismatch' };
      }

      const { rows: [cart] } = await client.query(
        'SELECT id, currency FROM shopping_carts WHERE id = $1 FOR UPDATE',
        [sharedCart.cart_id]
      );
      if (!cart) return { status: 404, error: 'Shared cart not found or link has expired' };

      const { rows: [product] } = await client.query(
        `SELECT mp.id, mp.price_cents, mp.currency FROM marketplace_products mp
          WHERE mp.id = $1 AND mp.is_active = TRUE AND mp.is_available = TRUE FOR SHARE`,
        [productId]
      );
      if (!product) return { status: 404, error: 'Product not found or unavailable' };
      const productPrice = assertCartItemPrice(cart, product);
      const { rows: [item] } = await client.query(
        `INSERT INTO shopping_cart_items (cart_id, product_id, quantity, unit_price_cents)
         VALUES ($1, $2, $3, $4)
         RETURNING id, product_id, quantity, unit_price_cents`,
        [sharedCart.cart_id, productId, quantity, productPrice]
      );

      await client.query(
        `INSERT INTO shared_cart_views (shared_cart_id, viewed_by_id, action)
         VALUES ($1, $2, 'add_item')`,
        [sharedCart.id, req.user?.id || null]
      );
      return { item, sharedCartId: sharedCart.id };
    }, 'shared_cart_item_add');

    if (!result.item) return sendError(res, result.status, result.error, result.code);
    logger.info('Item added to shared cart', { sharedCartId: result.sharedCartId, productId, quantity });
    sendSuccess(res, result.item, 201);
  } catch (err) {
    if (err instanceof AppError) return sendError(res, err.status, err.message, err.code);
    logger.error('Error adding item to shared cart', err);
    sendError(res, 500, 'Failed to add item');
  }
};

/**
 * Remove item from shared cart (if permitted)
 * DELETE /api/shared-carts/:shareToken/items/:itemId
 */
const removeItemFromSharedCart = async (req, res) => {
  try {
    const { itemId } = req.params;

    const result = await withTransaction(pool,async client=>{
    const found = await findSharedCart(req,
      'sc.id, sc.cart_id, sc.can_modify, sc.expires_at, sc.customer_id, sc.shared_by',client,'update');
    if(!found.row)throw new AppError(found.error,found.status,found.code);
    const sharedCart = found.row;

    if (!sharedCart.can_modify) {
      throw new AppError('This cart cannot be modified',403);
    }
    // F-18: a cart shared with a named customer can only be changed by that
    // customer (or the sharer), not by anyone holding the link.
    if (!mayActOnSharedCart(sharedCart, req.user?.id)) {
      throw new AppError('This cart was shared with a specific customer',403,'shared_cart_customer_mismatch');
    }

    // Remove item
    const query = `
      DELETE FROM shopping_cart_items
      WHERE id = $1 AND cart_id = $2
      RETURNING id
    `;

    const changed = await client.query(query,[itemId,sharedCart.cart_id]);

    if (changed.rows.length === 0) {
      throw new AppError('Item not found in cart',404);
    }

    // Log event
    const userId = req.user?.id || null;
    await client.query(
      `INSERT INTO shared_cart_views (shared_cart_id, viewed_by_id, action)
       VALUES ($1, $2, 'remove_item')`,
      [sharedCart.id, userId]
    );

    logger.info('Item removed from shared cart', { sharedCartId: sharedCart.id });

    return {message:'Item removed'};
    },'shared_cart_item_remove');
    sendSuccess(res,result);
  } catch (err) {
    if(err instanceof AppError)return sendError(res,err.status,err.message,err.code);
    logger.error('Error removing item from shared cart', err);
    sendError(res, 500, 'Failed to remove item');
  }
};

/**
 * Approve a shared cart (customer action)
 * POST /api/shared-carts/:shareToken/approve
 * Body: { notes? }
 */
const approveCart = async (req, res) => {
  try {
    const customerId = req.user.id;
    const { notes, reviewRevision } = req.body;
    const found = await findSharedCart(req,
      'sc.id, sc.cart_id, sc.can_modify, sc.expires_at, sc.customer_id, sc.shared_by');
    if (!found.row) return sendError(res, found.status, found.error, found.code);
    const sharedCart = found.row;
    if (sharedCart.customer_id && String(sharedCart.customer_id) !== String(customerId)) {
      return sendError(res, 403, 'This cart was shared with a specific customer', 'shared_cart_customer_mismatch');
    }
    if (typeof reviewRevision !== 'string' || !/^[0-9a-f]{64}$/.test(reviewRevision)) {
      return sendError(res, 409, 'Review the current items before approving', 'shared_cart_review_required');
    }

    const result = await withTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`marketplace-cart-approval:${sharedCart.id}`]);
      // Reauthorize and lock the same capability inside the transaction.
      const current = await findSharedCart(req,
        'sc.id, sc.cart_id, sc.can_modify, sc.expires_at, sc.customer_id, sc.shared_by', client, 'update');
      if (!current.row || (current.row.customer_id && String(current.row.customer_id) !== String(customerId))) {
        throw new AppError('Shared cart no longer available', 404, 'shared_cart_unavailable');
      }
      const { rows: [cart] } = await client.query(
        'SELECT id, name, description, currency FROM shopping_carts WHERE id = $1 FOR UPDATE', [current.row.cart_id]);
      if (!cart) throw new AppError('Shared cart no longer available', 404, 'shared_cart_unavailable');
      // Parent FOR UPDATE prevents new FK-linked items; lock all existing
      // lines and products, not just currently available ones, until the
      // exact review snapshot is committed.
      const { rows: allItems } = await client.query(
        `SELECT sci.id, sci.product_id, sci.quantity, sci.unit_price_cents, sci.notes,
                mp.name AS product_name, mp.is_active, mp.is_available,to_jsonb(sci)->>'business_variant_id' AS business_variant_id
           FROM shopping_cart_items sci JOIN marketplace_products mp ON mp.id = sci.product_id
          WHERE sci.cart_id = $1
          ORDER BY sci.id FOR SHARE OF sci, mp`, [cart.id]);
      if(allItems.some(row=>row.business_variant_id!=null))throw new AppError('Review of selected variants is unavailable for shared checkout',409,'shared_cart_variant_review_required');
      const snapshot = buildCartApprovalSnapshot(cart, allItems);
      const revision = cartApprovalRevision(snapshot, current.row.id, customerId);
      if (!snapshot.items.length || revision !== reviewRevision) {
        throw new AppError('Cart changed. Review the updated items before approving.', 409, 'shared_cart_review_required');
      }
      const existing = await client.query(
        `SELECT id, status, approved_at, customer_notes FROM cart_approvals
         WHERE shared_cart_id = $1 AND customer_id = $2 AND review_revision = $3 AND status = 'approved'
         LIMIT 1`, [current.row.id, customerId, revision]);
      if (existing.rows.length) {
        // Exact review digest is not enough: a changed instruction must not
        // be silently acknowledged as if it replaced the original approval.
        if ((existing.rows[0].customer_notes?.trim() || null) !== (notes?.trim() || null)) {
          throw new AppError('This cart was already approved with different instructions. Your new note was not saved. Contact the cart owner to amend the approval.', 409, 'shared_cart_approval_note_conflict');
        }
        return { row: existing.rows[0], replayed: true };
      }
      const approval = await client.query(
        `INSERT INTO cart_approvals (cart_id, shared_cart_id, customer_id, status, customer_notes, approved_at, review_revision)
         VALUES ($1, $2, $3, 'approved', $4, CURRENT_TIMESTAMP, $5)
         RETURNING id, status, approved_at`,
        [cart.id, current.row.id, customerId, notes?.trim() || null, revision]);
      await client.query('UPDATE shared_carts SET updated_at = CURRENT_TIMESTAMP WHERE id = $1', [current.row.id]);
      await client.query(
        `INSERT INTO shared_cart_views (shared_cart_id, viewed_by_id, action)
         VALUES ($1, $2, 'approve')`, [current.row.id, customerId]);
      return { row: approval.rows[0], replayed: false };
    }, 'marketplace_cart_approval');

    logger.info('Cart approved', { sharedCartId: sharedCart.id });

    sendSuccess(res, {
      approvalId: result.row.id,
      status: result.row.status,
      approvedAt: result.row.approved_at,
      replayed: result.replayed,
    });
  } catch (err) {
    logger.error('Error approving cart', err);
    if (err instanceof AppError) return sendError(res, err.status, err.message, err.code);
    sendError(res, 500, 'Failed to approve cart');
  }
};

/**
 * Get share analytics
 * GET /api/shared-carts/:sharedCartId/stats
 */
const getShareAnalytics = async (req, res) => {
  try {
    const { sharedCartId } = req.params;
    const helperId = req.user.id;

    // Verify ownership (shared cart owner must be the helper)
    const ownerCheck = await pool.query(
      `SELECT sc.id FROM shared_carts sc
       JOIN shopping_carts c ON sc.cart_id = c.id
       WHERE sc.id = $1 AND c.helper_id = $2`,
      [sharedCartId, helperId]
    );

    if (ownerCheck.rows.length === 0) {
      return sendError(res, 404, 'Shared cart not found or you do not own it');
    }

    // Get stats
    const query = `
      SELECT
        view_count,
        last_viewed_at,
        (SELECT COUNT(*) FROM shared_cart_views WHERE shared_cart_id = $1 AND action = 'view') as view_events,
        (SELECT COUNT(*) FROM shared_cart_views WHERE shared_cart_id = $1 AND action IN ('add_item', 'remove_item', 'modify')) as edit_events,
        (SELECT COUNT(*) FROM shared_cart_views WHERE shared_cart_id = $1 AND action = 'approve') as approvals,
        (SELECT COUNT(DISTINCT viewed_by_id) FROM shared_cart_views WHERE shared_cart_id = $1) as unique_viewers
      FROM shared_carts
      WHERE id = $1
    `;

    const result = await pool.query(query, [sharedCartId]);

    const stats = result.rows[0] || {
      view_count: 0,
      last_viewed_at: null,
      view_events: 0,
      edit_events: 0,
      approvals: 0,
      unique_viewers: 0,
    };

    sendSuccess(res, stats);
  } catch (err) {
    logger.error('Error getting share analytics', err);
    sendError(res, 500, 'Failed to get analytics');
  }
};

/**
 * Revoke a share link
 * DELETE /api/shared-carts/:sharedCartId
 */
const revokeShare = async (req, res) => {
  try {
    const { sharedCartId } = req.params;
    const helperId = req.user.id;

    // Verify ownership
    const ownerCheck = await pool.query(
      `SELECT sc.id FROM shared_carts sc
       JOIN shopping_carts c ON sc.cart_id = c.id
       WHERE sc.id = $1 AND c.helper_id = $2`,
      [sharedCartId, helperId]
    );

    if (ownerCheck.rows.length === 0) {
      return sendError(res, 404, 'Shared cart not found or you do not own it');
    }

    // Revocation closes the capability immediately without deleting prior
    // approvals/views. Cart/account deletion retains its existing policy.
    await pool.query(
      `UPDATE shared_carts sc SET expires_at = LEAST(COALESCE(sc.expires_at, NOW()), NOW()),
         updated_at = CURRENT_TIMESTAMP
        FROM shopping_carts c WHERE sc.id = $1 AND c.id = sc.cart_id AND c.helper_id = $2`,
      [sharedCartId, helperId]
    );

    logger.info('Share link revoked', { sharedCartId });
    sendSuccess(res, { message: 'Share link revoked; existing approval history retained' });
  } catch (err) {
    logger.error('Error revoking share link', err);
    sendError(res, 500, 'Failed to revoke share link');
  }
};

const materialCheckout = require('../services/sharedCartCheckout');
async function materialCheckoutStatus(req,res){
  try{
    const data=await materialCheckout.statusForShare(pool,{shareId:req.params.sharedCartId,actorId:req.user.id});
    res.set('Cache-Control','private, no-store');return sendSuccess(res,data);
  }catch(err){return sendError(res,err instanceof AppError?err.status:500,err instanceof AppError?err.message:'Could not read materials checkout',err.code);}
}
async function prepareMaterialCheckout(req,res){
  try{
    const result=await withTransaction(pool,client=>materialCheckout.createPayerCart(client,{shareId:req.params.sharedCartId,actorId:req.user.id,reviewRevision:req.body?.reviewRevision}),'shared_cart_checkout');
    res.set('Cache-Control','private, no-store');return sendSuccess(res,result,result.replayed?200:201);
  }catch(err){return sendError(res,err instanceof AppError?err.status:500,err instanceof AppError?err.message:'Could not prepare materials checkout',err.code);}
}
async function jobMaterialsCheckout(req,res){
  try{
    const materials=await materialCheckout.listJobMaterials(pool,{jobId:req.params.jobId,actorId:req.user.id});
    res.set('Cache-Control','private, no-store');return sendSuccess(res,{materials});
  }catch(err){return sendError(res,err instanceof AppError?err.status:500,err instanceof AppError?err.message:'Could not read materials orders',err.code);}
}
module.exports = {
  _isValidQuantity: isValidQuantity,
  _mayActOnSharedCart: mayActOnSharedCart,
  listMySharedCarts,
  shareCart,
  viewSharedCart,
  modifySharedCart,
  addItemToSharedCart,
  removeItemFromSharedCart,
  approveCart,
  getShareAnalytics,
  revokeShare,
  materialCheckoutStatus,prepareMaterialCheckout,jobMaterialsCheckout,
};
