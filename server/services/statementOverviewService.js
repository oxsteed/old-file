'use strict';

const PDFDocument = require('pdfkit');
const { getStatementCenter } = require('./statementCenterService');
const { getCustomerSpendingSummary, periodBounds } = require('./customerSpendingSummaryService');
const AppError = require('../utils/appError');

const PRODUCT_LABELS = {
  oxsteedCredit: 'OxSteed Credit',
  restaurantCredit: 'Restaurant Credit',
  restaurantSettlement: 'Restaurant settlement',
  helperEarnings: 'Helper earnings',
  business: 'Business records',
};

function ownerKey(value) {
  const owner = String(value || 'personal');
  if (owner === 'personal') return owner;
  if (/^business:[1-9]\d*$/.test(owner)) return owner;
  throw new AppError('Invalid statement owner', 400, 'statement_invalid_owner');
}

function selectedScopes(products, owner) {
  const selected = [];
  for (const [product, entry] of Object.entries(products || {})) {
    for (const scope of entry?.scopes || []) {
      if (!scope || scope.statementStatus === 'location_reports') continue;
      const belongs = owner === 'personal'
        ? ['oxsteedCredit', 'restaurantCredit', 'helperEarnings'].includes(product)
        : String(scope.businessId || '') === owner.slice('business:'.length);
      if (belongs && scope.currency) selected.push({ product, scope });
    }
  }
  return selected;
}

function isExpectedForPeriod(scope, period) {
  return !scope.firstPeriod || scope.firstPeriod <= period;
}

function readyForPeriod(scope, period) {
  const row = (scope.months || []).find((item) => item.period === period);
  return Boolean(row && !row.preparing);
}

function overviewRows(selected, period) {
  return selected.filter(({ scope }) => isExpectedForPeriod(scope, period)).map(({ product, scope }) => {
    const month = (scope.months || []).find((item) => item.period === period);
    return {
      product,
      productLabel: PRODUCT_LABELS[product] || product,
      label: scope.label,
      currency: scope.currency,
      figures: month?.figures || {},
      corrected: Boolean(month?.corrected),
      ready: Boolean(month && !month.preparing),
    };
  });
}

async function getMonthlyOverview(userId, { period, owner = 'personal' } = {}) {
  const bounds = periodBounds(period);
  const key = ownerKey(owner);
  const center = await getStatementCenter(userId);
  const selected = selectedScopes(center.products, key);
  const rows = overviewRows(selected, bounds.period);
  const expectedCount = rows.length;
  const readyCount = rows.filter((row) => row.ready).length;
  return {
    period: bounds.period,
    owner: key,
    rows,
    pdfReady: expectedCount > 0 && expectedCount === readyCount,
    expectedCount,
    readyCount,
    spending: key === 'personal' ? await getCustomerSpendingSummary(userId, { period: bounds.period }) : null,
  };
}

function displayAmount(value, currency) {
  if (!Number.isSafeInteger(Number(value))) return 'Unavailable';
  return `${currency} ${(Number(value) / 100).toFixed(2)}`;
}

function renderPdf(overview) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `OxSteed monthly overview ${overview.period}` } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(20).text('OxSteed monthly overview');
    doc.moveDown(0.25).fontSize(11).fillColor('#555555').text(`Period ${overview.period} · ${overview.owner === 'personal' ? 'Personal' : overview.owner}`);
    doc.moveDown().fillColor('#111111').fontSize(14).text('Account records');
    for (const row of overview.rows) {
      doc.moveDown(0.35).fontSize(11).text(`${row.productLabel} · ${row.label} · ${row.currency}${row.corrected ? ' · corrected' : ''}`);
      const entries = Object.entries(row.figures).filter(([, value]) => Number.isSafeInteger(Number(value)));
      if (!entries.length) doc.fontSize(10).fillColor('#555555').text('Unavailable');
      for (const [key, value] of entries) doc.fontSize(10).fillColor('#111111').text(`${key}: ${displayAmount(value, row.currency)}`);
    }
    if (overview.spending) {
      doc.moveDown().fontSize(14).fillColor('#111111').text('Customer spending after refunds');
      for (const currency of overview.spending.currencies) {
        doc.moveDown(0.35).fontSize(11).text(`${currency.currency} · ${currency.transactionCount} purchases`);
        doc.fontSize(10).text(`Spent ${displayAmount(currency.grossCents, currency.currency)} · refunds received ${displayAmount(currency.refundsCents, currency.currency)} · net ${displayAmount(currency.netCents, currency.currency)}`);
      }
      if (!overview.spending.currencies.length) doc.fontSize(10).fillColor('#555555').text('No customer spending recorded.');
    }
    doc.moveDown().fontSize(9).fillColor('#666666').text('This overview combines the records that were ready when it was generated. Account statements remain the source of record.');
    doc.end();
  });
}

async function renderMonthlyOverviewPdf(userId, options) {
  const overview = await getMonthlyOverview(userId, options);
  if (!overview.pdfReady) {
    throw new AppError('The monthly overview is available after all expected records are ready', 409, 'statement_overview_not_ready');
  }
  return { overview, body: await renderPdf(overview) };
}

module.exports = {
  getMonthlyOverview,
  renderMonthlyOverviewPdf,
  ownerKey,
  selectedScopes,
  readyForPeriod,
};
