const STATUS_TRANSLATION_KEYS = Object.freeze({
  enabled: 'statusEnabled',
  draft: 'statusDraft',
  active: 'activeStatus',
  balanced: 'statusBalanced',
  pending: 'statusPending',
  pending_approval: 'statusPending',
  running: 'statusRunning',
  difference: 'statusDifference',
  failed: 'statusFailed',
  suspended: 'suspendedStatus',
  terminated: 'statusTerminated',
  expired: 'expiredStatus',
  paid: 'statusPaid',
  approved: 'statusApproved',
  voided: 'statusVoided',
  open: 'openStatus',
  in_review: 'underReviewStatus',
  resolved: 'resolvedStatus',
  resolved_customer: 'adminDisputeResolvedCustomer',
  resolved_merchant: 'adminDisputeResolvedMerchant',
  rejected: 'rejectedStatus',
  disputed: 'statusDisputed',
  reversed: 'statusReversed',
  revoked: 'rejectedStatus',
  posted: 'statusPosted',
  held: 'reservedStatus',
  reserved: 'reservedStatus',
  captured: 'capturedStatus',
  released: 'releasedStatus',
  refunded: 'statusRefunded',
  closed: 'closedStatus',
  none: 'statusNone',
  initiated: 'statusInitiated',
  matched: 'statusMatched',
  mismatch: 'statusMismatch',
});

const ORDER_TYPE_TRANSLATION_KEYS = Object.freeze({
  pickup: 'orderTypePickup',
  dine_in: 'orderTypeDineIn',
  delivery: 'orderTypeDelivery',
});

const TRANSACTION_TYPE_TRANSLATION_KEYS = Object.freeze({
  load: 'transactionLoad',
  purchase: 'transactionPurchase',
  refund: 'transactionRefund',
  transfer: 'transactionTransfer',
  adjustment: 'transactionAdjustment',
  settlement: 'transactionSettlement',
  media_creator_settlement: 'transactionSettlement',
  settlement_reversal: 'transactionSettlementReversal',
  fee: 'transactionFee',
  funding: 'transactionFunding',
  reserve_release: 'transactionReserveRelease',
  cash_out: 'transactionCashOut',
  cash_out_reversal: 'transactionCashOutReversal',
  conversion_debit: 'transactionConversionDebit',
  conversion_fee: 'transactionConversionFee',
  conversion_credit: 'transactionConversionCredit',
  expiration: 'transactionExpiration',
  chargeback: 'transactionChargeback',
  sub_bank_load: 'transactionSubBankLoad',
  sub_bank_redemption: 'transactionSubBankRedemption',
  sub_bank_refund: 'transactionSubBankRefund',
  sub_bank_opening_balance: 'transactionSubBankOpeningBalance',
  withdrawal_fee: 'transactionWithdrawalFee',
  transfer_fee: 'transactionTransferFee',
  escheatment: 'transactionEscheatment',
  escheat_reclaim: 'transactionEscheatReclaim',
  escheat_remittance: 'transactionEscheatRemittance',
  sub_bank_conversion: 'transactionSubBankConversion',
  sub_bank_payout: 'transactionSubBankPayout',
  sub_bank_payout_reversal: 'transactionSubBankPayoutReversal',
  sub_bank_load_reversal: 'transactionSubBankLoadReversal',
  bonus_topup: 'transactionBonusTopup',
  bonus_topup_reversal: 'transactionBonusTopupReversal',
  station_float_draw: 'transactionStationFloatDraw',
  station_float_repay: 'transactionStationFloatRepay',
});

export function creditStatusTranslationKey(status) {
  return STATUS_TRANSLATION_KEYS[String(status || '').trim().toLowerCase()] || 'statusUnknown';
}

export function localizeCreditStatus(status, translate) {
  const key = creditStatusTranslationKey(status);
  return typeof translate === 'function' ? translate(key) : key;
}

export function creditOrderTypeTranslationKey(orderType) {
  return ORDER_TYPE_TRANSLATION_KEYS[String(orderType || '').trim().toLowerCase()] || 'statusUnknown';
}

export function localizeCreditOrderType(orderType, translate) {
  const key = creditOrderTypeTranslationKey(orderType);
  return typeof translate === 'function' ? translate(key) : key;
}

export function localizeCreditOrderTypes(orderTypes, translate) {
  return (Array.isArray(orderTypes) ? orderTypes : [])
    .map((orderType) => localizeCreditOrderType(orderType, translate))
    .join(', ');
}

export function creditTransactionTypeTranslationKey(transactionType) {
  return TRANSACTION_TYPE_TRANSLATION_KEYS[String(transactionType || '').trim().toLowerCase()] || 'transactionUnknown';
}

export function localizeCreditTransactionType(transactionType, translate) {
  const key = creditTransactionTypeTranslationKey(transactionType);
  return typeof translate === 'function' ? translate(key) : key;
}

// Display name for a Credit partner, settlement, or agreement row. Business
// (and helper/merchant) partners have no restaurant, so their business name
// comes first; restaurant partners keep the restaurant name. The fallback
// only fires when the backend sent neither name.
export function partnerDisplayName(entity, translate, fallbackKey = 'adminPartnerFallback') {
  if (entity?.businessName) return entity.businessName;
  if (entity?.restaurantName) return entity.restaurantName;
  const fallbackId = entity?.businessId || entity?.restaurantId || entity?.partnerId;
  return typeof translate === 'function'
    ? translate(fallbackKey, { id: fallbackId })
    : `Partner ${fallbackId ?? ''}`.trim();
}
