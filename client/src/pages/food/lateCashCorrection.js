// Only an authoritative already-created order and an explicit cash tender
// confirmation can be posted or corrected. Legacy pre-review intents stay
// held, because pricing them later would fabricate a cash collection.
export function cashCorrectionIdentity(entry) {
  const payment=entry?.paymentPayload;
  const clientOrderId=entry?.clientOrderId;
  const amount=Number(entry?.orderTotalCents);
  const currencyCode=entry?.currencyCode;
  if (entry?.confirmedTender!==true || !entry?.orderId || !payment?.shiftId ||
      payment?.paymentType!=='cash' || !Number.isSafeInteger(amount) || amount<=0 ||
      Number(payment.amountCents)!==amount || typeof currencyCode!=='string' || !/^[A-Z]{3}$/.test(currencyCode) ||
      typeof clientOrderId!=='string' || !/^[A-Za-z0-9_-]{1,100}$/.test(clientOrderId) ||
      payment.idempotencyKey!==`pos-payment:${clientOrderId}` ||
      typeof entry.originalActorId!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(entry.originalActorId)) return null;
  return { orderId:String(entry.orderId), shiftId:String(payment.shiftId),clientOrderId,
    originalActorId:entry.originalActorId, paymentKey:payment.idempotencyKey,
    confirmedTender:true,amountCents:amount,currencyCode };
}
export function matchesCashCorrection(correction,identity) {
  return correction && identity && String(correction.orderId)===identity.orderId &&
    String(correction.shiftId)===identity.shiftId &&
    String(correction.originalActorId).toLowerCase()===identity.originalActorId.toLowerCase() &&
    Number(correction.amountCents)===identity.amountCents && correction.currencyCode===identity.currencyCode;
}
