// Presentation only. Access is determined by the server, never roles or names.
export const STATEMENT_RECORDS = {
  oxsteedCredit: { product: 'oxsteed', root: '/oxsteed-credit', personal: true },
  restaurantCredit: { product: 'restaurant', root: '/restaurant-credit', personal: true },
  helperEarnings: { product: 'helper_earnings', root: '/helper-earnings' },
  restaurantSettlement: { product: 'restaurant_settlement', root: '/restaurant-settlement' },
  business: { product: 'business', root: '/business' },
};

export function buildStatementAccounts(products = {}) {
  const accounts = new Map();
  for (const [recordKey, config] of Object.entries(STATEMENT_RECORDS)) {
    const entry = products?.[recordKey];
    if (!entry?.hasAccount || entry.loadError || !Array.isArray(entry.scopes)) continue;
    for (const scope of entry.scopes) {
      if (!scope?.scopeKey) continue;
      let key;
      if (recordKey === 'oxsteedCredit') key = 'personal:oxsteed';
      else if (recordKey === 'restaurantCredit' && scope.restaurantId) key = `personal:restaurant:${scope.restaurantId}`;
      else if (recordKey === 'helperEarnings') key = 'work:helper';
      else if (recordKey === 'business' && scope.businessId) key = `work:business:${scope.businessId}`;
      else if (recordKey === 'restaurantSettlement' && scope.restaurantId) {
        key = scope.businessId ? `work:business:${scope.businessId}` : `work:restaurant:${scope.restaurantId}`;
      } else continue;
      if (!accounts.has(key)) accounts.set(key, {
        key, group: config.personal ? 'personal' : 'work',
        labelKey: recordKey === 'oxsteedCredit' ? 'oxsteedAccount' : recordKey === 'helperEarnings' ? 'helperAccount' : null,
        label: scope.label, records: [],
      });
      const account = accounts.get(key);
      // A business can own several restaurant locations; use its name and ID.
      if (recordKey === 'business') account.label = scope.label;
      let record = account.records.find(item => item.key === recordKey);
      if (!record) {
        // D-746: the product-level dataset freshness rides the record so the
        // center account card can show it; scopes share the product's data.
        record = { key: recordKey, ...config, scopes: [], freshness: entry.freshness || null };
        account.records.push(record);
      }
      if (!record.scopes.some(item => item.scopeKey === scope.scopeKey)) record.scopes.push(scope);
    }
  }
  return [...accounts.values()];
}

export function statementScopeAccountId(record, scope, userId) {
  if (record.personal) return scope.accountId;
  if (record.product === 'business') return scope.businessId;
  if (record.product === 'restaurant_settlement') return scope.restaurantId;
  if (record.product === 'helper_earnings') return userId;
  return undefined;
}

export function statementAccountPath(record, scope, userId, archive = false) {
  const params = new URLSearchParams();
  if (archive || !record.personal) {
    const accountId = statementScopeAccountId(record, scope, userId);
    if (accountId) params.set('accountId', accountId);
    if (scope.currency) params.set('currency', scope.currency);
  } else {
    if (scope.currency) params.set('currencyCode', scope.currency);
    if (scope.restaurantId) params.set('restaurantId', scope.restaurantId);
  }
  return `${record.root}/statements${archive && record.personal ? '/archive' : ''}${params.size ? `?${params}` : ''}`;
}

// Helper earnings belong to the person, even though the product uses the
// settlement archive. A company and its restaurant scopes share one owner.
export function statementOwner(account) {
  return account.group === 'personal' || account.key === 'work:helper' ? 'personal' : account.key;
}

export function statementChoices(accounts, params, userId) {
  const matches = (key, value) => !params.has(key) || params.get(key) === String(value ?? '');
  const choices = [];
  for (const account of accounts) {
    if (!matches('statementAccount', account.key) || !matches('owner', statementOwner(account))) continue;
    for (const record of account.records) {
      if (!matches('statementRecord', record.key)) continue;
      for (const scope of record.scopes) {
        if (matches('statementScope', scope.scopeKey) && matches('currency', scope.currency)
          && matches('restaurantId', scope.restaurantId) && matches('businessId', scope.businessId)
          && matches('accountId', statementScopeAccountId(record, scope, userId))) {
          choices.push({ account, record, scope });
        }
      }
    }
  }
  return choices;
}

export function monthRange(period) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(period)) return null;
  const [year, month] = period.split('-').map(Number);
  return { from: `${period}-01`, to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) };
}

export function statementMonths(scopes, now = new Date()) {
  const cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const latest = cursor.toISOString().slice(0, 7);
  const first = scopes.flatMap(scope => [
    scope.firstPeriod, scope.latestPeriod, ...(scope.months || []).map(row => row.period),
  ]).filter(monthRange).sort()[0] || latest;
  const periods = [];
  while (cursor.toISOString().slice(0, 7) >= first) {
    periods.push(cursor.toISOString().slice(0, 7));
    cursor.setUTCMonth(cursor.getUTCMonth() - 1);
  }
  return periods;
}

export function statementVersions(original) {
  if (!original) return [];
  const versions = [...(original.versions || [])].sort((a, b) => b.revision - a.revision);
  // Never present a superseded file as current if the chain is incomplete.
  if (original.superseded && (!versions.length || versions[0].superseded
    || (original.supersession?.latestVersionId && versions[0].id !== original.supersession.latestVersionId))) {
    throw new Error('Incomplete statement history');
  }
  return [...versions, original];
}
