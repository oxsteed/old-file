const { userContactRead: contactRead, authUserProjection } = require('../security/userContactRead');
const pool = require('../db');
const { businessHelperPartySql, businessMessageScopeSql } = require('../services/businessMemberScope');
const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const personalStrictCohort = require('../security/personalDirectStrictCohort');
const AppError = require('../utils/appError');
const promoRedemption = require('../services/promoRedemptionService');
const {
  isInvoicePayer,
  businessInvoiceStripeConnectEnabled,
  invoiceBalanceCents: sharedInvoiceBalanceCents,
} = require('../utils/businessInvoiceHelpers');
const {
  createOrReuseInvoicePaymentIntent,
  confirmLinkedInvoiceCardPayment,
} = require('../services/businessInvoiceStripeConnectService');
const { uploadFile, getPublicUrl, deleteFile } = require('../utils/storage');
const countriesUtil = require('../utils/countries');
const modeRoleUtil = require('../utils/modeRole');
const {
  normalizeSignupIntent,
  SIGNUP_INTENTS,
  LEGACY_MODE_TO_INTENT,
} = require('../services/access/policyRegistry');
const logger = require('../utils/logger');
const { publicToolGateSql } = require('../utils/toolRentalVisibility');
const { hashPushToken, encryptPushToken } = require('../security/usableSecrets');
const strictPush = require('../security/mobilePushTokenEncryption');
const { userContactColumns } = require('../security/contactFields');
const mobileProfileContacts = require('../security/mobileProfileContactCohort');
const { finishUserContactSuccessorWrite } = require('../security/userContactSuccessor');
const { afterStreetWrite } = require('../security/userProfileStreetEncryption');
const accessService = require('../services/access/accessService');
const accessFlags = require('../services/access/flags');
const { isHelperActor } = require('../middleware/requireAccess');
const { GALLERY_MAX_PHOTOS } = require('../utils/helperLegsCore');

const stripe = require('../practice/stripeClient.js').getStripeClient();

const VALID_PROVIDERS = new Set(['apns', 'fcm']);
const VALID_PLATFORMS = new Set(['ios', 'android', 'web']);

// WP-104: signup intent → legacy mode for mobile profile writes. The intent
// vocabulary is the policy registry's (find_help, offer_services,
// run_business, run_restaurant); every target is a self-selectable mode, so
// an intent can never smuggle in a granted role. Mirrors LEGACY_MODE_TO_INTENT
// in server/services/access/policyRegistry.js.
const INTENT_TO_MODE = Object.freeze({
  find_help: 'customer',
  offer_services: 'helper',
  run_business: 'business_owner',
  run_restaurant: 'restaurant_owner',
});

function normalizeString(value, maxLength) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

function requireBookingPaymentIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    throw new AppError(
      'Booking payment is temporarily unavailable',
      503,
      'booking_payment_intent_unavailable'
    );
  }
  return { id, clientSecret };
}

async function safeQuery(sql, params = [], fallback = []) {
  try {
    const { rows } = await pool.query(sql, params);
    return rows;
  } catch (err) {
    return fallback;
  }
}

// The legacy summary treats missing optional tables as empty. A strict
// body query must instead fail explicitly on unavailable ciphertext,
// schema or scope, never return a misleading empty preview collection.
async function readMobileMessagePreviews(sql, params, scopedPersonal = false) {
  if (scopedPersonal) {
    if (primaryMessageEncryption.READ_PRIMARY_MESSAGES) throw personalStrictCohort.unavailable();
    try { return (await pool.query(sql, params)).rows; }
    catch { throw personalStrictCohort.unavailable(); }
  }
  if (!primaryMessageEncryption.READ_PRIMARY_MESSAGES) return safeQuery(sql, params);
  const { rows } = await pool.query(sql, params);
  return rows.map(row => {
    const latest = row._body_latest_row;
    if (latest === undefined) throw primaryMessageEncryption.failure();
    const lastMessage = latest === null ? null : primaryMessageEncryption.readBody(latest,row.id,'latest');
    return { ...primaryMessageEncryption.stripInternal(row), last_message: lastMessage };
  });
}

function firstNumber(rows, key, fallback = 0) {
  const value = rows?.[0]?.[key];
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseLimit(value, fallback = 12, max = 50) {
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(max, parsed);
}

const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English', flag: '🇺🇸', direction: 'ltr' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', flag: '🇪🇸', direction: 'ltr' },
  { code: 'fr', name: 'French', nativeName: 'Français', flag: '🇫🇷', direction: 'ltr' },
  { code: 'ht', name: 'Haitian Creole', nativeName: 'Kreyòl Ayisyen', flag: '🇭🇹', direction: 'ltr' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', flag: '🇸🇦', direction: 'rtl' },
];

