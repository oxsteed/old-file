'use strict';

// Pure math for inventory depth: count variance and replenishment basis.
// Kept side-effect free so the numbers an operator approves are unit
// testable and identical in the suggestion list and the drafted request.

const { round3 } = require('./restaurantInventoryStockService');

function varianceForLine(expected, counted, tolerancePct) {
  const exp = Number(expected) || 0;
  const cnt = counted == null ? null : Number(counted);
  if (cnt == null || !Number.isFinite(cnt)) {
    return { varianceQuantity: null, variancePct: null, beyondTolerance: false };
  }
  const varianceQuantity = round3(cnt - exp);
  // A count against zero expected is all variance: any stock found (or a
  // zero count, which is none) is judged on quantity, not a fake percent.
  const variancePct = exp > 0
    ? Math.round((Math.abs(varianceQuantity) / exp) * 10000) / 100
    : (varianceQuantity === 0 ? 0 : 100);
  return {
    varianceQuantity,
    variancePct,
    beyondTolerance: variancePct > Number(tolerancePct ?? 5),
  };
}

// Explainable replenishment basis from ledger usage. Draft-only: this
// never orders; it states why a quantity is suggested so a human can
// approve, edit, or ignore it.
function replenishmentBasis({
  availableQuantity, onOrderQuantity = 0, usageQuantity = 0, wasteQuantity = 0,
  usageActiveDays = 0, windowDays = 28, leadTimeDays = 3, safetyDays = 2,
  reviewDays = 7, reorderPoint = 0, parLevel = 0,
}) {
  const available = Math.max(0, Number(availableQuantity) || 0);
  const onOrder = Math.max(0, Number(onOrderQuantity) || 0);
  const window = Math.max(1, Number(windowDays) || 28);
  const lead = Math.max(0, Number(leadTimeDays ?? 3) || 0);
  const safety = Math.max(0, Number(safetyDays ?? 2) || 0);
  const review = Math.max(0, Number(reviewDays ?? 7) || 0);
  const dailyUsage = round3((Number(usageQuantity) || 0) / window);
  const daysOfCover = dailyUsage > 0 ? Math.round((available / dailyUsage) * 10) / 10 : null;
  const suggestedReorderPoint = round3(dailyUsage * (lead + safety));
  const suggestedParLevel = round3(dailyUsage * (lead + safety + review));
  const effectiveReorderPoint = Math.max(Number(reorderPoint) || 0, suggestedReorderPoint);
  const targetLevel = Math.max(Number(parLevel) || 0, suggestedParLevel, effectiveReorderPoint);
  const needsOrder = dailyUsage > 0
    ? (available + onOrder <= effectiveReorderPoint || (daysOfCover != null && daysOfCover <= lead + safety))
    : ((Number(reorderPoint) || 0) > 0 && available + onOrder <= (Number(reorderPoint) || 0));
  const suggestedQuantity = needsOrder
    ? round3(Math.max(0, targetLevel - available - onOrder))
    : 0;
  const confidence = dailyUsage <= 0 ? 'none'
    : usageActiveDays >= 14 ? 'high'
      : usageActiveDays >= 4 ? 'medium' : 'low';
  return {
    windowDays: window,
    usageQuantity: round3(Number(usageQuantity) || 0),
    wasteQuantity: round3(Number(wasteQuantity) || 0),
    usageActiveDays: Number(usageActiveDays) || 0,
    dailyUsage,
    leadTimeDays: lead,
    safetyDays: safety,
    reviewDays: review,
    availableQuantity: round3(available),
    onOrderQuantity: round3(onOrder),
    daysOfCover,
    suggestedReorderPoint,
    suggestedParLevel,
    effectiveReorderPoint: round3(effectiveReorderPoint),
    targetLevel: round3(targetLevel),
    needsOrder,
    suggestedQuantity,
    confidence,
  };
}

module.exports = { varianceForLine, replenishmentBasis };
