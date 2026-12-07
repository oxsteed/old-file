// Pure helpers for the public helper profile redesign (collapsed single-open
// accordion, one-line section summaries, honest empty states).
//
// No React, no network, no DOM: every summary helper takes the i18next `t`
// function (and a locale where it formats a time or date) so unit tests can
// pass stubs. The availability summary mirrors AvailabilitySection's headline
// logic, except the paused-helper branch uses the mockup's plain wording
// ("Not available right now") instead of the section banner's
// "Currently unavailable".

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** First sentence of a bio, or the whole text when it has no sentence end. */
export function firstSentence(text) {
  if (!text) return '';
  const trimmed = String(text).trim();
  if (!trimmed) return '';
  const match = trimmed.match(/^[^.!?]+[.!?]/);
  return (match ? match[0] : trimmed).trim();
}

/** "Austin, TX" or "" when the profile has no public place. */
export function placeLabel(location) {
  if (!location) return '';
  return [location.city, location.state].filter(Boolean).join(', ');
}

/** "10 mi" / "10 km" or "" when no radius is listed. */
export function radiusLabel(location) {
  if (!location || !location.serviceRadius) return '';
  const unit = location.radiusUnit === 'km' ? 'km' : 'mi';
  return `${location.serviceRadius} ${unit}`;
}

