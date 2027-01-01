'use strict';

// MK-02 (sector audit 2026-12-15): marketplace stock reservation.
// Checkout used to check quantity_available and then do nothing, so
// the last unit could be sold many times. The flow now is:
//   reserve  at payment-intent/order creation (atomic conditional
//            update: quantity_available - reserved_quantity >= qty)
//   commit   when the order transitions pending -> paid
//            (quantity_available and reserved_quantity both drop,
//            quantity_sold rises)
//   release  when a pending order is cancelled or expires
//            (reserved_quantity drops, stock is sellable again)
// marketplace_stock_reservations is the idempotency anchor: only a
// row still 'reserved' can commit or release, so retries of confirm,
// webhook, or cancel never move the same units twice. All functions
// take the caller's transaction client so the stock move commits or
// rolls back with the order transition it belongs to.
//
// Retail decrement/catalog (2026-12-20): when the sold product is a
// business catalog mirror (marketplace_products.business_product_id),
// commit also decrements the catalog source of truth
// (business_product_inventory) and writes business_product_stock_history
// 'sale' rows referenced to the order; a full-refund restock returns
// the units to the exact variants they came from. Before this, only
// the mirror moved and owner stock counts/low-stock alerts were
// permanently wrong. catalog_stock_applied_at on the reservation is
// the marker the mirror sync uses to subtract only pre-change
// committed sales from catalog stock.

const logger = require('../utils/logger');
const variantStock = require('./marketplaceVariants');

class OutOfStockError extends Error {
  constructor(productId) {
    super('One or more items are out of stock');
    this.name = 'OutOfStockError';
    this.status = 409;
    this.statusCode = 409;
    this.code = 'out_of_stock';
    this.productId = productId;
  }
}

// Aggregate duplicate product lines so one reservation row carries
// the full quantity for the order.
function aggregateLines(lines) {
  const byProduct = new Map();
  for (const line of lines || []) {
    const productId = line.product_id || line.productId;
    const quantity = Number(line.quantity);
    if (!productId || !Number.isInteger(quantity) || quantity <= 0) {
      throw new OutOfStockError(productId || null);
    }
    byProduct.set(productId, (byProduct.get(productId) || 0) + quantity);
  }
  return [...byProduct.entries()].map(([product_id, quantity]) => ({ product_id, quantity }));
}

async function catalogProductIdFor(client, marketplaceProductId) {
  const { rows } = await client.query(
    'SELECT business_product_id FROM marketplace_products WHERE id = $1',
    [marketplaceProductId]
  );
  return rows[0] ? rows[0].business_product_id : null;
}

/**
 * Take sold units out of business_product_inventory, largest variant
 * stock first (order items carry no variant, so allocation is
 * deterministic rather than exact). Returns true when the product is
 * a catalog mirror, even on shortfall: the money already moved, the
 * shortfall is logged for ops, and the caller still marks the
 * reservation catalog-applied so the mirror sync never subtracts
 * these units a second time.
 */
async function decrementCatalogStock(client, orderId, marketplaceProductId, quantity) {
  const businessProductId = await catalogProductIdFor(client, marketplaceProductId);
  if (!businessProductId) return false;
  const { rows: variants } = await client.query(
    `SELECT i.variant_id, i.stock_quantity
       FROM business_product_inventory i
       JOIN business_product_variants v ON v.id = i.variant_id
      WHERE v.product_id = $1
      ORDER BY i.stock_quantity DESC, i.variant_id
      FOR UPDATE OF i`,
    [businessProductId]
  );
  let remaining = quantity;
  for (const variant of variants) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, Math.max(0, Number(variant.stock_quantity) || 0));
    if (take <= 0) continue;
    await client.query(
      `UPDATE business_product_inventory
          SET stock_quantity = stock_quantity - $2, updated_at = NOW()
        WHERE variant_id = $1`,
      [variant.variant_id, take]
    );
    await client.query(
      `INSERT INTO business_product_stock_history
         (variant_id, change_type, quantity_change, reason, reference_type, reference_id)
       VALUES ($1, 'sale', $2, $3, 'marketplace_order', $4)`,
      [variant.variant_id, -take, `Marketplace order ${orderId}`, String(orderId)]
    );
    remaining -= take;
  }
  if (remaining > 0) {
    logger.warn('Catalog stock shortfall on paid marketplace order', {
      orderId, marketplaceProductId, businessProductId,
      requested: quantity, shortfall: remaining,
    });
  }
  return true;
}

