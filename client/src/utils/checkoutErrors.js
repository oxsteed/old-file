// Checkout failures can come from flat cart APIs or nested main-app payment APIs.
export function checkoutCurrencyError(error, t) {
  const data = error?.response?.data;
  return data?.code === 'checkout_currency_unsupported' || data?.error?.code === 'checkout_currency_unsupported'
    ? t('checkout.currencyUnsupported')
    : null;
}

export function checkoutErrorMessage(error, t, fallback) {
  const data = error?.response?.data;
  return checkoutCurrencyError(error, t) ||
    [data?.message, data?.error?.message, data?.error, error?.message, fallback]
      .find(value => typeof value === 'string' && value.trim()) || '';
}