/** Minutes since midnight (UTC) rendered as a locale time, e.g. "9:00 AM". */
export function formatMinutesLocal(mins, locale) {
  const d = new Date();
  d.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

/** Whole-currency amount, e.g. "$35". Returns null for a zero/quote price. */
export function formatAmount(price, currency = 'USD', locale) {
  if (!price || price <= 0) return null;
  return new Intl.NumberFormat(locale || undefined, {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(price);
}

/** Cheapest service with a real price (price > 0 and not a quote). */
export function cheapestPricedService(services) {
  const priced = (services || []).filter(
    (s) => s && typeof s.price === 'number' && s.price > 0 && s.priceUnit !== 'quote',
  );
  if (!priced.length) return null;
  return priced.reduce((min, s) => (s.price < min.price ? s : min), priced[0]);
}

/**
 * Price line for the booking rail and the mobile bar: "From $65/hr" for the
 * cheapest priced service, or "Contact for pricing" with an "Ask for a
 * quote" subline when nothing is priced.
 */
export function priceLineForServices(services, t, locale) {
  const cheapest = cheapestPricedService(services);
  if (!cheapest) {
    return {
      main: t('helperProfile.redesign.rail.contactForPricing'),
      sub: t('helperProfile.redesign.rail.askForQuote'),
    };
  }
  const amount = formatAmount(cheapest.price, 'USD', locale) ?? '';
  let main = t('helperProfile.cta.startingAtPrice', { amount });
  if (cheapest.priceUnit === 'hour') main += t('helperProfile.cta.perHour');
  if (cheapest.priceUnit === 'flat') main += ` ${t('helperProfile.cta.flatRate')}`;
  return { main, sub: null };
}

// ── Section summaries ───────────────────────────────────────────────────────

export function computeAboutSummary(helper, t) {
  const bio = helper?.bio?.trim();
  if (bio) return firstSentence(bio);
  return t('helperProfile.redesign.about.emptySummary');
}

export function computeServicesSummary(services, t, locale) {
  const list = services || [];
  if (list.length === 0) return t('helperProfile.redesign.services.none');
  const cheapest = cheapestPricedService(list);
  if (!cheapest) return t('helperProfile.redesign.services.count', { count: list.length });
  const price = formatAmount(cheapest.price, 'USD', locale);
  return t('helperProfile.redesign.services.summary', { count: list.length, price });
}

export function computeAvailabilitySummary(availability, t, locale) {
  if (!availability) return t('helperProfile.redesign.availability.notAvailable');
  // Item 160: the helper toggled themselves off. The template may still show
  // open hours today, but the summary must not say "Open now".
  if (availability.isAvailableNow === false) {
    return t('helperProfile.redesign.availability.notAvailable');
  }
  const summary = availability.summary || {};
  const days = availability.days || [];
  if (summary.state === 'open-now') {
    return summary.openUntilMin != null
      ? t('helperProfile.availability.statusOpenNowUntil', {
          time: formatMinutesLocal(summary.openUntilMin, locale),
        })
      : t('helperProfile.availability.statusOpenNow');
  }
  if (summary.state === 'opens-today') {
    return summary.opensAtMin != null
      ? t('helperProfile.availability.statusOpensToday', {
          time: formatMinutesLocal(summary.opensAtMin, locale),
        })
      : t('helperProfile.availability.statusOpenNow');
  }
  if (summary.state === 'opens-on' && summary.date) {
    const d = new Date(`${summary.date}T12:00:00`);
    return t('helperProfile.availability.statusNextAvailable', {
      date: d.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' }),
    });
  }
  if (summary.state === 'none') {
    return days.some((d) => d.status === 'blocked')
      ? t('helperProfile.availability.statusTimeOff')
      : t('helperProfile.availability.statusFullyBooked');
  }
  return t('helperProfile.availability.statusNoSchedule');
}

/** Snapshot path (admin customer-view preview): headline from the hours grid. */
export function computeAvailabilitySummaryFromHours(hours, t) {
  const list = hours || [];
  if (list.length === 0) return t('helperProfile.redesign.availability.notAvailable');
  const todayName = DAY_NAMES[new Date().getDay()];
  const todayEntry = list.find((h) => h.day === todayName);
  if (todayEntry && !todayEntry.closed) {
    return t('helperProfile.hours.openToday', { open: todayEntry.open, close: todayEntry.close });
  }
  return t('helperProfile.hours.closedToday');
}

export function computeLocationSummary(location, t) {
  const place = placeLabel(location);
  const radius = radiusLabel(location);
  if (place && radius) return `${place} · ${radius}`;
  if (place) return place;
  // No public place: the radius alone does not make the location listed
  // (the hero's Service radius stat already carries it).
  return t('helperProfile.redesign.location.notListed');
}

export function computeGallerySummary(gallery, t) {
  const count = (gallery || []).length;
  if (count === 0) return t('helperProfile.redesign.gallery.none');
  return t('helperProfile.redesign.gallery.count', { count });
}

export function computeTrustSummary(helper, t) {
  const bits = [
    helper?.verified
      ? t('helperProfile.redesign.trust.idVerified')
      : t('helperProfile.redesign.trust.idNotVerified'),
  ];
  if ((helper?.licenses || []).length > 0) bits.push(t('helperProfile.redesign.trust.licensed'));
  if ((helper?.insurance || []).length > 0) bits.push(t('helperProfile.redesign.trust.insured'));
  if ((helper?.jobsCompleted || 0) > 0) {
    bits.push(t('helperProfile.header.jobsDone', { count: helper.jobsCompleted }));
  }
  return bits.join(' · ');
}

export function computeSkillsSummary(helper, t) {
  const count = (helper?.skills?.length || 0) + (helper?.skillBadges?.length || 0);
  if (count === 0) return t('helperProfile.redesign.skills.none');
  return t('helperProfile.redesign.skills.count', { count });
}

export function computeReviewsSummary(helper, t) {
  const count = helper?.reviewCount || 0;
  if (count === 0) return t('helperProfile.header.noReviewsYet');
  return t('helperProfile.redesign.reviews.summary', {
    rating: (helper?.rating || 0).toFixed(1),
    count,
  });
}

export function computeReliabilitySummary(helper, t) {
  const jobs = helper?.jobsCompleted || 0;
  if (jobs === 0) return t('helperProfile.redesign.reliability.none');
  const parts = [];
  if (typeof helper?.completionRate === 'number') {
    parts.push(t('helperProfile.trust.completionRate', { rate: helper.completionRate }));
  }
  if (typeof helper?.responseRate === 'number') {
    parts.push(t('helperProfile.redesign.stats.replyRate', { rate: helper.responseRate }));
  }
  return parts.length ? parts.join(' · ') : t('helperProfile.redesign.reliability.none');
}

export function computeFaqSummary(faqs, t) {
  const count = (faqs || []).length;
  if (count === 0) return t('helperProfile.redesign.faqs.none');
  return t('helperProfile.redesign.faqs.count', { count });
}

export function computePoliciesSummary(policies, t) {
  return t('helperProfile.redesign.policies.count', { count: (policies || []).length });
}