/**
 * Return refunded units to the exact variants the sale took them
 * from, using the referenced stock-history rows. Sales committed
 * before catalog decrement existed have no such rows and correctly
 * return nothing: their units were never taken out of the catalog.
 */
async function restockCatalogStock(client, orderId, marketplaceProductId, quantity) {
  const businessProductId = await catalogProductIdFor(client, marketplaceProductId);
  if (!businessProductId) return false;
  const { rows: net } = await client.query(
    `SELECT h.variant_id, (-SUM(h.quantity_change))::int AS outstanding
       FROM business_product_stock_history h
       JOIN business_product_variants v ON v.id = h.variant_id
      WHERE h.reference_type = 'marketplace_order'
        AND h.reference_id = $1
        AND h.change_type IN ('sale', 'return')
        AND v.product_id = $2
      GROUP BY h.variant_id
     HAVING -SUM(h.quantity_change) > 0
      ORDER BY h.variant_id`,
    [String(orderId), businessProductId]
  );
  let remaining = quantity;
  for (const row of net) {
    if (remaining <= 0) break;
    const give = Math.min(remaining, Number(row.outstanding) || 0);
    if (give <= 0) continue;
    await client.query(
      `UPDATE business_product_inventory
          SET stock_quantity = stock_quantity + $2, updated_at = NOW()
        WHERE variant_id = $1`,
      [row.variant_id, give]
    );
    await client.query(
      `INSERT INTO business_product_stock_history
         (variant_id, change_type, quantity_change, reason, reference_type, reference_id)
       VALUES ($1, 'return', $2, $3, 'marketplace_order', $4)`,
      [row.variant_id, give, `Marketplace order ${orderId} refund`, String(orderId)]
    );
    remaining -= give;
  }
  return true;
}

/**
 * Reserve stock for a new pending order. Throws OutOfStockError when
 * any line cannot be fully reserved; the caller's transaction rolls
 * back, so a partial reservation never survives.
 */
async function assertReusableStockHold(client,{orderId,cartId,userId,paymentIntentId,lines}){
 const {rows:owners}=await client.query(`SELECT o.id FROM marketplace_orders o
   WHERE o.id=$1 AND o.cart_id=$2 AND o.customer_id=$3 AND o.status='pending'
    AND o.created_at > clock_timestamp()-interval '30 minutes' FOR UPDATE OF o`,[orderId,cartId,userId]);
 if(owners.length!==1)throw new OutOfStockError(null);
 const {rows:payments}=await client.query(`SELECT id FROM marketplace_transactions WHERE order_id=$1 AND payment_intent_id=$2
    AND status IN ('requires_payment_method','requires_confirmation','requires_action') FOR UPDATE`,[orderId,paymentIntentId]);
 if(payments.length!==1)throw new OutOfStockError(null);
 const expected=aggregateLines(lines);
 const {rows:holds}=await client.query(`SELECT r.product_id,r.quantity,r.status,p.quantity_available,p.reserved_quantity
   FROM marketplace_stock_reservations r JOIN marketplace_products p ON p.id=r.product_id
   WHERE r.order_id=$1 ORDER BY r.product_id FOR UPDATE OF r,p`,[orderId]);
 if(holds.length!==expected.length)throw new OutOfStockError(null);
 for(const line of expected){
   const held=holds.find(h=>String(h.product_id)===String(line.product_id));
   if(!held||held.status!=='reserved'||Number(held.quantity)!==line.quantity||Number(held.reserved_quantity)<line.quantity||
      Number(held.quantity_available)<Number(held.reserved_quantity))throw new OutOfStockError(line.product_id);
 }
 if((lines||[]).some(l=>l.business_variant_id!=null))await variantStock.assertReservedVariants(client,orderId);
 return true;
}

