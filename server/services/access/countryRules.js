'use strict';

/**
 * Country access (D-1466..D-1469): pure rules shared by the registry and the
 * admin service. No database access here.
 *
 *  - A feature may carry an admin-set list of allowed countries (ISO-3166
 *    alpha-2). An empty list means everywhere, which is the default.
 *  - A person's country is the VERIFIED country, resolved server-side:
 *      1. the issuing country of the Didit-verified identity document
 *         (users.didit_document_country, only while Didit is verified);
 *      2. otherwise the confirmed profile / service-area country
 *         (users.country when users.country_confirmed is TRUE).
 *    Browser geolocation or an IP address is never an input, so a VPN
 *    cannot move anyone across a rule.
 *  - Unknown country + restricted feature = the feature is absent.
 *  - An ACTIVE, unexpired per-person exception for the feature (or for the
 *    parent feature) admits the person whatever their country.
 *  - A blocked person gets exactly the "off" decision (same 404 as a
 *    closed feature); nothing says "not available in your country".
 */

const ISO2 = /^[A-Z]{2}$/;

// Money features: an exception needs a second, distinct administrator.
const MONEY_FEATURES = Object.freeze(new Set([
  'creditWallet',
  'creditCashout',
  'restaurantCredit',
  'restaurantCreditCustomer',
  'lender',
  'invest',
  'investCommitments',
  'qrCredit',
  'businessInvoiceCreditPay',
  'restaurantGiftCards',
]));

// ISO-3166 alpha-3 -> alpha-2 for identity documents that report alpha-3
// (Didit returns issuing_state as alpha-3, e.g. "USA", "HTI", "FRA").
const ALPHA3 = Object.freeze({
  AFG: 'AF', ALA: 'AX', ALB: 'AL', DZA: 'DZ', ASM: 'AS', AND: 'AD', AGO: 'AO', AIA: 'AI', ATA: 'AQ', ATG: 'AG',
  ARG: 'AR', ARM: 'AM', ABW: 'AW', AUS: 'AU', AUT: 'AT', AZE: 'AZ', BHS: 'BS', BHR: 'BH', BGD: 'BD', BRB: 'BB',
  BLR: 'BY', BEL: 'BE', BLZ: 'BZ', BEN: 'BJ', BMU: 'BM', BTN: 'BT', BOL: 'BO', BES: 'BQ', BIH: 'BA', BWA: 'BW',
  BVT: 'BV', BRA: 'BR', IOT: 'IO', BRN: 'BN', BGR: 'BG', BFA: 'BF', BDI: 'BI', CPV: 'CV', KHM: 'KH', CMR: 'CM',
  CAN: 'CA', CYM: 'KY', CAF: 'CF', TCD: 'TD', CHL: 'CL', CHN: 'CN', CXR: 'CX', CCK: 'CC', COL: 'CO', COM: 'KM',
  COG: 'CG', COD: 'CD', COK: 'CK', CRI: 'CR', CIV: 'CI', HRV: 'HR', CUB: 'CU', CUW: 'CW', CYP: 'CY', CZE: 'CZ',
  DNK: 'DK', DJI: 'DJ', DMA: 'DM', DOM: 'DO', ECU: 'EC', EGY: 'EG', SLV: 'SV', GNQ: 'GQ', ERI: 'ER', EST: 'EE',
  SWZ: 'SZ', ETH: 'ET', FLK: 'FK', FRO: 'FO', FJI: 'FJ', FIN: 'FI', FRA: 'FR', GUF: 'GF', PYF: 'PF', ATF: 'TF',
  GAB: 'GA', GMB: 'GM', GEO: 'GE', DEU: 'DE', GHA: 'GH', GIB: 'GI', GRC: 'GR', GRL: 'GL', GRD: 'GD', GLP: 'GP',
  GUM: 'GU', GTM: 'GT', GGY: 'GG', GIN: 'GN', GNB: 'GW', GUY: 'GY', HTI: 'HT', HMD: 'HM', VAT: 'VA', HND: 'HN',
  HKG: 'HK', HUN: 'HU', ISL: 'IS', IND: 'IN', IDN: 'ID', IRN: 'IR', IRQ: 'IQ', IRL: 'IE', IMN: 'IM', ISR: 'IL',
  ITA: 'IT', JAM: 'JM', JPN: 'JP', JEY: 'JE', JOR: 'JO', KAZ: 'KZ', KEN: 'KE', KIR: 'KI', PRK: 'KP', KOR: 'KR',
  KWT: 'KW', KGZ: 'KG', LAO: 'LA', LVA: 'LV', LBN: 'LB', LSO: 'LS', LBR: 'LR', LBY: 'LY', LIE: 'LI', LTU: 'LT',
  LUX: 'LU', MAC: 'MO', MDG: 'MG', MWI: 'MW', MYS: 'MY', MDV: 'MV', MLI: 'ML', MLT: 'MT', MHL: 'MH', MTQ: 'MQ',
  MRT: 'MR', MUS: 'MU', MYT: 'YT', MEX: 'MX', FSM: 'FM', MDA: 'MD', MCO: 'MC', MNG: 'MN', MNE: 'ME', MSR: 'MS',
  MAR: 'MA', MOZ: 'MZ', MMR: 'MM', NAM: 'NA', NRU: 'NR', NPL: 'NP', NLD: 'NL', NCL: 'NC', NZL: 'NZ', NIC: 'NI',
  NER: 'NE', NGA: 'NG', NIU: 'NU', NFK: 'NF', MKD: 'MK', MNP: 'MP', NOR: 'NO', OMN: 'OM', PAK: 'PK', PLW: 'PW',
  PSE: 'PS', PAN: 'PA', PNG: 'PG', PRY: 'PY', PER: 'PE', PHL: 'PH', PCN: 'PN', POL: 'PL', PRT: 'PT', PRI: 'PR',
  QAT: 'QA', REU: 'RE', ROU: 'RO', RUS: 'RU', RWA: 'RW', BLM: 'BL', SHN: 'SH', KNA: 'KN', LCA: 'LC', MAF: 'MF',
  SPM: 'PM', VCT: 'VC', WSM: 'WS', SMR: 'SM', STP: 'ST', SAU: 'SA', SEN: 'SN', SRB: 'RS', SYC: 'SC', SLE: 'SL',
  SGP: 'SG', SXM: 'SX', SVK: 'SK', SVN: 'SI', SLB: 'SB', SOM: 'SO', ZAF: 'ZA', SGS: 'GS', SSD: 'SS', ESP: 'ES',
  LKA: 'LK', SDN: 'SD', SUR: 'SR', SJM: 'SJ', SWE: 'SE', CHE: 'CH', SYR: 'SY', TWN: 'TW', TJK: 'TJ', TZA: 'TZ',
  THA: 'TH', TLS: 'TL', TGO: 'TG', TKL: 'TK', TON: 'TO', TTO: 'TT', TUN: 'TN', TUR: 'TR', TKM: 'TM', TCA: 'TC',
  TUV: 'TV', UGA: 'UG', UKR: 'UA', ARE: 'AE', GBR: 'GB', USA: 'US', UMI: 'UM', URY: 'UY', UZB: 'UZ', VUT: 'VU',
  VEN: 'VE', VNM: 'VN', VGB: 'VG', VIR: 'VI', WLF: 'WF', ESH: 'EH', YEM: 'YE', ZMB: 'ZM', ZWE: 'ZW', XKX: 'XK',
  D: 'DE',
});

