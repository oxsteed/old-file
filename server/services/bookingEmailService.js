const emailService = require('./emailService');
const logger = require('../utils/logger');
const { tNotif } = require('../utils/i18n');
const { absoluteUrl } = require('../utils/publicSiteUrl');
const { renderOxSteedEmail } = require('../utils/emailTemplate');

const ALLOWED_LANGS = new Set(['en', 'es', 'fr', 'ht', 'ar']);
const DEFAULT_LANGUAGE = 'en';

const LABELS = {
  hi: {
    en: 'Hi',
    fr: 'Bonjour',
    es: 'Hola',
    ht: 'Bonjou',
    ar: 'مرحبًا',
  },
  details: {
    en: 'Booking Details',
    fr: 'Détails de la réservation',
    es: 'Detalles de la reserva',
    ht: 'Detay rezèvasyon an',
    ar: 'تفاصيل الحجز',
  },
  tool: {
    en: 'Tool',
    fr: 'Outil',
    es: 'Herramienta',
    ht: 'Zouti',
    ar: 'الأداة',
  },
  fromDate: {
    en: 'From',
    fr: 'Du',
    es: 'Desde',
    ht: 'Soti',
    ar: 'من',
  },
  toDate: {
    en: 'To',
    fr: 'Au',
    es: 'Hasta',
    ht: 'Jiska',
    ar: 'إلى',
  },
  totalPrice: {
    en: 'Total Price',
    fr: 'Prix total',
    es: 'Precio total',
    ht: 'Pri total',
    ar: 'السعر الإجمالي',
  },
  renter: {
    en: 'Renter',
    fr: 'Locataire',
    es: 'Arrendatario',
    ht: 'Moun k ap lwe a',
    ar: 'المستأجر',
  },
  myBookings: {
    en: 'My Bookings',
    fr: 'Mes réservations',
    es: 'Mis reservas',
    ht: 'Randevou mwen yo',
    ar: 'حجوزاتي',
  },
  toolRentals: {
    en: 'our marketplace',
    fr: 'notre marketplace',
    es: 'nuestro marketplace',
    ht: 'mache nou an',
    ar: 'سوقنا',
  },
  reference: {
    en: 'Reference',
    fr: 'Référence',
    es: 'Referencia',
    ht: 'Referans',
    ar: 'المرجع',
  },
  amountRecorded: {
    en: 'Amount recorded',
    fr: 'Montant enregistré',
    es: 'Monto registrado',
    ht: 'Montan ki anrejistre',
    ar: 'المبلغ المسجل',
  },
  bestRegards: {
    en: 'Best regards',
    fr: 'Cordialement',
    es: 'Saludos',
    ht: 'Pi bon salitasyon',
    ar: 'مع أطيب التحيات',
  },
  oxTeam: {
    en: 'OxSteed Team',
    fr: 'L\'équipe OxSteed',
    es: 'Equipo OxSteed',
    ht: 'Ekip OxSteed',
    ar: 'فريق OxSteed',
  },
};

function normalizeLanguage(value) {
  const code = String(value || DEFAULT_LANGUAGE)
    .split(',')[0]
    .trim()
    .split(/[-_]/)[0]
    .toLowerCase();
  return ALLOWED_LANGS.has(code) ? code : DEFAULT_LANGUAGE;
}

function localizeLabel(key, languageCode) {
  const language = normalizeLanguage(languageCode);
  return LABELS[key]?.[language] || LABELS[key]?.[DEFAULT_LANGUAGE] || '';
}

function resolveLanguage(input) {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object') return input.preferred_language;
  return DEFAULT_LANGUAGE;
}

// Dec 2 audit batch (C7) + D-2722: translateBody vars are passed RAW;
// the branded renderer escapes exactly once at the HTML boundary.
// Subjects are plain text and are never escaped.

function interpolate(template, vars = {}) {
  return String(template || '').replace(/%\{([^}]+)\}/g, (_, token) => {
    const value = vars[token];
    return value === undefined ? '' : String(value);
  });
}