async function reserveStockForOrder(client, orderId, lines) {
  if ((lines || []).some(line => line.business_variant_id != null)) await variantStock.reserveVariants(client, orderId);
  for (const line of aggregateLines(lines)) {
    // Review fix (LOW 6): insert the idempotency row FIRST. A retry
    // of the same reservation finds its row already there and must
    // not increment reserved_quantity a second time; only the call
    // that inserted the row moves the counter.
    const { rows: inserted } = await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)
       VALUES ($1, $2, $3, 'reserved')
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING order_id`,
      [orderId, line.product_id, line.quantity]
    );
    if (!inserted.length) {
      const { rows: existing } = await client.query(
        `SELECT quantity, status FROM marketplace_stock_reservations
          WHERE order_id = $1 AND product_id = $2`,
        [orderId, line.product_id]
      );
      if (existing[0] && existing[0].status === 'reserved'
        && Number(existing[0].quantity) === line.quantity) {
        continue; // idempotent retry: counter already carries these units
      }
      throw new OutOfStockError(line.product_id);
    }
    const { rowCount } = await client.query(
      `UPDATE marketplace_products
          SET reserved_quantity = COALESCE(reserved_quantity, 0) + $2,
              updated_at = NOW()
        WHERE id = $1
          AND COALESCE(quantity_available, 0) - COALESCE(reserved_quantity, 0) >= $2`,
      [line.product_id, line.quantity]
    );
    if (!rowCount) {
      await client.query(
        `DELETE FROM marketplace_stock_reservations
          WHERE order_id = $1 AND product_id = $2 AND status = 'reserved'`,
        [orderId, line.product_id]
      );
      throw new OutOfStockError(line.product_id);
    }
  }
}

/**
 * Commit reservations when the order is paid. Idempotent: rows that
 * already committed or released are untouched. A paid order with no
 * reservation rows (created before reservations existed) decrements
 * directly, floored at zero, because the money already moved and
 * refusing the paid transition would strand a real payment; the
 * shortfall is logged for ops instead of inventing stock.
 */
async function commitStockForOrder(client, orderId) {
  const exactVariants = await variantStock.transitionVariants(client, orderId, 'committed');
  const { rows: reserved } = await client.query(
    `UPDATE marketplace_stock_reservations
        SET status = 'committed', updated_at = NOW()
      WHERE order_id = $1 AND status = 'reserved'
      RETURNING product_id, quantity`,
    [orderId]
  );
  for (const row of reserved) {
    await client.query(
      `UPDATE marketplace_products
          SET quantity_available = GREATEST(0, COALESCE(quantity_available, 0) - $2),
              reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
              quantity_sold = COALESCE(quantity_sold, 0) + $2,
              updated_at = NOW()
        WHERE id = $1`,
      [row.product_id, row.quantity]
    );
    if (exactVariants.has(String(row.product_id)) || await decrementCatalogStock(client, orderId, row.product_id, row.quantity)) {
      await client.query(
        `UPDATE marketplace_stock_reservations
            SET catalog_stock_applied_at = NOW()
          WHERE order_id = $1 AND product_id = $2`,
        [orderId, row.product_id]
      );
    }
  }
  if (reserved.length) return { committed: reserved.length, legacy: false };

  const { rows: existing } = await client.query(
    'SELECT COUNT(*)::int AS n FROM marketplace_stock_reservations WHERE order_id = $1',
    [orderId]
  );
  if (existing[0] && existing[0].n > 0) return { committed: 0, legacy: false };

  const { rows: lines } = await client.query(
    `SELECT product_id, SUM(quantity)::int AS quantity
       FROM marketplace_order_items WHERE order_id = $1 GROUP BY product_id`,
    [orderId]
  );
  let committed = 0;
  for (const line of lines) {
    // Anchor first: a replayed legacy commit finds its row and must
    // not decrement the mirror or the catalog a second time.
    const { rows: inserted } = await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)
       VALUES ($1, $2, $3, 'committed')
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING order_id`,
      [orderId, line.product_id, line.quantity]
    );
    if (!inserted.length) continue;
    const { rows: updated } = await client.query(
      `UPDATE marketplace_products
          SET quantity_available = GREATEST(0, COALESCE(quantity_available, 0) - $2),
              quantity_sold = COALESCE(quantity_sold, 0) + $2,
              updated_at = NOW()
        WHERE id = $1
        RETURNING quantity_available`,
      [line.product_id, line.quantity]
    );
    if (!updated.length) {
      logger.warn('Paid marketplace order line has no product row to decrement', {
        orderId, productId: line.product_id,
      });
      continue;
    }
    committed += 1;
    if (await decrementCatalogStock(client, orderId, line.product_id, line.quantity)) {
      await client.query(
        `UPDATE marketplace_stock_reservations
            SET catalog_stock_applied_at = NOW()
          WHERE order_id = $1 AND product_id = $2`,
        [orderId, line.product_id]
      );
    }
  }
  return { committed, legacy: true };
}