const SUPPORTED_COUNTRIES = [
  { code: 'US', name: 'United States', flag: '🇺🇸', currencyCode: 'USD', distanceUnit: 'miles', languages: ['en', 'es'] },
  { code: 'CA', name: 'Canada', flag: '🇨🇦', currencyCode: 'CAD', distanceUnit: 'kilometers', languages: ['en', 'fr'] },
  { code: 'MX', name: 'Mexico', flag: '🇲🇽', currencyCode: 'MXN', distanceUnit: 'kilometers', languages: ['es'] },
  { code: 'DO', name: 'Dominican Republic', flag: '🇩🇴', currencyCode: 'DOP', distanceUnit: 'kilometers', languages: ['es'] },
  { code: 'HT', name: 'Haiti', flag: '🇭🇹', currencyCode: 'HTG', distanceUnit: 'kilometers', languages: ['ht', 'fr'] },
  { code: 'FR', name: 'France', flag: '🇫🇷', currencyCode: 'EUR', distanceUnit: 'kilometers', languages: ['fr'] },
  { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', currencyCode: 'GBP', distanceUnit: 'miles', languages: ['en'] },
  { code: 'AE', name: 'United Arab Emirates', flag: '🇦🇪', currencyCode: 'AED', distanceUnit: 'kilometers', languages: ['ar', 'en'] },
  { code: 'SA', name: 'Saudi Arabia', flag: '🇸🇦', currencyCode: 'SAR', distanceUnit: 'kilometers', languages: ['ar'] },
  { code: 'EG', name: 'Egypt', flag: '🇪🇬', currencyCode: 'EGP', distanceUnit: 'kilometers', languages: ['ar'] },
  { code: 'MA', name: 'Morocco', flag: '🇲🇦', currencyCode: 'MAD', distanceUnit: 'kilometers', languages: ['ar', 'fr'] },
  { code: 'NG', name: 'Nigeria', flag: '🇳🇬', currencyCode: 'NGN', distanceUnit: 'kilometers', languages: ['en'] },
];

function countryCodeFromAddressCountry(rawCountry) {
  if (!rawCountry) return null;
  const normalized = String(rawCountry).trim();
  if (normalized.length === 2) return normalized.toUpperCase();

  const lower = normalized.toLowerCase();
  if (lower === 'usa') return 'US';
  if (['u.s.', 'united states', 'united states of america'].includes(lower)) return 'US';
  if (['uk', 'u.k.', 'united kingdom', 'great britain', 'england'].includes(lower)) return 'GB';
  if (['uae', 'united arab emirates'].includes(lower)) return 'AE';
  if (['haiti', 'haïti'].includes(lower)) return 'HT';
  return null;
}

function countryMeta(rawCountry, fallbackCurrency = 'USD') {
  const code = countryCodeFromAddressCountry(rawCountry) || String(rawCountry || 'US').trim().slice(0, 2).toUpperCase() || 'US';
  const known = SUPPORTED_COUNTRIES.find((country) => country.code === code);
  return known || {
    code,
    name: String(rawCountry || code).trim(),
    flag: '🏳️',
    currencyCode: fallbackCurrency || 'USD',
    distanceUnit: ['US', 'GB'].includes(code) ? 'miles' : 'kilometers',
    languages: [],
  };
}

function normalizeCountryFilter(value) {
  const raw = normalizeString(value, 80);
  if (!raw) return null;
  return countryCodeFromAddressCountry(raw) || raw.toUpperCase();
}

function buildPublicFilters(query = {}) {
  return {
    limit: parseLimit(query.limit, 12, 50),
    city: normalizeString(query.city, 100),
    country: normalizeCountryFilter(query.country),
    q: normalizeString(query.q || query.search, 120),
    category: normalizeString(query.category, 120),
    language: normalizeString(query.language || query.lang, 8),
  };
}

function normalizeSupportedLanguage(raw, fallback = null) {
  const parsed = String(raw || '')
    .split(',')[0]
    .trim()
    .split(/[-_]/)[0]
    .toLowerCase();
  return SUPPORTED_LANGUAGES.some((language) => language.code === parsed) ? parsed : fallback;
}

function ownProperty(object, key) {
  return Object.prototype.hasOwnProperty.call(object || {}, key);
}

function bodyString(body, camelKey, snakeKey, maxLength) {
  if (ownProperty(body, camelKey)) return normalizeString(body[camelKey], maxLength);
  if (ownProperty(body, snakeKey)) return normalizeString(body[snakeKey], maxLength);
  return undefined;
}

function diditIdentityRequired(user) {
  const status = user.didit_status || 'pending';
  return Boolean(user.didit_enforcement_required) && status !== 'verified';
}

function formatMobileProfile(user, { progressiveAccess = false } = {}) {
  const countryCode = countriesUtil.normalizeCountry(user.country || user.address_country, 'US');
  return {
    id: user.id,
    firstName: user.first_name,
    lastName: user.last_name,
    fullName: [user.first_name, user.last_name].filter(Boolean).join(' ').trim(),
    email: user.email,
    phone: user.phone || null,
    role: user.role,
    mode: {
      // WP-104: mobile clients send/accept an intent, not a mode. The
      // intent names what the account is for (find_help, offer_services,
      // run_business, run_restaurant); a mode never grants access by
      // itself. Legacy modes collapse through normalizeSignupIntent, so a
      // mode with no intent (logistics, consultant, tool_owner, investor,
      // franchise_applicant, granted modes) reads as find_help here.
      intent: normalizeSignupIntent(user.default_mode),
      role: user.role,
      selfSelectableModes: progressiveAccess ? ['customer'] : modeRoleUtil.SELF_SELECTABLE_MODES,
      grantedModes: progressiveAccess ? [] : modeRoleUtil.GRANTED_MODES,
      ...(progressiveAccess ? { accessControlled: true } : {}),
    },
    preferences: {
      language: user.preferred_language || 'en',
      country: countryCode,
      countryName: countriesUtil.getCountryName(countryCode),
      currencyCode: countriesUtil.getDefaultCurrency(countryCode),
    },
    address: {
      line1: user.address_line1 || null,
      city: user.city || null,
      state: user.state || null,
      zip: user.zip_code || null,
      country: countryCode,
    },
    verification: {
      emailVerified: Boolean(user.email_verified),
      accountVerified: Boolean(user.is_verified),
      idVerified: Boolean(user.id_verified),
      backgroundCheckPassed: Boolean(user.background_check_passed),
      diditStatus: user.didit_status || 'pending',
      diditVerifiedAt: user.didit_verified_at || null,
      diditEnforcementRequired: Boolean(user.didit_enforcement_required),
      identityVerificationRequired: diditIdentityRequired(user),
    },
    membership: {
      tier: user.membership_tier || null,
      onboardingStatus: user.onboarding_status || null,
      onboardingCompleted: Boolean(user.onboarding_completed),
      onboardingStep: user.onboarding_step || null,
    },
  };
}

function addCountryCondition(where, params, column, country) {
  if (!country) return;
  params.push(country);
  where.push(`UPPER(${column}) = $${params.length}`);
}

async function getPublicMarkets() {
  const rows = await safeQuery(
    `SELECT NULLIF(trim(fr.address_country), '') AS address_country,
            NULLIF(trim(fr.address_city), '') AS address_city,
            COALESCE(NULLIF(trim(fr.currency_code), ''), 'USD') AS currency_code,
            COUNT(*)::int AS restaurant_count
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       JOIN users owner ON owner.id = b.user_id
      WHERE fr.status = 'active'
        AND fr.discovery_status = 'visible'
        AND COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE
        AND b.is_active = TRUE
        AND b.is_listed = TRUE
        AND COALESCE(b.is_hidden_by_admin, FALSE) = FALSE
        AND COALESCE(b.setup_status, 'active') = 'active'
        AND COALESCE(b.business_kind, 'restaurant') = 'restaurant'
        AND b.deleted_at IS NULL
        AND owner.deleted_at IS NULL
        AND owner.is_active = TRUE
        AND owner.email_verified = TRUE
        AND owner.onboarding_completed = TRUE
        AND COALESCE(fr.accepts_online_orders, TRUE) = TRUE
        AND NULLIF(trim(fr.address_city), '') IS NOT NULL
        AND NULLIF(trim(fr.address_country), '') IS NOT NULL
      GROUP BY fr.address_country, fr.address_city, fr.currency_code
      ORDER BY restaurant_count DESC, address_city ASC`,
  );

  return rows.map((row) => {
    const meta = countryMeta(row.address_country, row.currency_code);
    return {
      city: row.address_city,
      country: meta.name,
      countryCode: meta.code,
      currencyCode: row.currency_code || meta.currencyCode,
      distanceUnit: meta.distanceUnit,
      flag: meta.flag,
      restaurantCount: Number(row.restaurant_count || 0),
    };
  });
}

async function getPublicRestaurants(filters) {
  const params = [];
  const where = [
    `fr.status = 'active'`,
    `fr.discovery_status = 'visible'`,
    `COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE`,
    `b.is_active = TRUE`,
    `b.is_listed = TRUE`,
    `COALESCE(b.is_hidden_by_admin, FALSE) = FALSE`,
    `COALESCE(b.setup_status, 'active') = 'active'`,
    `COALESCE(b.business_kind, 'restaurant') = 'restaurant'`,
    `b.deleted_at IS NULL`,
    `owner.deleted_at IS NULL`,
    `owner.is_active = TRUE`,
    `owner.email_verified = TRUE`,
    `owner.onboarding_completed = TRUE`,
  ];
  if (filters.city) {
    params.push(`%${filters.city}%`);
    where.push(`fr.address_city ILIKE $${params.length}`);
  }
  addCountryCondition(where, params, 'fr.address_country', filters.country);
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(`(fr.display_name ILIKE $${params.length} OR fr.description ILIKE $${params.length} OR EXISTS (
      SELECT 1 FROM unnest(fr.cuisine_tags) tag WHERE tag ILIKE $${params.length}
    ))`);
  }
  params.push(filters.limit);

  return safeQuery(
    `SELECT fr.id, fr.business_id, fr.display_name, fr.slug, fr.description,
            fr.cuisine_tags, fr.cover_photo_url, fr.logo_url,
            fr.address_city, fr.address_state, fr.address_country,
            fr.currency_code, fr.fulfillment_modes,
            fr.accepts_online_orders, fr.accepts_in_store_orders,
            fr.prep_time_min, fr.brand_accent_hex, fr.operating_hours,
            fr.timezone, fr.is_verified
       FROM food_restaurants fr
       JOIN businesses b ON b.id = fr.business_id
       JOIN users owner ON owner.id = b.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY fr.is_verified DESC NULLS LAST, fr.display_name ASC
      LIMIT $${params.length}`,
    params
  );
}

async function getPublicMenuHighlights(filters) {
  const params = [];
  const where = [
    `fr.status = 'active'`,
    `fr.discovery_status = 'visible'`,
    `COALESCE(fr.is_hidden_by_admin, FALSE) = FALSE`,
    `b.is_active = TRUE`,
    `b.is_listed = TRUE`,
    `COALESCE(b.is_hidden_by_admin, FALSE) = FALSE`,
    `COALESCE(b.setup_status, 'active') = 'active'`,
    `COALESCE(b.business_kind, 'restaurant') = 'restaurant'`,
    `b.deleted_at IS NULL`,
    `owner.deleted_at IS NULL`,
    `owner.is_active = TRUE`,
    `owner.email_verified = TRUE`,
    `owner.onboarding_completed = TRUE`,
    `fmi.is_available = TRUE`,
    `fmi.publication_status = 'published'`,
    `fmi.archived_at IS NULL`,
  ];
  if (filters.city) {
    params.push(`%${filters.city}%`);
    where.push(`fr.address_city ILIKE $${params.length}`);
  }
  addCountryCondition(where, params, 'fr.address_country', filters.country);
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(`(fmi.name ILIKE $${params.length} OR fmi.description ILIKE $${params.length} OR fr.display_name ILIKE $${params.length})`);
  }
  params.push(Math.min(filters.limit, 20));

  return safeQuery(
    `SELECT fmi.id, fmi.restaurant_id, fmi.name, fmi.description,
            fmi.price_cents, fmi.currency_code, fmi.image_url, fmi.tags,
            fr.display_name AS restaurant_name,
            fr.address_city AS restaurant_city,
            fr.address_country AS restaurant_country
       FROM food_menu_items fmi
       JOIN food_restaurants fr ON fr.id = fmi.restaurant_id
       JOIN businesses b ON b.id = fr.business_id
       JOIN users owner ON owner.id = b.user_id
      WHERE ${where.join(' AND ')}
      ORDER BY COALESCE(fmi.sort_order, 9999), fmi.name ASC
      LIMIT $${params.length}`,
    params
  );
}

