'use strict';

// Never put a customer UUID or any financial amount in the notification URL.
const PRODUCT_ACTION_URLS = {
  oxsteed: '/statements?statementRecord=oxsteedCredit',
  restaurant: '/statements?statementRecord=restaurantCredit',
  restaurant_settlement: '/statements?statementRecord=restaurantSettlement',
  helper_earnings: '/statements?statementRecord=helperEarnings',
  business: '/statements?statementRecord=business',
};

function statementShortcut(payload) {
  if (!Object.hasOwn(PRODUCT_ACTION_URLS, payload.product)) return '/statements';
  const path = PRODUCT_ACTION_URLS[payload.product];
  const params = new URLSearchParams();
  // Legacy events without a complete scope open the product chooser.
  const helper = payload.product === 'helper_earnings';
  if ((helper || /^[1-9]\d*$/.test(payload.accountId)) && /^[A-Z]{3}$/.test(payload.currencyCode)
      && /^20\d\d-(0[1-9]|1[0-2])-01$/.test(payload.periodFrom)) {
    if (!helper) params.set('accountId', payload.accountId);
    params.set('currency', payload.currencyCode);
    params.set('period', payload.periodFrom.slice(0, 7));
  }
  return params.size ? `${path}&${params}` : path;
}

module.exports = { PRODUCT_ACTION_URLS, statementShortcut };