/**
 * Release reservations when a pending order is cancelled or expires.
 * Idempotent for the same reason as commit.
 */
async function releaseStockForOrder(client, orderId) {
  await variantStock.transitionVariants(client, orderId, 'released');
  const { rows: released } = await client.query(
    `UPDATE marketplace_stock_reservations
        SET status = 'released', updated_at = NOW()
      WHERE order_id = $1 AND status = 'reserved'
      RETURNING product_id, quantity`,
    [orderId]
  );
  for (const row of released) {
    await client.query(
      `UPDATE marketplace_products
          SET reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
              updated_at = NOW()
        WHERE id = $1`,
      [row.product_id, row.quantity]
    );
  }
  return { released: released.length };
}

// Physical return receipt, not money state, authorizes sellable stock.
// The order row is already locked by the return transaction; each
// reservation caps aggregate restored units. Catalog variants require
// the exact purchased variant or a proven original stock-history debit.
async function restockPhysicalReturnUnits(client,{orderId,orderItemId,quantity,variantId=null}){
 const { AppError }=require('../middleware/errorHandler');
 const fail=(message)=>{throw new AppError(message,409,'return_restock_unverified');};
 if(!Number.isSafeInteger(quantity)||quantity<1)fail('Invalid restock quantity');
 const {rows:[line]}=await client.query(
   `SELECT oi.*,mp.business_product_id,mp.quantity_sold FROM marketplace_order_items oi
     JOIN marketplace_products mp ON mp.id=oi.product_id WHERE oi.id=$1 AND oi.order_id=$2 FOR UPDATE OF mp`,
   [orderItemId,orderId]);
 if(!line)fail('Purchased item was not found');
 const {rows:[reservation]}=await client.query(
   'SELECT * FROM marketplace_stock_reservations WHERE order_id=$1 AND product_id=$2 FOR UPDATE',[orderId,line.product_id]);
 if(!reservation||reservation.status!=='committed'||Number(reservation.quantity)-Number(reservation.restocked_quantity||0)<quantity
    ||Number(line.quantity_sold)<quantity)fail('Original committed stock for this return cannot be verified');
 if(line.business_variant_id){
   if(variantId&&String(variantId)!==String(line.business_variant_id))fail('Returned variant differs from the purchased variant');
   const result=await require('./marketplaceVariants').restockVariantLine(client,orderItemId,quantity);
   if(!result?.handled||result.restocked!==quantity)fail('Exact variant restoration could not be verified');
 }else if(line.business_product_id){
   if(!reservation.catalog_stock_applied_at)fail('Original catalog stock decrement was not recorded');
   const {rows:net}=await client.query(
     `SELECT h.variant_id,(-SUM(h.quantity_change))::int AS outstanding
      FROM business_product_stock_history h JOIN business_product_variants v ON v.id=h.variant_id
      WHERE h.reference_type='marketplace_order' AND h.reference_id=$1 AND h.change_type IN('sale','return')
        AND v.product_id=$2 GROUP BY h.variant_id HAVING -SUM(h.quantity_change)>0 ORDER BY h.variant_id`,
     [String(orderId),line.business_product_id]);
   const chosen=variantId?net.find(v=>String(v.variant_id)===String(variantId)):net.length===1?net[0]:null;
   if(!chosen||Number(chosen.outstanding)<quantity)fail('Confirm an exact sold variant before restocking');
   const updated=await client.query('UPDATE business_product_inventory SET stock_quantity=stock_quantity+$2,updated_at=NOW() WHERE variant_id=$1 RETURNING variant_id',[chosen.variant_id,quantity]);
   if(!updated.rows.length)fail('Original variant inventory is unavailable');
   await client.query(`INSERT INTO business_product_stock_history(variant_id,change_type,quantity_change,reason,reference_type,reference_id)
     VALUES($1,'return',$2,'Physically received marketplace return','marketplace_order',$3)`,[chosen.variant_id,quantity,String(orderId)]);
 }else if(variantId)fail('This marketplace item has no catalog variant');
 await client.query(`UPDATE marketplace_products SET quantity_available=COALESCE(quantity_available,0)+$2,
   quantity_sold=quantity_sold-$2,updated_at=NOW() WHERE id=$1`,[line.product_id,quantity]);
 await client.query(`UPDATE marketplace_stock_reservations SET restocked_quantity=restocked_quantity+$3,
   status=CASE WHEN restocked_quantity+$3=quantity THEN 'restocked' ELSE status END,updated_at=NOW()
   WHERE order_id=$1 AND product_id=$2`,[orderId,line.product_id,quantity]);
 return {restocked:quantity};
}