async function getPublicJobs(filters) {
  const params = [];
  const where = [
    `u.deleted_at IS NULL`,
    `u.is_active = TRUE`,
    `u.email_verified = TRUE`,
    `u.onboarding_completed = TRUE`,
    `j.deleted_at IS NULL`,
    `j.status IN ('published', 'matched')`,
    `(j.expires_at IS NULL OR j.expires_at > NOW())`,
  ];
  if (filters.city) {
    params.push(`%${filters.city}%`);
    where.push(`j.location_city ILIKE $${params.length}`);
  }
  if (filters.country) {
    params.push(`%${filters.country}%`);
    where.push(`j.location_country ILIKE $${params.length}`);
  }
  if (filters.category) {
    params.push(filters.category);
    where.push(`j.category_name = $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(`(j.title ILIKE $${params.length} OR j.description ILIKE $${params.length} OR j.category_name ILIKE $${params.length})`);
  }
  params.push(filters.limit);

  return safeQuery(
    `SELECT j.id, j.title, j.description, j.category_name, j.status,
            j.budget_type, j.budget_min, j.budget_max, j.is_urgent,
            j.location_city, j.location_state, j.location_country,
            j.created_at, j.expires_at, j.bid_count,
            u.first_name || ' ' || u.last_name AS client_name
       FROM jobs j
       JOIN users u ON j.client_id = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY j.is_urgent DESC NULLS LAST, j.created_at DESC
      LIMIT $${params.length}`,
    params
  );
}

async function getPublicHelpers(filters) {
  const params = [];
  const where = [
    `u.deleted_at IS NULL`,
    `u.is_active = TRUE`,
    `u.email_verified = TRUE`,
    `u.onboarding_completed = TRUE`,
    `u.role IN ('helper', 'helper_pro', 'broker')`,
    `hp.is_listed IS TRUE`,
    `COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE`,
  ];
  if (filters.city) {
    params.push(`%${filters.city}%`);
    where.push(`hp.service_city ILIKE $${params.length}`);
  }
  if (filters.country) {
    params.push(`%${filters.country}%`);
    where.push(`hp.service_country ILIKE $${params.length}`);
  }
  if (filters.q) {
    params.push(`%${filters.q}%`);
    where.push(`(u.first_name ILIKE $${params.length} OR u.last_name ILIKE $${params.length} OR hp.profile_headline ILIKE $${params.length} OR hp.bio_short ILIKE $${params.length})`);
  }
  params.push(filters.limit);

  return safeQuery(
    `SELECT u.id,
            u.first_name || ' ' || u.last_name AS display_name,
            hp.profile_headline, hp.bio_short,
            hp.service_city, hp.service_state, hp.service_country,
            hp.avg_rating, hp.total_reviews,
            hp.is_background_checked, hp.is_identity_verified,
            hp.profile_photo_url, hp.hourly_rate_min, hp.response_time_hours
       FROM users u
       JOIN helper_profiles hp ON hp.user_id = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY hp.search_rank_boost DESC NULLS LAST, hp.avg_rating DESC NULLS LAST, u.created_at DESC
      LIMIT $${params.length}`,
    params
  );
}

function publicPayload({ filters, markets, restaurants, menuHighlights, jobs, helpers }) {
  const protectedActions = [
    'place_order',
    'save_favorite',
    'post_job',
    'send_message',
    'view_order_history',
    'manage_profile',
  ];

  return {
    success: true,
    data: {
      filters,
      languages: SUPPORTED_LANGUAGES,
      countries: SUPPORTED_COUNTRIES,
      protectedActions,
      markets,
      restaurants,
      menuHighlights,
      jobs,
      helpers,
    },
  };
}

function requireStripe() {
  if (!stripe || !process.env.STRIPE_PUBLISHABLE_KEY) {
    throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');
  }
}

function invoiceBalanceCents(invoice) {
  return sharedInvoiceBalanceCents(invoice);
}

async function getPayableInvoice(invoiceId, user) {
  const { rows } = await pool.query(
    `SELECT bi.*, b.business_name
       FROM business_invoices bi
       LEFT JOIN businesses b ON b.id = bi.business_id
      WHERE bi.id = $1`,
    [invoiceId]
  );
  const invoice = rows[0] || null;
  if (!invoice || !isInvoicePayer(invoice, user)) return null;
  return invoice;
}

function assertInvoiceOnlinePaymentAvailable() {
  if (!businessInvoiceStripeConnectEnabled()) {
    throw new AppError(
      'Online invoice payment is not available yet. Pay the issuer using their agreed method.',
      503,
      'invoice_online_payment_unavailable'
    );
  }
}

exports.getPaymentConfig = async (req, res, next) => {
  try {
    requireStripe();
    res.json({
      success: true,
      data: {
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.createInvoicePaymentIntent = async (req, res, next) => {
  try {
    requireStripe();
    assertInvoiceOnlinePaymentAvailable();
    const invoice = await getPayableInvoice(req.params.invoiceId, req.user);
    if (!invoice) {
      throw new AppError('Invoice not found', 404, 'invoice_not_found');
    }

    const balanceCents = invoiceBalanceCents(invoice);
    if (balanceCents <= 0 || invoice.status === 'paid') {
      throw new AppError('Invoice is already paid', 409, 'invoice_already_paid');
    }

    const { paymentIntent, balanceCents: intentCents, connect } = await createOrReuseInvoicePaymentIntent({
      invoice,
      payerUser: req.user,
    });

    res.json({
      success: true,
      data: {
        invoiceId: invoice.id,
        clientSecret: paymentIntent.client_secret,
        paymentIntentId: paymentIntent.id,
        amountCents: intentCents,
        publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
        connectAccountId: connect.accountId,
        connectSource: connect.source,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.confirmInvoicePayment = async (req, res, next) => {
  try {
    requireStripe();
    assertInvoiceOnlinePaymentAvailable();
    const invoice = await getPayableInvoice(req.params.invoiceId, req.user);
    if (!invoice) {
      throw new AppError('Invoice not found', 404, 'invoice_not_found');
    }

    const paymentIntentId = normalizeString(req.body.paymentIntentId, 255);
    if (!paymentIntentId) {
      throw new AppError('Payment intent is required', 400, 'validation_failed', {
        paymentIntentId: 'Required',
      });
    }

    const result = await confirmLinkedInvoiceCardPayment({
      invoiceId: invoice.id, payerUser: req.user, paymentIntentId,
    });
    if (!result.ok) {
      return res.status(409).json({ success: false, error: `Payment status: ${result.status}`, status: result.status });
    }
    const updated = result.invoice;

    res.json({
      success: true,
      data: {
        invoice: updated,
        paymentIntentId,
        status: updated?.status,
      },
    });
  } catch (err) {
    next(err);
  }
};

async function getPayableBooking(bookingId, user) {
  const { rows } = await pool.query(
    `SELECT br.*${contactRead.encrypted ? '' : ', h.email AS helper_email'}
       FROM booking_requests br
       JOIN users h ON h.id = br.helper_id
      WHERE br.id = $1
        AND br.customer_id = $2`,
    [bookingId, user.id]
  );
  return rows[0] || null;
}

exports.createBookingPaymentIntent = async (req, res, next) => {
  try {
    requireStripe();
    const booking = await getPayableBooking(req.params.bookingId, req.user);
    if (!booking) {
      throw new AppError('Booking request not found', 404, 'booking_not_found');
    }
    if (!['pending', 'accepted'].includes(booking.status)) {
      throw new AppError('Booking is not payable in its current state', 409, 'booking_not_payable');
    }
    if (booking.payment_status === 'paid') {
      throw new AppError('Booking is already paid', 409, 'booking_already_paid');
    }

    const amountCents = Math.round(Number(req.body.amountCents || req.body.amount_cents || 0));
    const paymentRequirement = normalizeString(req.body.paymentRequirement || req.body.payment_requirement, 20) || 'deposit';
    if (!['deposit', 'full'].includes(paymentRequirement)) {
      throw new AppError('Payment requirement must be deposit or full', 400, 'validation_failed', {
        paymentRequirement: 'Must be deposit or full',
      });
    }
    if (!Number.isFinite(amountCents) || amountCents < 50 || amountCents > 5000000) {
      throw new AppError('Payment amount must be between $0.50 and $50,000', 400, 'validation_failed', {
        amountCents: 'Invalid amount',
      });
    }

    const promoCode = normalizeString(req.body.promoCode || req.body.promo_code, 64);
    const client = await pool.connect();
    let committed = false;
    let createdPaymentIntent = null;
    try {
      await client.query('BEGIN');
      // G3-A1/G3-A3: serialize gross declaration with sponsor settlement
      // under the same booking-scoped advisory lock invite creation,
      // sponsor confirm, and the sponsorship webhook use, taken before
      // the booking row lock everywhere to keep lock order consistent.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`booking-sponsorship:${booking.id}`]);
      const { rows: [locked] } = await client.query(
        'SELECT id, payment_status, stripe_payment_intent_id, payment_requirement FROM booking_requests WHERE id = $1 FOR UPDATE',
        [booking.id]);
      if (!locked || locked.payment_status === 'paid') {
        throw new AppError('Booking is already paid', 409, 'booking_already_paid');
      }

      // Decision 2: a platform promo code is platform-funded on bookings (the
      // platform collects booking payments itself). The customer is charged
      // the net; the booking keeps its gross value for the helper. One live
      // reservation per booking: an abandoned attempt's reservation is
      // released here (rolled back with everything else if this call fails).
      const promoKey = promoCode
        ? `booking:${booking.id}:${paymentRequirement}:${amountCents}:${promoCode.toUpperCase()}:promo`
        : null;
      await client.query(
        `WITH released AS (
           UPDATE promo_redemptions SET status = 'reversed', reversed_at = NOW(), reversal_reason = 'checkout_replaced'
            WHERE surface = 'booking' AND reference_id = $1 AND status = 'reserved'
              AND idempotency_key IS DISTINCT FROM $2
            RETURNING discount_code_id)
         UPDATE discount_codes d SET usage_count = GREATEST(0, COALESCE(d.usage_count, 0) - r.n), updated_at = NOW()
           FROM (SELECT discount_code_id, COUNT(*)::INT AS n FROM released GROUP BY 1) r
          WHERE d.id = r.discount_code_id`,
        [String(booking.id), promoKey]);
      let promo = null;
      if (promoCode) {
        try {
          promo = await promoRedemption.reservePromo(client, {
            code: promoCode, userId: req.user.id, surface: 'booking', referenceId: booking.id,
            currency: 'USD', grossCents: amountCents, fundableCents: Math.max(0, amountCents - 50),
            idempotencyKey: promoKey,
          });
        } catch (promoErr) {
          if (promoErr.code === '23505') throw new AppError('A promo is already applied to this booking', 409, 'promo_in_use');
          throw promoErr;
        }
      }
      const promoDiscountCents = promo ? promo.discountCents : 0;
      // Group 3 (D-40): the booker's charge is reduced by what sponsors
      // already paid. A fully sponsored booking needs no intent at all
      // (unless the booker already holds a live intent, which the
      // stability block below refuses to replace).
      // G3-4 (D-581): only paid sponsorships reduce the booker's
      // charge. Paid additional charges are extra work on top of the
      // booking total; counting them here under-collected the booker
      // by the charge amount and disagreed with the payment
      // breakdown, which already excludes charges.
      const { rows: [sponsoredRow] } = await client.query(
        `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS cents
           FROM booking_sponsorships WHERE booking_id = $1 AND status = 'paid'`,
        [booking.id]
      );
      const sponsoredCents = Number(sponsoredRow?.cents || 0);
      // G3-A3: a declared gross below what sponsors already paid (net of
      // promo, the same cap invite creation enforces) would silently
      // keep the excess. Refuse fail closed; the booker declares a
      // gross that covers the paid sponsorships or resolves the excess
      // with the sponsors first. Paid charges sit on top of gross
      // (D-581) and do not count here.
      const paidSponsorshipCents = sponsoredCents;
      if (amountCents - promoDiscountCents < paidSponsorshipCents) {
        throw new AppError(
          'Declared amount is below what sponsors have already paid for this booking',
          409,
          'gross_below_paid_sponsorships',
        );
      }
      const chargeCents = Math.max(0, amountCents - promoDiscountCents - sponsoredCents);
      if (chargeCents > 0 && chargeCents < 50) {
        throw new AppError('Amount remaining after sponsorships is below the $0.50 minimum', 400, 'validation_failed', {
          amountCents: 'Too small after sponsorships',
        });
      }
      if (chargeCents === 0 && !locked.stripe_payment_intent_id) {
        if (promo) {
          await promoRedemption.reversePromo(client, { surface: 'booking', referenceId: booking.id, reason: 'fully_sponsored' });
        }
        await client.query(
          `UPDATE booking_requests
              SET payment_status = 'paid', paid_at = COALESCE(paid_at, NOW()),
                  gross_amount_cents = $2, promo_discount_cents = $3, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1`,
          [booking.id, amountCents, promoDiscountCents]
        );
        await client.query('COMMIT');
        committed = true;
        return res.json({
          success: true,
          data: {
            bookingId: booking.id,
            fullySponsored: true,
            amountCents: 0,
            grossAmountCents: amountCents,
            promoDiscountCents,
            sponsoredCents,
            paymentRequirement,
          },
        });
      }

      // Keep an active intent stable so retries cannot replace the amount or
      // leave an older client holding a second payable intent.
      if (locked.stripe_payment_intent_id && ['requires_payment', 'processing'].includes(locked.payment_status)) {
        const existingIntent = await stripe.paymentIntents.retrieve(locked.stripe_payment_intent_id);
        const existingHandoff = requireBookingPaymentIntent(existingIntent);
        const existingAmountCents = Number(existingIntent.amount);
        if (existingAmountCents === chargeCents
          && String(locked.payment_requirement || 'deposit') === paymentRequirement
          && !['succeeded', 'canceled'].includes(existingIntent.status)) {
          await client.query('COMMIT');
          committed = true;
          return res.json({
            success: true,
            data: {
              bookingId: booking.id,
              clientSecret: existingHandoff.clientSecret,
              paymentIntentId: existingHandoff.id,
              amountCents: existingAmountCents,
              grossAmountCents: amountCents,
              promoDiscountCents,
              paymentRequirement,
              publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
            },
          });
        }
        if (!['succeeded', 'canceled'].includes(existingIntent.status)) {
          throw new AppError('An active payment already exists for this booking', 409, 'payment_already_in_progress');
        }
      }

      createdPaymentIntent = await stripe.paymentIntents.create({
        amount: chargeCents,
        currency: 'usd',
        receipt_email: req.user.email || undefined,
        metadata: {
          booking_request_id: String(booking.id),
          customer_id: String(req.user.id),
          helper_id: String(booking.helper_id),
          payment_requirement: paymentRequirement,
          source: 'mobile_booking',
          gross_amount_cents: String(amountCents),
          promo_discount_cents: String(promoDiscountCents),
          promo_redemption_id: promo ? String(promo.redemption.id) : '',
        },
      });
      const createdHandoff = requireBookingPaymentIntent(createdPaymentIntent);
      if (promo) {
        await promoRedemption.attachProviderReference(client, promo.redemption.id, createdHandoff.id);
      }

      await client.query(
        `UPDATE booking_requests
            SET payment_requirement = $1,
                payment_amount_cents = $2,
                payment_status = 'requires_payment',
                stripe_payment_intent_id = $3,
                gross_amount_cents = $5,
                promo_discount_cents = $6,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $4`,
        [paymentRequirement, chargeCents, createdHandoff.id, booking.id, amountCents, promoDiscountCents]
      );
      await client.query('COMMIT');
      committed = true;

      res.json({
        success: true,
        data: {
          bookingId: booking.id,
          clientSecret: createdHandoff.clientSecret,
          paymentIntentId: createdHandoff.id,
          amountCents: chargeCents,
          grossAmountCents: amountCents,
          promoDiscountCents,
          promoLimited: promo ? Boolean(promo.limited) : false,
          paymentRequirement,
          publishableKey: process.env.STRIPE_PUBLISHABLE_KEY,
        },
      });
    } finally {
      if (!committed) await client.query('ROLLBACK').catch(() => {});
      if (!committed && createdPaymentIntent?.id && typeof stripe.paymentIntents.cancel === 'function') {
        try {
          await stripe.paymentIntents.cancel(createdPaymentIntent.id);
        } catch (cancelError) {
          logger.error('Failed to cancel orphaned mobile booking PaymentIntent', {
            bookingId: booking.id,
            paymentIntentId: createdPaymentIntent.id,
            error: cancelError.message,
          });
        }
      }
      client.release();
    }
  } catch (err) {
    next(err);
  }
};

exports.confirmBookingPayment = async (req, res, next) => {
  try {
    requireStripe();
    const booking = await getPayableBooking(req.params.bookingId, req.user);
    if (!booking) {
      throw new AppError('Booking request not found', 404, 'booking_not_found');
    }

    const paymentIntentId = normalizeString(req.body.paymentIntentId, 255) || booking.stripe_payment_intent_id;
    if (!paymentIntentId) {
      throw new AppError('Payment intent is required', 400, 'validation_failed', {
        paymentIntentId: 'Required',
      });
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
    const expectedAmountCents = Number(booking.payment_amount_cents || 0);
    const actualAmountCents = Number(paymentIntent.amount_received || paymentIntent.amount || 0);
    if (
      String(paymentIntent.metadata?.booking_request_id || '') !== String(booking.id) ||
      String(paymentIntent.metadata?.customer_id || '') !== String(req.user.id) ||
      String(paymentIntentId) !== String(booking.stripe_payment_intent_id || '') ||
      actualAmountCents !== expectedAmountCents ||
      String(paymentIntent.currency || '').toLowerCase() !== 'usd'
    ) {
      throw new AppError('Payment does not belong to this booking', 403, 'payment_booking_mismatch');
    }
    if (paymentIntent.status !== 'succeeded') {
      await pool.query(
        `UPDATE booking_requests
            SET payment_status = $1,
                updated_at = CURRENT_TIMESTAMP
          WHERE id = $2`,
        [paymentIntent.status === 'processing' ? 'processing' : 'failed', booking.id]
      );
      return res.status(409).json({
        success: false,
        error: `Payment status: ${paymentIntent.status}`,
        status: paymentIntent.status,
      });
    }

    const { rows } = await pool.query(
      `UPDATE booking_requests
          SET payment_status = 'paid',
              payment_amount_cents = GREATEST(payment_amount_cents, $1),
              stripe_payment_intent_id = $2,
              paid_at = COALESCE(paid_at, NOW()),
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        RETURNING *`,
      [paymentIntent.amount_received || paymentIntent.amount || 0, paymentIntentId, booking.id]
    );
    await promoRedemption.markRedeemed(pool, { surface: 'booking', providerReference: paymentIntentId });

    res.json({ success: true, data: { booking: rows[0], paymentIntentId, status: 'paid' } });
  } catch (err) {
    next(err);
  }
};

exports.getPublicBootstrap = async (req, res, next) => {
  try {
    const filters = buildPublicFilters(req.query);
    const [markets, restaurants, menuHighlights, jobs, helpers] = await Promise.all([
      getPublicMarkets(),
      getPublicRestaurants(filters),
      getPublicMenuHighlights(filters),
      getPublicJobs(filters),
      getPublicHelpers(filters),
    ]);

    res.json(publicPayload({ filters, markets, restaurants, menuHighlights, jobs, helpers }));
  } catch (err) {
    next(err);
  }
};

exports.getPublicNearby = async (req, res, next) => {
  try {
    const filters = buildPublicFilters(req.query);
    const [restaurants, menuHighlights, jobs, helpers] = await Promise.all([
      getPublicRestaurants(filters),
      getPublicMenuHighlights(filters),
      getPublicJobs(filters),
      getPublicHelpers(filters),
    ]);

    res.json({
      success: true,
      data: {
        filters,
        restaurants,
        menuHighlights,
        jobs,
        helpers,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getMobileProfile = async (req, res, next) => {
  try {
    const strict = mobileProfileContacts.enabled();
    if (strict) mobileProfileContacts.requireOrdinary(req);
    const progressiveAccess = accessFlags.projectionEnabled(req.user && req.user.id);
    const access = progressiveAccess ? await accessService.getProjection(req.user.id) : null;
    const canonical = strict ? await mobileProfileContacts.current(pool, req, false) : null;
    // Preserve existing noncontact derived/mobile DTO attributes, but never
    // return the auth middleware's retained contact aliases in strict mode.
    const profile = strict ? {...req.user,email:canonical.email,phone:canonical.phone} : req.user;
    res.json({
      success: true,
      data: {
        profile: formatMobileProfile(profile, { progressiveAccess }),
        languages: SUPPORTED_LANGUAGES,
        countries: SUPPORTED_COUNTRIES,
        ...(progressiveAccess ? { access, flags: accessFlags.clientFlags(req.user.id) } : {}),
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.updateMobileProfile = async (req, res, next) => {
  let client;
  try {
    const strict = mobileProfileContacts.enabled();
    if (strict) mobileProfileContacts.requireOrdinary(req);
    const body = req.body || {};
    const preferredLanguageInput = body.preferredLanguage ?? body.preferred_language ?? body.language;
    const preferredLanguage = preferredLanguageInput === undefined
      ? undefined
      : normalizeSupportedLanguage(preferredLanguageInput);
    if (preferredLanguageInput !== undefined && !preferredLanguage) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        preferredLanguage: 'Supported languages are en, es, fr, ht, and ar',
      });
    }

    const countryInput = body.country ?? body.countryCode ?? body.country_code;
    let country = undefined;
    if (countryInput !== undefined) {
      country = String(countryInput || '').trim().toUpperCase();
      if (!countriesUtil.isValidCountry(country)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          country: 'Unsupported country code',
        });
      }
    }

    // WP-104: new clients send `intent`; old clients still send
    // defaultMode/default_mode/mode and keep working (their value is
    // validated and mode-gated exactly as before, never granted by the
    // request itself). An intent wins when both are sent.
    const intentInput = body.intent === undefined ? undefined : normalizeString(body.intent, 80);
    let targetMode;
    if (intentInput !== undefined) {
      const knownIntent = intentInput !== null
        && (Object.prototype.hasOwnProperty.call(SIGNUP_INTENTS, intentInput)
          || Object.prototype.hasOwnProperty.call(LEGACY_MODE_TO_INTENT, intentInput));
      if (!knownIntent) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          intent: 'Unsupported intent',
        });
      }
      targetMode = INTENT_TO_MODE[normalizeSignupIntent(intentInput)];
      if (!modeRoleUtil.isSelfSelectableMode(targetMode)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          intent: 'Unsupported intent',
        });
      }
    } else {
      const requestedMode = body.defaultMode ?? body.default_mode ?? body.mode;
      const defaultMode = requestedMode === undefined ? undefined : normalizeString(requestedMode, 80);
      if (defaultMode !== undefined && !modeRoleUtil.isSelfSelectableMode(defaultMode)) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          defaultMode: 'Unsupported account mode',
        });
      }
      targetMode = defaultMode;
    }

    const phone = bodyString(body, 'phone', 'phone', 40);
    const addressLine1 = bodyString(body, 'addressLine1', 'address_line1', 255);
    const city = bodyString(body, 'city', 'city', 120);
    const state = bodyString(body, 'state', 'state', 120);
    const zip = bodyString(body, 'zip', 'zip_code', 40);

    client = await pool.connect();
    await client.query('BEGIN');
    let modeSwitched = false;
    let modeChangeIgnored = null;
    const locked = strict ? await mobileProfileContacts.current(client, req, true) : null;
    const planned = strict ? mobileProfileContacts.planPhone(locked, ownProperty(body, 'phone') ? body.phone : undefined) : null;
    const expectedActor = strict ? {id:locked.id,role:locked.role,default_mode:locked.default_mode,country:country===undefined?locked.country:country} : null;
    if (targetMode !== undefined && targetMode !== req.user.default_mode) {
      // WP-005: mobile profile writes never raise authority under progressive access.
      const gate = await require('../services/access/modeGate').checkModeChange(
        { userId: req.user.id, currentRole: req.user.role, targetMode }, client,
      );
      if (gate.allowed) {
        if (strict) {
          const switched = await modeRoleUtil.applyModeSwitchForLogin(client, req.user.id, targetMode);
          const expectedRole = modeRoleUtil.roleForMode(targetMode,{currentRole:locked.role});
          if (!switched || switched.id!==locked.id || switched.role!==expectedRole || switched.default_mode!==targetMode)
            throw mobileProfileContacts.conflict();
          expectedActor.role=expectedRole;
          expectedActor.default_mode=targetMode;
        } else await modeRoleUtil.applyModeSwitch(client, req.user.id, targetMode);
        modeSwitched = true;
      } else {
        modeChangeIgnored = { code: gate.code, capability: gate.capability };
      }
    }

    // D-3100: a supplied phone dual-writes ciphertext + blind index;
    // an omitted phone keeps the existing representations.
    const nextPhone = strict ? planned.phone : phone;
    const contact = nextPhone ? userContactColumns(req.user.id, { phone: nextPhone }) : null;
    const { rows: [updated] } = await client.query(
      `UPDATE users
          SET phone = CASE WHEN $1::text IS NULL THEN phone ELSE $1 END,
              phone_encrypted = CASE WHEN $1::text IS NULL THEN phone_encrypted ELSE $9 END,
              phone_blind_index = CASE WHEN $1::text IS NULL THEN phone_blind_index ELSE $10 END,
              ${strict && planned.changed ? 'phone_verified = FALSE, phone_verified_at = NULL,' : ''}
              preferred_language = CASE WHEN $2::text IS NULL THEN preferred_language ELSE $2 END,
              country = CASE WHEN $3::text IS NULL THEN country ELSE $3 END,
              address_line1 = CASE WHEN $4::text IS NULL THEN address_line1 ELSE $4 END,
              city = CASE WHEN $5::text IS NULL THEN city ELSE $5 END,
              state = CASE WHEN $6::text IS NULL THEN state ELSE $6 END,
              zip_code = CASE WHEN $7::text IS NULL THEN zip_code ELSE $7 END,
              updated_at = NOW()
        WHERE id = $8${strict ? ' AND contact_credential_generation=$11::bigint AND '+mobileProfileContacts.eligible : ''}
        RETURNING ${strict ? mobileProfileContacts.projection() : authUserProjection()}`,
      [
        contact ? contact.phone : null,
        preferredLanguage === undefined ? null : preferredLanguage,
        country === undefined ? null : country,
        addressLine1 === undefined ? null : addressLine1,
        city === undefined ? null : city,
        state === undefined ? null : state,
        zip === undefined ? null : zip,
        req.user.id,
        contact ? contact.phone_encrypted : null,
        contact ? contact.phone_blind_index : null,
        ...(strict ? [locked.profile_generation] : []),
      ]
    );
    if (!updated) {
      if (strict) throw mobileProfileContacts.conflict();
      throw new AppError('Profile not found', 404, 'profile_not_found');
    }
    const strictFinal = strict ? mobileProfileContacts.verifyFinal(updated,locked,contact,planned.changed,expectedActor) : null;
    if (contact?.phone) await finishUserContactSuccessorWrite(client, contact, updated.id);
    if(addressLine1!==undefined&&addressLine1!==null)await afterStreetWrite(client,{id:updated.id,expected:{address_line1:addressLine1}});
    const profile = strict ? strictFinal : contactRead.hydrate(updated, ['email', 'phone']);
    await client.query('COMMIT');

    res.json({
      success: true,
      data: {
        profile: formatMobileProfile(profile, {
          progressiveAccess: accessFlags.projectionEnabled(req.user && req.user.id),
        }),
        modeSwitched,
        ...(modeChangeIgnored ? { modeChangeIgnored } : {}),
      },
    });
  } catch (err) {
    if (client) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
    }
    next(err);
  } finally {
    if (client) client.release();
  }
};

exports.getFeed = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const scopedPersonal = personalStrictCohort.enabled();
    if (scopedPersonal && primaryMessageEncryption.READ_PRIMARY_MESSAGES) throw personalStrictCohort.unavailable();
    const sectionErrors = [];
    const feedQuery = (section,sql,params) => pool.query(sql,params).then(r=>r.rows).catch(err=>{sectionErrors.push(section);return [];});

    const [
      myJobs,
      availableJobs,
      sentBookings,
      incomingBookings,
      appointments,
      plannedNeeds,
      conversations,
      orderStats,
      recentOrders,
      businesses,
      unreadNotifications,
    ] = await Promise.all([
      feedQuery('my_jobs',
        `SELECT id, title, status, category_name, budget_min, budget_max, created_at
           FROM jobs
          WHERE client_id = $1
          ORDER BY created_at DESC
          LIMIT 5`,
        [userId]
      ),
      feedQuery('available_jobs',
        `SELECT j.id, j.title, j.status, j.category_name, j.budget_min, j.budget_max, j.location_city, j.location_state, j.created_at
           FROM jobs j JOIN users u ON u.id=j.client_id
          WHERE j.status IN ('published','matched') AND j.deleted_at IS NULL
            AND j.client_id <> $1 AND (j.expires_at IS NULL OR j.expires_at>NOW())
            AND u.deleted_at IS NULL AND u.is_active AND u.email_verified AND u.onboarding_completed
          ORDER BY j.created_at DESC
          LIMIT 8`,
        [userId]
      ),
      safeQuery(
        `SELECT id, service_name, requested_date, requested_start_time, requested_end_time,
                service_location, status, payment_status, payment_amount_cents,
                payment_requirement, expires_at, created_at
           FROM booking_requests
          WHERE customer_id = $1
          ORDER BY created_at DESC
          LIMIT 5`,
        [userId]
      ),
      safeQuery(
        `SELECT br.id, br.service_name, br.requested_date, br.requested_start_time,
                br.requested_end_time, br.service_location, br.status,
                br.payment_status, br.payment_amount_cents, br.payment_requirement,
                br.expires_at, br.created_at, u.first_name || ' ' || u.last_name AS customer_name
           FROM booking_requests br
           JOIN users u ON u.id = br.customer_id
          WHERE br.helper_id = $1
          ORDER BY br.created_at DESC
          LIMIT 5`,
        [userId]
      ),
      feedQuery('appointments',
        `SELECT id, status, scheduled_start_time, scheduled_end_time, service_description AS title, job_id,
                customer_id, helper_id, business_id
           FROM appointments
          WHERE (customer_id = $1 OR helper_id = $1)
            AND scheduled_start_time >= NOW() - interval '1 day'
          ORDER BY scheduled_start_time ASC
          LIMIT 6`,
        [userId]
      ),
      safeQuery(
        `SELECT id, title, category, status, due_date, estimated_cost, reserved_amount
           FROM planned_needs
          WHERE user_id = $1
            AND status IN ('planned', 'funding', 'activating_soon')
          ORDER BY due_date ASC
          LIMIT 5`,
        [userId]
      ),
      readMobileMessagePreviews(
        `SELECT c.id, c.job_id, c.status, c.last_message_at, j.title AS job_title,
                ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? 'to_jsonb(lm) AS _body_latest_row' : 'lm.content AS last_message'},
                COUNT(um.id) FILTER (WHERE um.is_read = FALSE AND um.sender_id <> $1) AS unread_count
           FROM conversations c
           LEFT JOIN jobs j ON j.id = c.job_id
           LEFT JOIN LATERAL (
             SELECT ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('m','latest') : personalStrictCohort.inboxPreviewContentSql()} FROM messages m
              WHERE m.conversation_id = c.id AND m.deleted_at IS NULL
              ORDER BY m.created_at DESC
              LIMIT 1
           ) lm ON TRUE
           LEFT JOIN messages um ON um.conversation_id = c.id
          WHERE (c.customer_id = $1 OR ${businessHelperPartySql({ alias: 'c', userParam: '$1', action: 'view' })})${personalStrictCohort.inboxScopeFilter('c',req)}
          GROUP BY c.id, j.title, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? 'to_jsonb(lm)' : 'lm.content'}
          ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
          LIMIT 6`,
        [userId], scopedPersonal
      ),
      safeQuery(
        `SELECT
            COUNT(*) AS total_orders,
            SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS completed_orders,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_orders,
            SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
            COALESCE(SUM(total_cents), 0) AS total_spent_cents
           FROM marketplace_orders
          WHERE customer_id = $1`,
        [userId],
        [{ total_orders: 0, completed_orders: 0, pending_orders: 0, cancelled_orders: 0, total_spent_cents: 0 }]
      ),
      safeQuery(
        `SELECT id, status, total_cents, created_at
           FROM marketplace_orders
          WHERE customer_id = $1
          ORDER BY created_at DESC
          LIMIT 5`,
        [userId]
      ),
      safeQuery(
        `SELECT id, business_name, business_type, active_template, is_primary
           FROM businesses
          WHERE user_id = $1 AND is_active = TRUE
          ORDER BY is_primary DESC, created_at DESC
          LIMIT 5`,
        [userId]
      ),
      safeQuery(
        `SELECT COUNT(*) AS unread
           FROM notifications
          WHERE user_id = $1 AND is_read = FALSE`,
        [userId],
        [{ unread: 0 }]
      ),
    ]);

    const openJobCount = firstNumber(
      await feedQuery('open_jobs',
        `SELECT COUNT(*) AS count
           FROM jobs
          WHERE client_id = $1 AND status IN ('published','matched','negotiating','accepted','in_progress') AND deleted_at IS NULL`,
        [userId],
        [{ count: 0 }]
      ),
      'count'
    );
    const incomingBookingCount = firstNumber(
      await safeQuery(
        `SELECT COUNT(*) AS count
           FROM booking_requests
          WHERE helper_id = $1 AND status IN ('pending', 'expired')`,
        [userId],
        [{ count: 0 }]
      ),
      'count'
    );
    const unreadMessageCount = conversations.reduce(
      (sum, row) => sum + (Number(row.unread_count) || 0),
      0
    );

    res.json({
      success: true,
      data: {
        user: {
          id: req.user.id,
          first_name: req.user.first_name,
          last_name: req.user.last_name,
          email: req.user.email,
          role: req.user.role,
        },
        summary: {
          open_jobs: sectionErrors.includes('open_jobs') ? null : openJobCount,
          incoming_booking_requests: incomingBookingCount,
          unread_messages: unreadMessageCount,
          unread_notifications: firstNumber(unreadNotifications, 'unread'),
          total_orders: firstNumber(orderStats, 'total_orders'),
          total_spent_cents: firstNumber(orderStats, 'total_spent_cents'),
          owned_businesses: businesses.length,
        },
        jobs: {
          mine: myJobs,
          available: availableJobs,
        },
        bookings: {
          sent: sentBookings,
          incoming: incomingBookings,
        },
        appointments,
        section_errors: sectionErrors,
        planned_needs: plannedNeeds,
        conversations,
        orders: {
          stats: orderStats[0] || {},
          recent: recentOrders,
        },
        businesses,
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.getNearby = async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const city = normalizeString(req.query.city, 100);
    const category = normalizeString(req.query.category, 120);
    const q = normalizeString(req.query.q, 120);

    const jobParams = [];
    const jobWhere = [`j.deleted_at IS NULL`, `j.status IN ('published', 'matched')`];
    if (city) {
      jobParams.push(`%${city}%`);
      jobWhere.push(`j.location_city ILIKE $${jobParams.length}`);
    }
    if (category) {
      jobParams.push(category);
      jobWhere.push(`j.category_name = $${jobParams.length}`);
    }
    if (q) {
      jobParams.push(`%${q}%`);
      jobWhere.push(`(j.title ILIKE $${jobParams.length} OR j.description ILIKE $${jobParams.length})`);
    }
    jobParams.push(limit);

    const toolParams = [];
    const toolWhere = [`t.is_available = TRUE`];
    if (city) {
      toolParams.push(`%${city}%`);
      toolWhere.push(`t.location_city ILIKE $${toolParams.length}`);
    }
    if (category) {
      toolParams.push(`%${category}%`);
      toolWhere.push(`t.category ILIKE $${toolParams.length}`);
    }
    if (q) {
      toolParams.push(`%${q}%`);
      toolWhere.push(`(t.name ILIKE $${toolParams.length} OR t.description ILIKE $${toolParams.length})`);
    }
    toolParams.push(limit);

    const helperParams = [];
    const helperWhere = [
      `u.is_active = TRUE`,
      `u.deleted_at IS NULL`,
      `u.email_verified = TRUE`,
      `u.onboarding_completed = TRUE`,
      `u.role IN ('helper', 'helper_pro', 'broker')`,
      `COALESCE(hp.is_listed, TRUE) = TRUE`,
      `COALESCE(hp.is_hidden_by_admin, FALSE) = FALSE`,
    ];
    if (city) {
      helperParams.push(`%${city}%`);
      helperWhere.push(`hp.service_city ILIKE $${helperParams.length}`);
    }
    if (q) {
      helperParams.push(`%${q}%`);
      helperWhere.push(`(u.first_name ILIKE $${helperParams.length} OR u.last_name ILIKE $${helperParams.length} OR hp.profile_headline ILIKE $${helperParams.length})`);
    }
    helperParams.push(limit);

    const [jobs, tools, helpers] = await Promise.all([
      safeQuery(
        `SELECT j.id, j.title, j.description, j.category_name, j.budget_min, j.budget_max,
                j.location_city, j.location_state, j.is_urgent, j.created_at
           FROM jobs j
           JOIN users u ON u.id = j.client_id
          WHERE ${jobWhere.join(' AND ')}
            AND u.is_active = TRUE
            AND u.deleted_at IS NULL
            AND u.email_verified = TRUE
            AND u.onboarding_completed = TRUE
          ORDER BY j.created_at DESC
          LIMIT $${jobParams.length}`,
        jobParams
      ),
      safeQuery(
        `SELECT t.id, t.name, t.category, t.description, t.daily_rate, t.hourly_rate,
                t.deposit_amount, t.requires_deposit, t.location_city, t.location_state,
                t.image_gallery, t.user_id AS owner_id, u.first_name || ' ' || u.last_name AS owner_name
           FROM tool_rentals t
           JOIN users u ON u.id = t.user_id
          WHERE ${toolWhere.join(' AND ')}
            AND NOT t.moderation_hold
            AND u.is_active = TRUE
            AND u.deleted_at IS NULL
            AND u.email_verified = TRUE
            AND u.onboarding_completed = TRUE
            ${publicToolGateSql('t')}
          ORDER BY t.created_at DESC
          LIMIT $${toolParams.length}`,
        toolParams
      ),
      safeQuery(
        `SELECT u.id, u.first_name || ' ' || u.last_name AS owner_name,
                hp.profile_headline, hp.bio_short, hp.service_city, hp.service_state,
                hp.avg_rating, hp.total_reviews, hp.is_background_checked, hp.is_identity_verified,
                hp.profile_photo_url
           FROM users u
           JOIN helper_profiles hp ON hp.user_id = u.id
          WHERE ${helperWhere.join(' AND ')}
          ORDER BY hp.avg_rating DESC NULLS LAST, u.created_at DESC
          LIMIT $${helperParams.length}`,
        helperParams
      ),
    ]);

    res.json({ success: true, data: { jobs, tools, helpers } });
  } catch (err) {
    next(err);
  }
};

exports.offlineSync = async (req, res, next) => {
  try {
    const actions = Array.isArray(req.body.actions) ? req.body.actions : [];
    if (actions.length > 50) {
      throw new AppError('Too many offline actions in one sync', 400, 'validation_failed');
    }
    const results = [];
    for (const action of actions) {
      const type = normalizeString(action.type, 80);
      const payload = action.payload && typeof action.payload === 'object' ? action.payload : {};
      const clientId = normalizeString(action.clientId || action.client_id,120);
      if(!clientId||!type){results.push({clientId,status:'failed',error:'Action ID and type required'});continue;}
      try {
        const { rows } = await pool.query(
          `INSERT INTO mobile_offline_actions (user_id, client_action_id, action_type, payload, status)
           VALUES ($1, $2, $3, $4::jsonb, 'queued')
           ON CONFLICT (user_id, client_action_id)
           DO UPDATE SET client_action_id=mobile_offline_actions.client_action_id
           WHERE mobile_offline_actions.action_type=EXCLUDED.action_type AND mobile_offline_actions.payload=EXCLUDED.payload
           RETURNING id, client_action_id, action_type, status`,
          [req.user.id, clientId, type || 'unknown', JSON.stringify(payload)]
        );
        results.push(rows[0]?{clientId,status:rows[0].status,serverId:rows[0].id}:{clientId,status:'failed',error:'Action ID conflict'});
      } catch (err) {
        results.push({ clientId, status: 'failed', error: err.message });
      }
    }
    res.json({ success: true, data: { results } });
  } catch (err) {
    next(err);
  }
};

exports.getBusinessMobileSummary = async (req, res, next) => {
  try {
    const businessId = req.params.businessId || req.params.id;
    const access = await pool.query(
      `SELECT b.id, b.business_name, b.business_type, b.active_template, b.user_id
         FROM businesses b
        WHERE b.id = $1
          AND b.is_active = TRUE
          AND (
            b.user_id = $2 OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'
            )
          )`,
      [businessId, req.user.id]
    );
    if (!access.rows.length) {
      throw new AppError('Business not found', 404, 'business_not_found');
    }

    const permits=code=>req.permissions instanceof Set&&(req.permissions.has('*')||req.permissions.has(code));
    const invoiceAllowed=permits('invoices.view'),calendarAll=permits('calendar.view_all'),calendarSelf=permits('calendar.view_self'),productsAllowed=permits('products.view');
    const errors=[];
    const section=async (name,allowed,sql,params)=>{if(!allowed)return null;try{return (await pool.query(sql,params)).rows;}catch(err){errors.push(name);return null;}};
    const [appointments, invoices, messages, products, healthRows] = await Promise.all([
      section('appointments',calendarAll||calendarSelf,
        `SELECT a.id,s.name AS title,a.status,a.start_time AS scheduled_start_time,a.end_time AS scheduled_end_time
           FROM business_appointments a LEFT JOIN business_services s ON s.id=a.service_id
          WHERE a.business_id=$1 AND a.start_time>=NOW()-interval '1 day' AND ($2::boolean OR a.staff_id=$3)
          ORDER BY a.start_time ASC
          LIMIT 10`,
        [businessId,calendarAll,req.user.id]
      ),
      section('invoices',invoiceAllowed,
        `SELECT id, invoice_number, client_name, status, total, amount_paid, currency_code,due_date AS due_at, created_at
           FROM business_invoices
          WHERE business_id = $1
          ORDER BY created_at DESC
          LIMIT 10`,
        [businessId]
      ),
      readMobileMessagePreviews(
        `SELECT c.id, c.last_message_at, c.status,
                COUNT(m.id) FILTER (WHERE m.is_read = FALSE AND m.sender_id <> $2) AS unread_count,
                ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? 'to_jsonb(lm) AS _body_latest_row' : 'lm.content AS last_message'}
           FROM conversations c
           LEFT JOIN LATERAL (
             SELECT ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? primaryMessageEncryption.bodyProjection('','latest') : 'content'} FROM messages WHERE conversation_id = c.id AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1
           ) lm ON TRUE
           LEFT JOIN messages m ON m.conversation_id = c.id
          WHERE c.business_id = $1
            AND (c.customer_id = $2 OR ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'view' })})
          GROUP BY c.id, ${primaryMessageEncryption.READ_PRIMARY_MESSAGES ? 'to_jsonb(lm)' : 'lm.content'}
          ORDER BY COALESCE(c.last_message_at, c.created_at) DESC
          LIMIT 10`,
        [businessId, req.user.id]
      ),
      section('products',productsAllowed,
        `SELECT p.id, p.name, p.category, p.price_cents, p.is_active,
                COALESCE(SUM(pi.stock_quantity), 0) AS total_stock
           FROM business_products p
           LEFT JOIN business_product_variants pv ON pv.product_id = p.id
           LEFT JOIN business_product_inventory pi ON pi.variant_id = pv.id
          WHERE p.business_id = $1 AND p.deleted_at IS NULL
          GROUP BY p.id
          ORDER BY p.created_at DESC
          LIMIT 10`,
        [businessId]
      ),
      section('invoice_totals',invoiceAllowed,
        `SELECT currency_code,
           COUNT(*) FILTER (WHERE status IN ('sent', 'overdue', 'partial')) AS open_invoices,
           COALESCE(SUM(total) FILTER (WHERE status = 'paid'), 0) AS paid_revenue,
           COALESCE(SUM(total - COALESCE(amount_paid, 0)) FILTER (WHERE status IN ('sent','overdue','partial')), 0) AS outstanding
          FROM business_invoices
         WHERE business_id = $1 GROUP BY currency_code`,
        [businessId]
      ),
    ]);

    const health = healthRows?.length===1?healthRows[0]:null;
    const openInvoices=healthRows?healthRows.reduce((sum,r)=>sum+Number(r.open_invoices||0),0):null;
    const profileCompleteness = products===null||invoices===null||appointments===null?null:[
      access.rows[0].business_name,
      access.rows[0].business_type,
      products?.length > 0,
      invoices?.length > 0,
      appointments?.length > 0,
    ].filter(Boolean).length * 20;

    res.json({
      success: true,
      data: {
        business: access.rows[0],
        overview: {
          openInvoices,
          paidRevenue: health?Number(health.paid_revenue):null,
          outstanding: health?Number(health.outstanding):null,
          byCurrency:healthRows,sectionErrors:errors,sectionAccess:{appointments:calendarAll?'all':calendarSelf?'self':'restricted',invoices:invoiceAllowed?'all':'restricted',products:productsAllowed?'all':'restricted'},
          unreadMessages: messages.reduce((sum, msg) => sum + (Number(msg.unread_count) || 0), 0),
          profileCompleteness,
        },
        appointments,
        invoices,
        messages,
        products,
        health: [
          { label: 'Profile completeness', value: profileCompleteness, status: profileCompleteness===null?'unavailable':profileCompleteness>=80?'good':'needs_work' },
          { label: 'Products listed', value: products?.length??null, status: products===null?'unavailable':products.length?'good':'needs_work' },
          { label: 'Open invoices', value: openInvoices, status: openInvoices===null?'unavailable':openInvoices?'watch':'good' },
        ],
      },
    });
  } catch (err) {
    next(err);
  }
};

exports.registerPushToken = async (req, res, next) => {
  try {
    const token = normalizeString(req.body.token, 4096);
    const provider = normalizeString(req.body.provider, 20);
    const platform = normalizeString(req.body.platform, 20);
    const deviceId = normalizeString(req.body.device_id, 512);
    const appVersion = normalizeString(req.body.app_version, 64);
    const device = req.body.device && typeof req.body.device === 'object' ? req.body.device : {};

    if (!token) {
      throw new AppError('Push token is required', 400, 'validation_failed', {
        token: 'Required',
      });
    }
    if (!VALID_PROVIDERS.has(provider)) {
      throw new AppError('Provider must be apns or fcm', 400, 'validation_failed', {
        provider: 'Must be apns or fcm',
      });
    }
    if (platform && !VALID_PLATFORMS.has(platform)) {
      throw new AppError('Platform must be ios, android, or web', 400, 'validation_failed', {
        platform: 'Must be ios, android, or web',
      });
    }

    // Encryption Phase 2 (spec 6.5): the push token is a bearer
    // credential to a device. Store v2 ciphertext (AAD bound to the
    // owning user, re-encrypted here on every register so an ownership
    // move rebinds it) plus a SHA-256 hash for dedupe; plaintext is
    // never persisted by new code.
    const staged = strictPush.strict ? strictPush.issue(token, req.user.id) : null;
    const { rows } = await pool.query(
      `INSERT INTO mobile_push_tokens (
         user_id, token, token_encrypted, token_hash, provider, platform,
         device_id, app_version, device,
         enabled, disabled_at, updated_at, last_seen_at
       )
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8::jsonb, TRUE, NULL, NOW(), NOW())
       ON CONFLICT (token_hash) WHERE token_hash IS NOT NULL
       DO UPDATE SET
         user_id = EXCLUDED.user_id,
         token = NULL,
         token_encrypted = EXCLUDED.token_encrypted,
         provider = EXCLUDED.provider,
         platform = EXCLUDED.platform,
         device_id = EXCLUDED.device_id,
         app_version = EXCLUDED.app_version,
         device = EXCLUDED.device,
         enabled = TRUE,
         disabled_at = NULL,
         updated_at = NOW(),
         last_seen_at = NOW()
       RETURNING id, provider, platform, enabled, last_seen_at`,
      [
        req.user.id,
        staged ? staged.ciphertext : encryptPushToken(token, req.user.id),
        staged ? staged.hash : hashPushToken(token),
        provider,
        platform,
        deviceId,
        appVersion,
        JSON.stringify(device),
      ]
    );

    res.json({ success: true, data: rows[0] });
  } catch (err) {
    next(err);
  }
};

exports.unregisterPushToken = async (req, res, next) => {
  try {
    const token = normalizeString(req.body.token, 4096);
    if (!token) {
      throw new AppError('Push token is required', 400, 'validation_failed', {
        token: 'Required',
      });
    }

    if (strictPush.strict) {
      await pool.query(
        `UPDATE mobile_push_tokens SET enabled = FALSE, disabled_at = NOW(), updated_at = NOW()
         WHERE user_id = $1 AND token_hash = $2`,
        [req.user.id, hashPushToken(token)]
      );
    } else {
    await pool.query(
      `UPDATE mobile_push_tokens
       SET enabled = FALSE, disabled_at = NOW(), updated_at = NOW()
       WHERE user_id = $1 AND (token_hash = $2 OR token = $3)`,
      [req.user.id, hashPushToken(token), token]
    );
    }

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
};

exports.uploadHelperGallery = async (req, res, next) => {
  let key = null;
  try {
    if (!isHelperActor(req)) {
      throw new AppError('Helper access required', 403, 'forbidden');
    }
    if (!req.file) {
      throw new AppError('Gallery image is required', 400, 'validation_failed', {
        file: 'Required',
      });
    }

    const caption = normalizeString(req.body.caption, 200);
    const { rows: [countRow] } = await pool.query(
      'SELECT COUNT(*)::int AS count FROM helper_gallery WHERE user_id=$1', [req.user.id]);
    if (countRow.count >= GALLERY_MAX_PHOTOS) {
      throw new AppError(`Gallery is full (max ${GALLERY_MAX_PHOTOS} photos)`, 409, 'gallery_full');
    }
    key = await uploadFile(
      req.file.buffer,
      `helper-gallery/${req.user.id}`,
      req.file.originalname,
      req.file.mimetype
    );
    if (!key) {
      throw new AppError('File storage is not configured', 503, 'storage_not_configured');
    }

    const url = getPublicUrl(key);
    const { rows } = await pool.query(
      `INSERT INTO helper_gallery (user_id, url, caption, sort_order)
       SELECT $1, $2, $3, 0
        WHERE (SELECT COUNT(*) FROM helper_gallery WHERE user_id=$1) < $4
       RETURNING id, user_id, url, caption, sort_order, created_at`,
      [req.user.id, url, caption, GALLERY_MAX_PHOTOS]
    );
    if (!rows[0]) {
      throw new AppError(`Gallery is full (max ${GALLERY_MAX_PHOTOS} photos)`, 409, 'gallery_full');
    }

    // The gallery row now owns the object. Do not delete it if a later
    // response serialization step or middleware reports an error.
    key = null;
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    if (key) {
      await deleteFile(key).catch((cleanupError) => logger.warn('Failed to remove orphaned helper gallery upload', {
        key,
        error: cleanupError.message,
      }));
    }
    next(err);
  }
};