function formatDate(d, languageCode = DEFAULT_LANGUAGE) {
  if (!d) return '';
  try {
    const locale = normalizeLanguage(languageCode) === 'ar' ? 'ar' : normalizeLanguage(languageCode);
    return new Date(d).toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return String(d);
  }
}

function formatMoney(value) {
  return Number(value).toFixed(2);
}

function translateTitle(type, languageCode, vars = {}) {
  const translation = tNotif(type, languageCode);
  return interpolate(translation.title, vars);
}

function translateBody(type, languageCode, vars = {}) {
  const translation = tNotif(type, languageCode);
  return interpolate(translation.body, vars);
}

// D-2722: every booking mail renders through the shared branded
// layout with real detail rows and one CTA; subjects and localized
// body copy are unchanged, and a plain-text part now ships too.
async function sendBookingEmail({ to, subject, title, language, firstName, body, details, cta }) {
  const rendered = renderOxSteedEmail({
    language,
    title,
    intro: `${localizeLabel('hi', language)} ${firstName || ''},\n\n${body}`,
    details,
    cta,
    footerText: `${localizeLabel('bestRegards', language)}, ${localizeLabel('oxTeam', language)}`,
  });
  return emailService.send({
    to,
    subject,
    html: rendered.html,
    text: rendered.text,
    language,
  });
}

function bookingDetails(language, tool, startDate, endDate, totalPrice, extra = []) {
  return [
    { label: localizeLabel('tool', language), value: tool.name },
    { label: localizeLabel('fromDate', language), value: startDate },
    { label: localizeLabel('toDate', language), value: endDate },
    { label: localizeLabel('totalPrice', language), value: `$${totalPrice}` },
    ...extra,
  ];
}

function myBookingsCta(language) {
  return { label: localizeLabel('myBookings', language), url: absoluteUrl('/my-bookings') };
}

async function sendBookingConfirmation(booking, tool, customer, owner) {
  try {
    const customerLanguage = normalizeLanguage(customer && customer.preferred_language);
    const ownerLanguage = normalizeLanguage(owner && owner.preferred_language);
    const totalPrice = `${formatMoney(booking.total_price)}`;

    await sendBookingEmail({
      to: customer.email,
      subject: `${translateTitle('booking_confirmation', customerLanguage)} - ${tool.name}`,
      title: translateTitle('booking_confirmation', customerLanguage, { toolName: tool.name }),
      language: customerLanguage,
      firstName: customer.first_name,
      body: translateBody('booking_confirmation', customerLanguage, {
        firstName: customer.first_name,
        toolName: tool.name,
        startDate: formatDate(booking.start_date, customerLanguage),
        endDate: formatDate(booking.end_date, customerLanguage),
        totalPrice,
      }),
      details: bookingDetails(customerLanguage, tool,
        formatDate(booking.start_date, customerLanguage),
        formatDate(booking.end_date, customerLanguage), totalPrice),
      cta: myBookingsCta(customerLanguage),
    });

    await sendBookingEmail({
      to: owner.email,
      subject: `${translateTitle('booking_request_new', ownerLanguage)} - ${tool.name}`,
      title: translateTitle('booking_request_new', ownerLanguage, { toolName: tool.name }),
      language: ownerLanguage,
      firstName: owner.first_name,
      body: translateBody('booking_request_new', ownerLanguage, {
        customerName: `${customer.first_name} ${customer.last_name || ''}`.trim() || customer.first_name,
        toolName: tool.name,
        startDate: formatDate(booking.start_date, ownerLanguage),
        endDate: formatDate(booking.end_date, ownerLanguage),
        totalPrice,
      }),
      details: [
        { label: localizeLabel('tool', ownerLanguage), value: tool.name },
        { label: localizeLabel('renter', ownerLanguage), value: `${customer.first_name} ${customer.last_name || ''}`.trim() },
        { label: localizeLabel('fromDate', ownerLanguage), value: formatDate(booking.start_date, ownerLanguage) },
        { label: localizeLabel('toDate', ownerLanguage), value: formatDate(booking.end_date, ownerLanguage) },
        { label: localizeLabel('totalPrice', ownerLanguage), value: `$${totalPrice}` },
      ],
      cta: myBookingsCta(ownerLanguage),
    });

    logger.info('Booking confirmation emails sent', {
      bookingId: booking.id,
      toolId: tool.id,
    });
  } catch (err) {
    logger.error('Failed to send booking confirmation emails', { err });
  }
}