/**
 * Review fix (MED 2, D-2211): a full refund restocks. Committed
 * reservations return their units to quantity_available and unwind
 * quantity_sold; a reservation still 'reserved' (payment succeeded
 * but the paid transition never ran) simply releases its hold.
 * Idempotent: only rows still committed/reserved move, and the
 * 'restocked' status is the anchor, so a replayed refund settlement
 * never restocks twice. Legacy paid orders with no reservation rows
 * get restocked rows inserted as the anchor before units return.
 * Partial refunds do not restock (D-2211): the amount is not
 * itemized and the buyer may keep the goods.
 */
async function restockStockForOrder(client, orderId) {
  const exactVariants = await variantStock.transitionVariants(client, orderId, 'restocked');
  const { rows: moved } = await client.query(
    `WITH prior AS (
       SELECT order_id, product_id, quantity-restocked_quantity AS quantity, status AS prior_status
         FROM marketplace_stock_reservations
        WHERE order_id = $1 AND status IN ('committed', 'reserved')
        FOR UPDATE
     ), moved AS (
       UPDATE marketplace_stock_reservations r
          SET status = 'restocked', restocked_quantity=r.quantity, updated_at = NOW()
         FROM prior
        WHERE r.order_id = prior.order_id AND r.product_id = prior.product_id
          AND r.status = prior.prior_status
       RETURNING r.product_id, prior.quantity, prior.prior_status
     )
     SELECT product_id, quantity, prior_status FROM moved`,
    [orderId]
  );
  let restocked = 0;
  for (const row of moved) {
    if (row.prior_status === 'committed') {
      if(exactVariants.has(String(row.product_id))&&exactVariants.get(String(row.product_id))!==Number(row.quantity))throw new OutOfStockError(row.product_id);
      // Units had left quantity_available and entered quantity_sold
      // at payment; a full refund returns both.
      await client.query(
        `UPDATE marketplace_products
            SET quantity_available = COALESCE(quantity_available, 0) + $2,
                quantity_sold = GREATEST(0, COALESCE(quantity_sold, 0) - $2),
                updated_at = NOW()
          WHERE id = $1`,
        [row.product_id, exactVariants.has(String(row.product_id)) ? exactVariants.get(String(row.product_id)) : row.quantity]
      );
      if (!exactVariants.has(String(row.product_id))) await restockCatalogStock(client, orderId, row.product_id, row.quantity);
    } else {
      // Still only a hold: releasing it makes the units sellable
      // again without inventing stock or unwinding a sale.
      await client.query(
        `UPDATE marketplace_products
            SET reserved_quantity = GREATEST(0, COALESCE(reserved_quantity, 0) - $2),
                updated_at = NOW()
          WHERE id = $1`,
        [row.product_id, row.quantity]
      );
    }
    restocked += 1;
  }
  if (moved.length) return { restocked };

  const { rows: existing } = await client.query(
    'SELECT COUNT(*)::int AS n FROM marketplace_stock_reservations WHERE order_id = $1',
    [orderId]
  );
  if (existing[0] && existing[0].n > 0) return { restocked: 0 };

  const { rows: lines } = await client.query(
    `SELECT product_id, SUM(quantity)::int AS quantity
       FROM marketplace_order_items WHERE order_id = $1 GROUP BY product_id`,
    [orderId]
  );
  for (const line of lines) {
    const { rows: inserted } = await client.query(
      `INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status,restocked_quantity)
       VALUES ($1, $2, $3, 'restocked',$3)
       ON CONFLICT (order_id, product_id) DO NOTHING
       RETURNING order_id`,
      [orderId, line.product_id, line.quantity]
    );
    if (!inserted.length) continue;
    await client.query(
      `UPDATE marketplace_products
          SET quantity_available = COALESCE(quantity_available, 0) + $2,
              quantity_sold = GREATEST(0, COALESCE(quantity_sold, 0) - $2),
              updated_at = NOW()
        WHERE id = $1`,
      [line.product_id, line.quantity]
    );
    await restockCatalogStock(client, orderId, line.product_id, line.quantity);
    restocked += 1;
  }
  return { restocked };
}