/** Normalize an ISO alpha-2 or alpha-3 code to alpha-2, or null. */
function normalizeCountry(value) {
  const raw = String(value == null ? '' : value).trim().toUpperCase();
  if (!raw) return null;
  if (ISO2.test(raw)) return raw === 'UK' ? 'GB' : raw;
  if (/^[A-Z]{1,3}$/.test(raw) && ALPHA3[raw]) return ALPHA3[raw];
  return null;
}

/** Validate and normalize an admin-supplied list; throws on a bad code. */
function normalizeCountryList(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) {
    const err = new Error('Countries must be a list of ISO country codes.');
    err.code = 'country_list_invalid';
    throw err;
  }
  const out = new Set();
  for (const item of list) {
    const code = normalizeCountry(item);
    if (!code) {
      const err = new Error(`Unknown country code: ${String(item).slice(0, 8)}`);
      err.code = 'country_code_invalid';
      throw err;
    }
    out.add(code);
  }
  if (out.size > 250) {
    const err = new Error('Too many countries.');
    err.code = 'country_list_invalid';
    throw err;
  }
  return [...out].sort();
}

function diditVerified(ctx) {
  return String(ctx?.diditStatus || '').toLowerCase() === 'verified';
}

/**
 * The verified country for a user context (registry userContext shape).
 * @returns {{ country: string|null, source: 'identity_document'|'service_area'|null }}
 */
function verifiedCountryOf(ctx) {
  if (!ctx) return { country: null, source: null };
  const doc = normalizeCountry(ctx.documentCountry);
  if (doc && diditVerified(ctx)) return { country: doc, source: 'identity_document' };
  const profile = normalizeCountry(ctx.profileCountry);
  if (profile && ctx.profileCountryConfirmed === true) return { country: profile, source: 'service_area' };
  return { country: null, source: null };
}

function exceptionActive(exception, now = Date.now()) {
  if (!exception) return false;
  if (!exception.expiresAt) return true;
  const t = new Date(exception.expiresAt).getTime();
  return Number.isFinite(t) && t > now;
}

/**
 * Does the country rule let this person use `keys` (the feature and its
 * parent chain)? `rules` is Map featureKey -> string[]; `ctx.countryExceptions`
 * is Map featureKey -> { expiresAt }.
 */
function countryAllows(rules, keys, ctx, now = Date.now()) {
  const restricted = keys.filter((k) => (rules.get(k) || []).length > 0);
  if (!restricted.length) return true;
  const { country } = verifiedCountryOf(ctx);
  for (const key of restricted) {
    const allowed = rules.get(key);
    if (country && allowed.includes(country)) continue;
    const exception = ctx?.countryExceptions?.get?.(key);
    if (exceptionActive(exception, now)) continue;
    return false;
  }
  return true;
}

function isMoneyFeature(key) {
  return MONEY_FEATURES.has(key);
}

module.exports = {
  MONEY_FEATURES,
  normalizeCountry,
  normalizeCountryList,
  verifiedCountryOf,
  exceptionActive,
  countryAllows,
  isMoneyFeature,
};
