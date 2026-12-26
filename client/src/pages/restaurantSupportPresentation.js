export const SUPPORT_ISSUES = ['missing_item', 'wrong_item', 'food_quality', 'late_order', 'payment_problem', 'restaurant_closed', 'delivery_issue', 'other'];
export const CUSTOMER_RESOLUTIONS = ['', 'refund', 'partial_refund', 'store_credit', 'apology_only', 'replacement_item'];

const LABELS = {
  issue: SUPPORT_ISSUES,
  resolution: ['refund', 'partial_refund', 'store_credit', 'replacement_item', 'remake_order', 'discount_code', 'apology_only', 'no_action', 'escalate_to_oxsteed'],
  status: ['new', 'awaiting_restaurant', 'awaiting_customer', 'awaiting_oxsteed', 'awaiting_runner', 'investigating', 'resolution_offered', 'resolved', 'closed', 'reopened', 'escalated', 'canceled'],
  priority: ['low', 'normal', 'high', 'urgent'],
  sender: ['customer', 'restaurant', 'oxsteed', 'runner', 'system', 'admin'],
  attachment: ['proof', 'receipt', 'photo', 'other'],
  event: ['case_created', 'message_added', 'internal_note_added', 'attachment_added', 'case_reopened', 'resolution_accepted', 'restaurant_responded', 'case_assigned', 'resolution_offered', 'case_resolved', 'escalated', 'oxsteed_replied', 'deescalated', 'refund_approved'],
};

export function supportLabel(t, group, value) {
  // Older stored customer requests may have the previous UI's replacement code.
  const normalized = group === 'resolution' && value === 'replacement' ? 'replacement_item' : value;
  return LABELS[group]?.includes(normalized)
    ? t(`restaurantSupport.labels.${group}.${normalized}`)
    : t('restaurantSupport.unknown');
}

export function supportTitle(t, record) {
  const title = record?.title?.trim();
  // The server generates issue.replace(/_/g, ' ') as its default title.
  if (title && title !== record?.issue_type && title !== record?.issue_type?.replace(/_/g, ' ')) return title;
  return record?.issue_type ? supportLabel(t, 'issue', record.issue_type) : t('support.case');
}

export function positiveId(value) {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function orderPair(order) {
  const orderId = positiveId(order?.id);
  const restaurantId = positiveId(order?.restaurant_id ?? order?.restaurantId);
  return orderId && restaurantId ? { orderId, restaurantId } : null;
}
