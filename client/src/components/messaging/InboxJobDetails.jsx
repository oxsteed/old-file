import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { BadgeCheck, CalendarDays, CreditCard, MapPin, Star } from 'lucide-react';
import { fetchHelperPricing, fetchHelperProfile } from '../../api/helpers';
import { deriveCustomerHero, formatOrderTotal, latestQuote } from './msgThreadHero';
import { pickPayableQuote } from './msgThreadHelpers';

// The heading and contact card share the same public profile request. If a
// profile is private or unavailable, keep the conversation-provided identity.
function usePublicHelper(id) {
  return useQuery({
    queryKey: ['inbox-helper', id],
    queryFn: ({ signal }) => fetchHelperProfile(id, signal),
    enabled: Boolean(id),
    retry: false,
    staleTime: 60000,
  }).data?.helper;
}

export function InboxIdentity({ helperId, verified, business }) {
  const { t } = useTranslation();
  const helper = usePublicHelper(helperId);
  const location = [helper?.city, helper?.state].filter(Boolean).join(', ');
  const parts = [
    verified && t(helperId ? 'msgShell.inbox.verifiedHelper' : 'msgTrust.verifiedBadge'),
    helper?.categories?.slice(0, 2).join(' & ') || business,
    location,
  ].filter(Boolean);
  return parts.length ? <p className="inbox-identity">{parts.join(' · ')}</p> : null;
}

export function InboxContact({ contact, isCustomer }) {
  const { t, i18n } = useTranslation();
  const id = isCustomer && contact?.userId;
  const helper = usePublicHelper(id);
  const { data: pricing } = useQuery({
    queryKey: ['inbox-pricing', id],
    queryFn: ({ signal }) => fetchHelperPricing(id, signal),
    enabled: Boolean(helper),
    retry: false,
    staleTime: 60000,
  });
  const name = contact?.name || t('msgMoney.panel.unknownContact');
  const trade = helper?.categories?.slice(0, 2).join(' · ') || contact?.businessName;
  const rate = pricing && !pricing.contactForPricing && pricing.hourlyRateMin > 0 && /^[a-z]{3}$/i.test(pricing.rateCurrency)
    ? [pricing.hourlyRateMin, pricing.hourlyRateMax].filter((amount, index) => !index || amount > pricing.hourlyRateMin)
      .map((amount) => new Intl.NumberFormat(i18n.language, {
        style: 'currency', currency: pricing.rateCurrency, minimumFractionDigits: 0,
      }).format(amount)).join('–')
    : '';
  return (
    <section className="inbox-contact">
      <div>
        {helper?.avatar ? <img src={helper.avatar} alt="" /> : <span className="messages-avatar" aria-hidden>{name[0]}</span>}
        <div>
          {id ? <Link to={`/helpers/${id}`}>{name}</Link> : <strong>{name}</strong>}
          {helper?.reviewCount > 0 && <div className="inbox-rating">
            <span aria-label={String(helper.rating)}>
              {[1, 2, 3, 4, 5].map((n) => <Star key={n} size={12} fill={n <= Math.round(helper.rating) ? 'currentColor' : 'none'} aria-hidden />)}
            </span>
            {t('msgShell.inbox.reviews', { total: helper.reviewCount })}
          </div>}
        </div>
        {contact?.verified && <span className="inbox-verified"><BadgeCheck size={12} aria-hidden />{t('msgTrust.verifiedBadge')}</span>}
      </div>
      {(trade || rate) && <div><span>{trade}</span>{rate && <strong>{t('msgShell.inbox.hour', { rate })}</strong>}</div>}
    </section>
  );
}

export function InboxJobDetails({ data, archived, openSection, onJobAction }) {
  const { t, i18n } = useTranslation();
  const { booking, job, isCustomer, unpaidPaymentRequest, quotes } = data;
  const quote = latestQuote(data);
  const canPay = pickPayableQuote({ isCustomer, unpaidPaymentRequest, quotes });
  const canEdit = isCustomer && deriveCustomerHero({ money: data })?.canReschedule;
  const date = booking?.date && new Date(`${booking.date}T${booking.start || '00:00:00'}`);
  return (
    <section className="msg-inbox-job-summary" aria-label={t('jobDetail.details')}>
      <Link to={`/jobs/${job.id}`}>{job.title} · #{String(job.id).split('-')[0]}</Link>
      {date && !Number.isNaN(+date) && <p><CalendarDays size={14} aria-hidden />
        {date.toLocaleDateString(i18n.language, { dateStyle: 'medium' })}
        {booking.start && ` · ${date.toLocaleTimeString(i18n.language, { timeStyle: 'short' })}`}
      </p>}
      {booking?.serviceLocation && <p><MapPin size={14} aria-hidden />{booking.serviceLocation}</p>}
      {quote && <p className="inbox-estimate"><CreditCard size={14} aria-hidden />
        {t('msgShell.inbox.estimate', { amount: formatOrderTotal(quote.totalCents, quote.currency, i18n.language) })}
      </p>}
      <div className="inbox-booking-actions">
        {quote && <button type="button" onClick={() => openSection('quoteHistory')} data-track-private>{t('msgShell.inbox.quote')}</button>}
        {!archived && canEdit && <button type="button" onClick={() => onJobAction('changeTime')} data-track-private>{t('msgShell.inbox.modify')}</button>}
        {!archived && isCustomer && (canPay || unpaidPaymentRequest) && (
          <button type="button" className="inbox-pay" onClick={() => onJobAction('pay')} data-track-private>{t('msgShell.inbox.pay')}</button>
        )}
        {!archived && data.tipEligible && <button type="button" className="inbox-pay" onClick={() => openSection('tip')} data-track-private>{t('msgMoney.tip.add')}</button>}
      </div>
    </section>
  );
}