class PaymentReconciliationError extends Error {
  constructor(message, code = 'payment_reconciliation_required') {
    super(message);
    this.name = 'PaymentReconciliationError';
    this.status = 409;
    this.statusCode = 409;
    this.code = code;
  }
}

const OPEN_INTENT_STATUSES = [
  'requires_payment_method', 'requires_confirmation',
  'requires_action', 'processing',
];

/**
 * Review fix (HIGH 1, D-2214): before any pending order is
 * cancelled or expired, reconcile its PaymentIntents with Stripe.
 * The old cancel swallowed Stripe's refusal and marked the local
 * transaction canceled even when the intent had already SUCCEEDED:
 * buyer paid, order cancelled, stock released and resold, no
 * refund. Money fails closed now:
 *   - succeeded intent: the order transitions pending -> paid and
 *     stock commits in one transaction; the caller must not cancel.
 *   - open intent: cancelled at Stripe first, only then marked
 *     canceled locally.
 *   - anything unverifiable (no Stripe client, retrieve/cancel
 *     failure, evidence mismatch, terminal order with a succeeded
 *     intent): PaymentReconciliationError, local state untouched,
 *     so the caller refuses or retries instead of stranding money.
 */
async function reconcileOrderPaymentBeforeCancel(pool, stripe, orderId) {
  const { rows } = await pool.query(
    `SELECT mt.payment_intent_id, mt.amount_cents, mt.currency, mt.status,
            mo.status AS order_status, mo.customer_id, mo.credit_paid_minor
       FROM marketplace_transactions mt
       JOIN marketplace_orders mo ON mo.id = mt.order_id
      WHERE mt.order_id = $1
        AND mt.status IN ('requires_payment_method', 'requires_confirmation',
                          'requires_action', 'processing', 'succeeded')`,
    [orderId]
  );
  let cancelled = 0;
  for (const row of rows) {
    if (!stripe || typeof stripe.paymentIntents?.retrieve !== 'function') {
      throw new PaymentReconciliationError(
        'Payment state cannot be verified right now. Please try again shortly.'
      );
    }
    let intent;
    try {
      intent = await stripe.paymentIntents.retrieve(row.payment_intent_id);
    } catch (err) {
      logger.warn('Failed to retrieve marketplace PaymentIntent before cancel', {
        orderId, paymentIntentId: row.payment_intent_id, error: err.message,
      });
      throw new PaymentReconciliationError(
        'Payment state cannot be verified right now. Please try again shortly.'
      );
    }
    if(!intent||intent.id!==row.payment_intent_id)throw new PaymentReconciliationError('Payment identity could not be verified.');
    if (intent.status === 'succeeded') {
      let settled;
      try {
        settled=await require('./marketplacePaymentSettlement').settleCard(pool,{orderId,paymentIntent:intent});
      } catch(error){
        throw new PaymentReconciliationError('Payment evidence does not match this order and needs reconciliation.',error.code==='order_not_payable'?'order_already_paid':'payment_reconciliation_required');
      }
      const transitioned=settled.transitioned;
      if(transitioned){
        await require('../controllers/cartCheckoutController').processAffiliateCommissions(orderId,settled.order.customer_id);
        const {sendOrderConfirmationEmail,sendPaymentReceivedEmail}=require('./orderNotificationService');
        setImmediate(async()=>{try{await sendOrderConfirmationEmail(orderId);await sendPaymentReceivedEmail(orderId);}catch(error){logger.warn('Marketplace paid reconcile email failed',{orderId,error:error.message});}});
      }
      logger.warn('Marketplace order was already paid at cancel time; transitioned to paid', {
        orderId, paymentIntentId: row.payment_intent_id, transitioned,
      });
      // Cashback earn at paid (slice C); idempotent, sweep-backed.
      require('./retailCashbackService').hookRetailCashback(orderId, 'earn');
      return { paid: true, cancelled, paymentIntentId: row.payment_intent_id, transitioned };
    }
    if (intent.status === 'canceled') {
      await pool.query(
        `UPDATE marketplace_transactions
            SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
          WHERE order_id = $1 AND payment_intent_id = $2
            AND status = ANY($3)`,
        [orderId, row.payment_intent_id, OPEN_INTENT_STATUSES]
      );
      cancelled += 1;
      continue;
    }
    if (!OPEN_INTENT_STATUSES.includes(intent.status) || intent.status === 'processing') {
      throw new PaymentReconciliationError(
        'Payment is still processing and cannot be cancelled yet. Please try again shortly.'
      );
    }
    let cancelledIntent;
    try {
      cancelledIntent = await stripe.paymentIntents.cancel(row.payment_intent_id);
    } catch (err) {
      // Stripe refuses to cancel a succeeded intent. Re-read the
      // truth instead of marking the local row canceled on a guess.
      logger.warn('Stripe refused marketplace PaymentIntent cancel; re-checking status', {
        orderId, paymentIntentId: row.payment_intent_id, error: err.message,
      });
      let rechecked = null;
      try {
        rechecked = await stripe.paymentIntents.retrieve(row.payment_intent_id);
      } catch { /* fall through to reconciliation error */ }
      if (rechecked && rechecked.status === 'succeeded') {
        throw new PaymentReconciliationError(
          'This order was already paid and needs a refund, not a cancellation.',
          'order_already_paid'
        );
      }
      if (!rechecked || rechecked.status !== 'canceled'||rechecked.id!==row.payment_intent_id) {
        throw new PaymentReconciliationError(
          'Payment cancellation could not be confirmed. Please try again shortly.'
        );
      }
      cancelledIntent = rechecked;
    }
    if (cancelledIntent.status !== 'canceled'||cancelledIntent.id!==row.payment_intent_id) {
      throw new PaymentReconciliationError(
        'Payment cancellation could not be confirmed. Please try again shortly.'
      );
    }
    await pool.query(
      `UPDATE marketplace_transactions
          SET status = 'canceled', updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $1 AND payment_intent_id = $2
          AND status = ANY($3)`,
      [orderId, row.payment_intent_id, OPEN_INTENT_STATUSES]
    );
    cancelled += 1;
  }
  return { paid: false, cancelled };
}

/**
 * Backwards-compatible name. Semantics changed by the HIGH 1 fix:
 * this now reconciles first and throws instead of swallowing a
 * Stripe refusal, and reports { paid: true } when the money had
 * already moved. Callers must not cancel the order when paid.
 */
async function cancelOpenPaymentIntents(pool, stripe, orderId) {
  return reconcileOrderPaymentBeforeCancel(pool, stripe, orderId);
}

module.exports = {
  OutOfStockError,
  aggregateLines,
  assertReusableStockHold,
  decrementCatalogStock,
  restockCatalogStock,
  reserveStockForOrder,
  commitStockForOrder,
  releaseStockForOrder,
  restockStockForOrder,restockPhysicalReturnUnits,
  PaymentReconciliationError,
  reconcileOrderPaymentBeforeCancel,
  cancelOpenPaymentIntents,
};