async function sendBookingApproved(booking, tool, customer, ownerLanguage = DEFAULT_LANGUAGE) {
  try {
    const language = normalizeLanguage(resolveLanguage(customer) || resolveLanguage(ownerLanguage));
    const startDate = formatDate(booking.start_date, language);
    const endDate = formatDate(booking.end_date, language);
    const totalPrice = `${formatMoney(booking.total_price)}`;
    const body = translateBody('booking_approved', language, {
      toolName: tool.name,
      firstName: customer.first_name,
      startDate,
      endDate,
      totalPrice,
    });

    await sendBookingEmail({
      to: customer.email,
      subject: `${translateTitle('booking_approved', language)} - ${tool.name}`,
      title: translateTitle('booking_approved', language, { toolName: tool.name }),
      language,
      firstName: customer.first_name,
      body: body || `Great news! Your booking for ${tool.name} has been approved.`,
      details: bookingDetails(language, tool, startDate, endDate, totalPrice),
      cta: myBookingsCta(language),
    });

    logger.info('Booking approved email sent', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send booking approved email', { err });
  }
}

async function sendBookingDeclined(booking, tool, customer, ownerLanguage = DEFAULT_LANGUAGE) {
  try {
    const language = normalizeLanguage(resolveLanguage(customer) || resolveLanguage(ownerLanguage));
    const body = translateBody('booking_declined', language, {
      toolName: tool.name,
      firstName: customer.first_name,
    }) || `Unfortunately, your booking request for ${tool.name} has been declined.`;

    await sendBookingEmail({
      to: customer.email,
      subject: `${translateTitle('booking_declined', language)} - ${tool.name}`,
      title: translateTitle('booking_declined', language, { toolName: tool.name }),
      language,
      firstName: customer.first_name,
      body,
      cta: { label: localizeLabel('toolRentals', language), url: absoluteUrl('/tool-rentals') },
    });

    logger.info('Booking declined email sent', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send booking declined email', { err });
  }
}

// G11-A1/A3 (D-603): the renter recorded payment proof. The owner is told
// there is a proof waiting, with the reference and amount, so they can
// confirm receipt. The booking stays invoice_sent until they do.
async function sendPaymentProofReceived(booking, tool, owner, proof) {
  try {
    const language = normalizeLanguage(resolveLanguage(owner));
    const startDate = formatDate(booking.start_date, language);
    const endDate = formatDate(booking.end_date, language);
    const totalPrice = `${formatMoney(booking.total_price)}`;

    await sendBookingEmail({
      to: owner.email,
      subject: `${translateTitle('tool_rental_payment_proof_submitted', language)} - ${tool.name}`,
      title: translateTitle('tool_rental_payment_proof_submitted', language, { toolName: tool.name }),
      language,
      firstName: owner.first_name,
      body: translateBody('tool_rental_payment_proof_submitted', language, {
        toolName: tool.name,
        firstName: owner.first_name,
        startDate,
        endDate,
        totalPrice,
      }),
      details: bookingDetails(language, tool, startDate, endDate, totalPrice, [
        { label: localizeLabel('reference', language), value: proof?.reference || '' },
        { label: localizeLabel('amountRecorded', language), value: `$${formatMoney(proof?.amount)}` },
      ]),
      cta: myBookingsCta(language),
    });

    logger.info('Rental payment proof email sent', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send rental payment proof email', { err });
  }
}

// G11-A1/A3 (D-603): the owner confirmed receipt. The renter is told the
// booking is paid and pickup can proceed.
async function sendPaymentConfirmed(booking, tool, customer) {
  try {
    const language = normalizeLanguage(resolveLanguage(customer));
    const startDate = formatDate(booking.start_date, language);
    const endDate = formatDate(booking.end_date, language);
    const totalPrice = `${formatMoney(booking.total_price)}`;

    await sendBookingEmail({
      to: customer.email,
      subject: `${translateTitle('tool_rental_payment_confirmed', language)} - ${tool.name}`,
      title: translateTitle('tool_rental_payment_confirmed', language, { toolName: tool.name }),
      language,
      firstName: customer.first_name,
      body: translateBody('tool_rental_payment_confirmed', language, {
        toolName: tool.name,
        firstName: customer.first_name,
        startDate,
        endDate,
        totalPrice,
      }),
      details: bookingDetails(language, tool, startDate, endDate, totalPrice),
      cta: myBookingsCta(language),
    });

    logger.info('Rental payment confirmed email sent', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send rental payment confirmed email', { err });
  }
}

// G11-A5 (D-609): the owner confirmed receipt. The owner gets a
// confirmation record of their own: booking paid, deposit held.
async function sendPaymentConfirmedToOwner(booking, tool, owner) {
  try {
    const language = normalizeLanguage(resolveLanguage(owner));
    const startDate = formatDate(booking.start_date, language);
    const endDate = formatDate(booking.end_date, language);
    const totalPrice = `${formatMoney(booking.total_price)}`;

    await sendBookingEmail({
      to: owner.email,
      subject: `${translateTitle('tool_rental_payment_confirmed_owner', language)} - ${tool.name}`,
      title: translateTitle('tool_rental_payment_confirmed_owner', language, { toolName: tool.name }),
      language,
      firstName: owner.first_name,
      body: translateBody('tool_rental_payment_confirmed_owner', language, {
        toolName: tool.name,
        firstName: owner.first_name,
        startDate,
        endDate,
        totalPrice,
      }),
      details: bookingDetails(language, tool, startDate, endDate, totalPrice),
      cta: myBookingsCta(language),
    });

    logger.info('Rental payment confirmed email sent to owner', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send rental payment confirmed email to owner', { err });
  }
}

// G11-A5 (D-609): the renter cancelled. The owner is told the booking
// is cancelled; the renter already gets sendBookingDeclined.
async function sendBookingCancelledToOwner(booking, tool, owner) {
  try {
    const language = normalizeLanguage(resolveLanguage(owner));
    const startDate = formatDate(booking.start_date, language);
    const endDate = formatDate(booking.end_date, language);
    const totalPrice = `${formatMoney(booking.total_price)}`;

    await sendBookingEmail({
      to: owner.email,
      subject: `${translateTitle('tool_rental_booking_cancelled', language)} - ${tool.name}`,
      title: translateTitle('tool_rental_booking_cancelled', language, { toolName: tool.name }),
      language,
      firstName: owner.first_name,
      body: translateBody('tool_rental_booking_cancelled', language, {
        toolName: tool.name,
        firstName: owner.first_name,
        startDate,
        endDate,
        totalPrice,
      }),
      details: bookingDetails(language, tool, startDate, endDate, totalPrice),
      cta: myBookingsCta(language),
    });

    logger.info('Rental booking cancelled email sent to owner', { bookingId: booking.id });
  } catch (err) {
    logger.error('Failed to send rental booking cancelled email to owner', { err });
  }
}

module.exports = {
  sendBookingConfirmation,
  sendBookingApproved,
  sendBookingDeclined,
  sendPaymentProofReceived,
  sendPaymentConfirmed,
  sendBookingCancelledToOwner,
  sendPaymentConfirmedToOwner,
};
