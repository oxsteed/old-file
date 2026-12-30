'use strict';
const crypto = require('crypto');

// Record exactly the customer-visible orderable lines and their stamped
// prices/currency. Sorting by stable identity keeps identical reviews safe
// to retry regardless of database row order.
function buildCartApprovalSnapshot(cart, rows) {
  return {
    cartId: String(cart.id),
    name: cart.name || '',
    description: cart.description || null,
    currency: String(cart.currency || ''),
    items: rows.filter(row => row.is_active !== false && row.is_available !== false).map(row => ({
      id: String(row.id), productId: String(row.product_id), name: row.product_name || '',
      quantity: Number(row.quantity), unitPriceCents: Number(row.unit_price_cents),
      notes: row.notes || null,
    })).sort((a,b) => a.id.localeCompare(b.id)),
  };
}
function cartApprovalRevision(snapshot, shareId, customerId) {
  if (!shareId) throw new Error('Missing share identity');
  // A guest review is not reusable after sign-in. Scope the digest to both
  // its share capability and reviewing identity without storing cart content.
  return crypto.createHash('sha256').update(JSON.stringify(['cart-review-v1', String(shareId), customerId == null ? null : String(customerId), snapshot])).digest('hex');
}
module.exports = { buildCartApprovalSnapshot, cartApprovalRevision };
