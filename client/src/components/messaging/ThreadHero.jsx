import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Briefcase, ChevronDown, ChevronUp, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import BookingTimeline from './BookingTimeline';
import {
  HELPER_QUOTE_STEPS,
  deriveBusinessHero,
  deriveCustomerHero,
  deriveHelperHero,
  deriveNoJobHero,
  hasJobContext,
  latestQuote,
  formatOrderTotal,
  isBookingToday,
  relativeDayKey,
  resolveBusinessStatusKey,
  resolveFulfillmentKey,
  resolveOrderStatusKey,
  resolvePaymentStatusKey,
  resolveQuoteStatusKey,
} from './msgThreadHero';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import './MsgMoney.css';

const NO_JOB_HERO_COLLAPSED_KEY = 'oxs:msg-nojob-hero-collapsed';

function readNoJobHeroCollapsed() {
  try {
    return window.localStorage.getItem(NO_JOB_HERO_COLLAPSED_KEY) !== '0';
  } catch {
    return true;
  }
}

/** '09:00:00' -> '09:00'; anything else passes through unchanged. */
function formatTimeOfDay(value) {
  const text = String(value || '');
  return /^\d{2}:\d{2}/.test(text) ? text.slice(0, 5) : text;
}

function formatHeroDate(value, locale) {
  const text = String(value || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
  const parsed = new Date(`${text}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toLocaleDateString(locale || 'en', { weekday: 'short', month: 'short', day: 'numeric' });
}

/**
 * v2 slice 4: the persona thread hero. The work is the page, the chat is
 * inside it: the customer hero is the job (timeline, arrival, amount, Pay,
 * Reschedule), the helper hero is the quote pipeline with a today strip,
 * the business hero is the ticket from real conversation fields, and a
 * thread with no job collapses to the no-job state instead of $0.00s.
 * Every fact comes from the money-context payload or the business
 * conversation; nothing is invented.
 */
export default function ThreadHero({
  inbox = false,
  persona,
  money,
  headerPay,
  businessMeta,
  otherName,
  jobTitle,
  onPay,
  onReschedule,
  onProposeTime,
  onSendQuote,
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  // The no-job banner is informational chrome over the thread: once a
  // user knows what it says it should fold away and stay folded
  // (Emile, 2026-12-25). The preference is per device, like the list
  // legal footer's expanded state.
  const [noJobCollapsed, setNoJobCollapsed] = useState(readNoJobHeroCollapsed);
  const toggleNoJobCollapsed = () => {
    setNoJobCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(NO_JOB_HERO_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Storage unavailable: the toggle still works for the session.
      }
      return next;
    });
  };

  if (persona === 'business') {
    const hero = deriveBusinessHero({ businessMeta, otherName, jobTitle });
    if (!hero) return null;
    const statusKey = resolveBusinessStatusKey(hero.status);
    return (
      <section className="msg-thread-hero" aria-label={t('msgMoney.hero.businessKicker')}>
        <p className="msg-thread-hero__kicker">{t('msgMoney.hero.businessKicker')}</p>
        {hero.subject ? <h2 className="msg-thread-hero__title">{hero.subject}</h2> : null}
        <dl className="msg-thread-hero__ticket">
          {hero.customer ? (
            <div>
              <dt>{t('msgMoney.hero.businessCustomer')}</dt>
              <dd>{hero.customer}</dd>
            </div>
          ) : null}
          {statusKey ? (
            <div>
              <dt>{t('msgMoney.panel.bookingStatus')}</dt>
              <dd>{t(statusKey)}</dd>
            </div>
          ) : hero.status ? (
            <div>
              <dt>{t('msgMoney.panel.bookingStatus')}</dt>
              <dd>{hero.status}</dd>
            </div>
          ) : null}
          {hero.type ? (
            <div>
              <dt>{t('msgMoney.hero.businessType')}</dt>
              <dd>{hero.type === 'team' ? t('msgMoney.hero.businessTypeTeam') : t('msgMoney.hero.businessTypeCustomer')}</dd>
            </div>
          ) : null}
          {hero.assignedName ? (
            <div>
              <dt>{t('msgMoney.hero.orderRail.assigned')}</dt>
              <dd>{hero.assignedName}</dd>
            </div>
          ) : null}
        </dl>
        {hero.orderRail?.state === 'multiple' ? (
          <p className="msg-thread-hero__line">{t('msgMoney.hero.orderRail.multiple')}</p>
        ) : null}
        {hero.orderRail?.state === 'single' && hero.orderRail.order ? (
          <div className="msg-order-rail" aria-label={t('msgMoney.hero.orderRail.title')}>
            <p className="msg-order-rail__title">
              {t('msgMoney.hero.orderRail.title')}
              {hero.orderRail.order.queueNumber != null
                ? ` · ${t('msgMoney.hero.orderRail.queue', { number: hero.orderRail.order.queueNumber })}`
                : ''}
            </p>
            <dl className="msg-thread-hero__ticket">
              {resolveOrderStatusKey(hero.orderRail.order.status) ? (
                <div>
                  <dt>{t('msgMoney.panel.bookingStatus')}</dt>
                  <dd>{t(resolveOrderStatusKey(hero.orderRail.order.status))}</dd>
                </div>
              ) : null}
              {resolveFulfillmentKey(hero.orderRail.order.fulfillmentType) ? (
                <div>
                  <dt>{t('msgMoney.hero.orderRail.fulfillmentLabel')}</dt>
                  <dd>{t(resolveFulfillmentKey(hero.orderRail.order.fulfillmentType))}</dd>
                </div>
              ) : null}
              {resolvePaymentStatusKey(hero.orderRail.order.paymentStatus) ? (
                <div>
                  <dt>{t('msgMoney.hero.orderRail.paymentLabel')}</dt>
                  <dd>{t(resolvePaymentStatusKey(hero.orderRail.order.paymentStatus))}</dd>
                </div>
              ) : null}
              {hero.orderRail.order.pickupCodeState ? (
                <div>
                  <dt>{t('msgMoney.hero.orderRail.pickupCodeLabel')}</dt>
                  <dd>
                    {hero.orderRail.order.pickupCodeState === 'verified'
                      ? t('msgMoney.hero.orderRail.pickupCodeVerified')
                      : t('msgMoney.hero.orderRail.pickupCodePending')}
                  </dd>
                </div>
              ) : null}
              {hero.orderRail.order.promisedAt
                && !Number.isNaN(new Date(hero.orderRail.order.promisedAt).getTime()) ? (
                <div>
                  <dt>{t('msgMoney.hero.orderRail.promisedLabel')}</dt>
                  <dd>
                    {new Date(hero.orderRail.order.promisedAt).toLocaleString(locale || 'en', {
                      month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                    })}
                  </dd>
                </div>
              ) : null}
              {formatOrderTotal(hero.orderRail.order.totalCents, hero.orderRail.order.currencyCode, locale) ? (
                <div>
                  <dt>{t('msgMoney.hero.orderRail.total')}</dt>
                  <dd>
                    {formatOrderTotal(hero.orderRail.order.totalCents, hero.orderRail.order.currencyCode, locale)}
                  </dd>
                </div>
              ) : null}
            </dl>
            {hero.orderRail.order.items?.length ? (
              <ul className="msg-order-rail__items">
                {hero.orderRail.order.items.map((item, index) => (
                  <li key={`${item.name}-${index}`}>
                    <span>{`${item.quantity} × ${item.name}`}</span>
                    {formatOrderTotal(item.lineTotalCents, hero.orderRail.order.currencyCode, locale) ? (
                      <span>
                        {formatOrderTotal(item.lineTotalCents, hero.orderRail.order.currencyCode, locale)}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {hero.orderRail.order.itemsTruncated ? (
              <p className="msg-thread-hero__line">{t('msgMoney.hero.orderRail.itemsTruncated')}</p>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  if (!hasJobContext(money)) {
    const noJob = deriveNoJobHero({ persona, canQuote: Boolean(onSendQuote) });
    return (
      <section className={`msg-thread-hero msg-thread-hero--no-job${noJobCollapsed ? ' is-collapsed' : ''}`} aria-label={t('msgMoney.hero.noJobTitle')}>
        <div className="msg-thread-hero__head">
          <p className="msg-thread-hero__kicker"><Briefcase size={17} aria-hidden="true" /><span title={t('msgMoney.hero.noJobTitle')}>{t('msgMoney.hero.noJobTitle')}</span></p>
          <button
            type="button"
            className="msg-thread-hero__toggle"
            aria-expanded={!noJobCollapsed}
            aria-label={noJobCollapsed ? t('msgMoney.hero.expand') : t('msgMoney.hero.collapse')}
            title={noJobCollapsed ? t('msgMoney.hero.expand') : t('msgMoney.hero.collapse')}
            onClick={toggleNoJobCollapsed}
            data-track-private
          >
            {noJobCollapsed ? <ChevronDown size={15} aria-hidden /> : <ChevronUp size={15} aria-hidden />}
          </button>
        </div>
        {!noJobCollapsed ? (
          <p className="msg-thread-hero__line">{t('msgMoney.hero.noJobBody')}</p>
        ) : null}
        {!noJobCollapsed && noJob.canSendQuote ? (
          <div className="msg-thread-hero__actions">
            <button
              type="button"
              className="msg-thread-hero__btn msg-thread-hero__btn--primary"
              onClick={onSendQuote}
              data-track-private
            >
              {t('msgMoney.hero.sendQuote')}
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  if (persona === 'helper') {
    const hero = deriveHelperHero({ money });
    if (!hero) return null;
    const quoteKey = hero.quote ? resolveQuoteStatusKey(hero.quote.status) : null;
    const today = hero.todayBooking && isBookingToday(hero.todayBooking);
    return (
      <>
        {today ? (
          <div className="msg-thread-today-strip" role="status">
            <span className="msg-thread-today-strip__label">{t('msgThread.today')}</span>
            <span>
              {hero.todayBooking.start ? formatTimeOfDay(hero.todayBooking.start) : ''}
              {hero.todayBooking.start && hero.todayBooking.end ? '–' : ''}
              {hero.todayBooking.end ? formatTimeOfDay(hero.todayBooking.end) : ''}
              {hero.todayBooking.serviceName ? ` · ${hero.todayBooking.serviceName}` : ''}
            </span>
          </div>
        ) : null}
        <section className="msg-thread-hero" aria-label={hero.title || t('msgMoney.hero.lead')}>
          <p className="msg-thread-hero__kicker">
            {hero.step === 'lead' ? t('msgMoney.hero.lead') : (quoteKey ? t(quoteKey) : t('msgMoney.hero.lead'))}
          </p>
          {hero.title ? <h2 className="msg-thread-hero__title">{hero.title}</h2> : null}
          {hero.validUntil ? (
            <p className="msg-thread-hero__line">
              {t('msgMoney.panel.quoteValidUntil', { date: formatHeroDate(hero.validUntil, locale) })}
            </p>
          ) : null}
          <ol className="msg-money-timeline" aria-label={t('msgMoney.timeline.label')}>
            {HELPER_QUOTE_STEPS.map((step, index) => {
              const state = index < hero.stepIndex ? 'done' : index === hero.stepIndex ? 'current' : 'upcoming';
              const label = step === 'lead'
                ? t('msgMoney.hero.lead')
                : step === 'paid'
                  ? t('msgMoney.panel.paid')
                  : t(`msgMoney.timeline.${step}`);
              return (
                <li
                  key={step}
                  className={`msg-money-timeline-step is-${state}`}
                  aria-current={state === 'current' ? 'step' : undefined}
                >
                  <span className="msg-money-timeline-dot" aria-hidden />
                  <span className="msg-money-timeline-name">{label}</span>
                </li>
              );
            })}
          </ol>
          <div className="msg-thread-hero__actions">
            {hero.amountCents ? (
              <span className="msg-thread-hero__amount">
                {formatCents(hero.amountCents, locale)}
                {quoteKey ? <small>{` · ${t(quoteKey)}`}</small> : null}
              </span>
            ) : <span className="msg-thread-hero__amount" />}
            {onProposeTime ? (
              <button
                type="button"
                className="msg-thread-hero__btn msg-thread-hero__btn--primary"
                onClick={onProposeTime}
                data-track-private
              >
                {t('msgMoney.hero.proposeTime')}
              </button>
            ) : null}
          </div>
        </section>
      </>
    );
  }

  // Customer hero (default persona).
  const hero = deriveCustomerHero({ money, headerPay });
  if (!hero) return null;
  const booking = hero.booking;
  const dayKey = booking?.date ? relativeDayKey(booking.date) : 'date';
  const datePart = booking?.date
    ? (dayKey === 'today' ? t('msgThread.today') : dayKey === 'tomorrow' ? t('msgMoney.hero.tomorrow') : formatHeroDate(booking.date, locale))
    : '';
  const timePart = booking?.start
    ? `${formatTimeOfDay(booking.start)}${booking.end ? `–${formatTimeOfDay(booking.end)}` : ''}`
    : '';
  if (inbox) {
    const start = booking?.start && new Date(`2000-01-01T${booking.start}`);
    const localTime = start && !Number.isNaN(+start) ? start.toLocaleTimeString(locale, { timeStyle: 'short' }) : timePart;
    const quote = latestQuote(money);
    const summary = [
      [datePart, localTime].filter(Boolean).join(', '),
      quote && t('msgShell.inbox.estimate', { amount: formatOrderTotal(quote.totalCents, quote.currency, locale) }),
      hero.stage && t('msgShell.inbox.status', { status: t(`msgMoney.timeline.${hero.stage}`) }),
    ].filter(Boolean);
    return (
      <details className="inbox-booking">
        <summary>
          <Wrench size={17} aria-hidden />
          <span><strong>{money.job && (hero.title || jobTitle)
            ? t('msgShell.inbox.job', { title: hero.title || jobTitle })
            : hero.title || jobTitle || t('msgMoney.panel.booking')}</strong>
            {summary.length > 0 && <small>{summary.join(' · ')}</small>}
          </span>
          <span>{t('msgShell.inbox.viewBooking')} <ArrowRight size={14} aria-hidden /></span>
        </summary>
        <div>
          {booking?.serviceLocation && <p>{booking.serviceLocation}</p>}
          {hero.stage && <BookingTimeline stage={hero.stage} />}
          <div className="inbox-booking-actions">
            {money.job?.id && <Link to={`/jobs/${money.job.id}`}>{t('jobsDir.viewJob')}</Link>}
            {hero.canReschedule && <button type="button" onClick={() => onReschedule?.(hero.rescheduleBooking)} data-track-private>{t('msgShell.inbox.modify')}</button>}
            {hero.canPay && <button type="button" className="inbox-pay" onClick={onPay} data-track-private>{t('msgShell.inbox.pay')}</button>}
          </div>
        </div>
      </details>
    );
  }
  const arrivalParts = [datePart, timePart, booking?.serviceLocation || ''].filter(Boolean);
  return (
    <section className="msg-thread-hero" aria-label={t('msgMoney.hero.customerKicker')}>
      <p className="msg-thread-hero__kicker">
        {t('msgMoney.hero.customerKicker')}
        {datePart ? ` · ${datePart}` : ''}
      </p>
      {hero.title ? <h2 className="msg-thread-hero__title">{hero.title}</h2> : null}
      {arrivalParts.length > 0 ? (
        <p className="msg-thread-hero__line">{arrivalParts.join(' · ')}</p>
      ) : null}
      {hero.stage ? <BookingTimeline stage={hero.stage} /> : null}
      <div className="msg-thread-hero__actions">
        {hero.amountCents ? (
          <span className="msg-thread-hero__amount">
            {formatCents(hero.amountCents, locale)}
            {hero.amountState === 'unpaid' ? <small>{` · ${t('msgMoney.hero.unpaid')}`}</small> : null}
          </span>
        ) : <span className="msg-thread-hero__amount" />}
        {hero.canReschedule ? (
          <button
            type="button"
            className="msg-thread-hero__btn"
            onClick={() => onReschedule?.(hero.rescheduleBooking)}
            data-track-private
          >
            {t('msgMoney.booking.reschedule')}
          </button>
        ) : null}
        {hero.canPay ? (
          <button
            type="button"
            className="msg-thread-hero__btn msg-thread-hero__btn--primary"
            onClick={onPay}
            data-track-private
          >
            {t('msgMoney.pay.shortcut', { amount: formatCents(hero.amountCents, locale) })}
          </button>
        ) : null}
      </div>
    </section>
  );
}
