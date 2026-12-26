// Shared presentation bits for the investor-facing Invest pages. All
// user-visible copy comes from localized strings.
import React, { useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import './InvestExperience.css';
import { useTranslation } from 'react-i18next';
import { opportunityStatusLabel as rawOpportunityStatus, applicationStatusLabel as rawApplicationStatus, documentVisibilityLabel as rawVisibility, amendmentStatusLabel as rawAmendmentStatus, updateStatusLabel as rawUpdateStatus, provenanceLabelKey } from '../../utils/invest';

// All existing routes keep PageShell and their server access controls.
// Key only page content, so a new route, selected opportunity or authenticated
// session never reuses another page's private draft/state.
export function InvestPageScope({ Content }) {
  const { user } = useAuth();
  const location = useLocation();
  const epoch = currentAuthEpoch();
  return <Content key={JSON.stringify([user?.id ?? null, epoch, location.pathname, location.search])} />;
}

export function useInvestLifecycle() {
  const epoch = currentAuthEpoch();
  const aliveRef = useRef(false);
  const request = useRef(0);
  const lock = useRef(null);
  useEffect(() => { aliveRef.current = true; return () => { aliveRef.current = false; request.current++; }; }, []);
  return useMemo(() => {
    const alive = () => aliveRef.current && isCurrentAuthEpoch(epoch);
    return {
      alive,
      readStart: () => ++request.current,
      readCurrent: token => alive() && request.current === token,
      invalidate: () => { request.current++; },
      actionStart: () => {
        if (!alive() || lock.current !== null) return null;
        const token = { request: request.current };
        lock.current = token;
        return token;
      },
      actionCurrent: token => alive() && lock.current === token && request.current === token.request,
      actionFinish: token => { if (lock.current === token) lock.current = null; },
    };
  }, [epoch]);
}

export function investList(value) {
  if (!Array.isArray(value)) throw new Error('Invalid Invest list response');
  return value;
}

export function investRecord(value, id, idField = 'id') {
  if (!value || typeof value !== 'object' || !value[idField] || (id != null && String(value[idField]) !== String(id))) throw new Error('Invalid Invest record response');
  return value;
}

export function investInteger(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  return null;
}

/** US-dollar minor units for raise input; preserve 0 only when the API permits it. */
export function parseInvestUsd(text, allowZero = false) {
  if (typeof text !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(text.trim())) return null;
  const [whole, part = ''] = text.trim().split('.');
  const value = BigInt(whole) * 100n + BigInt(part.padEnd(2,'0'));
  return value <= BigInt(Number.MAX_SAFE_INTEGER) && (allowZero ? value >= 0n : value > 0n) ? Number(value) : null;
}
export function investUsdInput(minor) {
  const value = investInteger(minor);
  if (value === null || value < 0n) return '';
  return `${value / 100n}.${String(value % 100n).padStart(2,'0')}`;
}

/** Exact stored currency and amount. Missing or unsafe values are unknown. */
export function formatInvestCents(value, currency, language) {
  const amount = investInteger(value);
  if (amount === null || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return '—';
  try {
    const locale = language || (typeof document !== 'undefined' ? document.documentElement.lang : 'en') || 'en';
    const fmt = new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'code' });
    const digits = fmt.resolvedOptions().maximumFractionDigits;
    const abs = amount < 0n ? -amount : amount;
    const scale = 10n ** BigInt(digits);
    const whole = abs / scale;
    const decimal = digits ? new Intl.NumberFormat(locale, { minimumIntegerDigits: digits, useGrouping: false }).format(Number(abs % scale)) : '';
    return fmt.formatToParts(amount < 0n ? (whole === 0n ? -0 : -whole) : whole).map(p => p.type === 'fraction' ? decimal : p.value).join('');
  } catch { return '—'; }
}

export function fundingProgress(targetCents, reservedCents, completedCents) {
  const target = investInteger(targetCents), reserved = investInteger(reservedCents), completed = investInteger(completedCents);
  const valid = target !== null && target > 0n && reserved !== null && reserved >= 0n && completed !== null && completed >= 0n;
  const percentage = valid ? ((reserved + completed) * 100n + target / 2n) / target : null;
  return { targetCents, reservedCents, completedCents, percent: percentage === null ? null : Number(percentage > 100n ? 100n : percentage) };
}

export function projectionPending(projection) {
  return !projection || ['loading','refreshing'].includes(projection.status);
}


export const opportunityStatusLabel = (value,t) => ['draft','submitted','under_review','approved','published','paused','closing','closed','cancelled','unsuccessful','withdrawn'].includes(value) ? rawOpportunityStatus(value,t) : t('invest.common.notSet');
export const applicationStatusLabel = (value,t) => ['draft','submitted','under_review','needs_information','approved','declined','withdrawn'].includes(value) ? rawApplicationStatus(value,t) : t('invest.common.notSet');
export const documentVisibilityLabel = (value,t) => ['public','applicants','committed','reviewers'].includes(value) ? rawVisibility(value,t) : t('invest.common.notSet');
export const amendmentStatusLabel = (value,t) => ['draft','proposed','effective','withdrawn','rejected'].includes(value) ? rawAmendmentStatus(value,t) : t('invest.common.notSet');
export const updateStatusLabel = (value,t) => ['draft','published','overdue'].includes(value) ? rawUpdateStatus(value,t) : t('invest.common.notSet');

export function formatInvestDate(value, language) {
  if (!value) return null;
  const raw = String(value);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(language || undefined, { year: 'numeric', month: 'short', day: 'numeric', ...(dateOnly ? { timeZone: 'UTC' } : {}) });
}

function answerQuestionKey(key, t) {
  switch (key) {
    case 'what': return t('invest.detail.answers.q.what');
    case 'who': return t('invest.detail.answers.q.who');
    case 'how_much': return t('invest.detail.answers.q.howMuch');
    case 'return_offered': return t('invest.detail.answers.q.returnOffered');
    case 'use_of_proceeds': return t('invest.detail.answers.q.useOfProceeds');
    case 'risks': return t('invest.detail.answers.q.risks');
    case 'when_closes': return t('invest.detail.answers.q.whenCloses');
    case 'agreement': return t('invest.detail.answers.q.agreement');
    default: return t('invest.detail.answers.q.what');
  }
}

function moneyText(money, language) {
  if (!money) return '';
  return formatInvestCents(money.amountMinor, money.currency, language);
}

/**
 * INV-07: the server sends the eight detail answers as structured
 * data (minor units plus currency, ISO dates, status codes). Every
 * label and sentence is rendered here in the viewer's language, so no
 * raw cents, JS date strings, or server English reach the page.
 * Entity-provided text stays as the entity wrote it.
 */
export function InvestAnswers({ answers = [], boxed = false }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  return (
    <>
      {(Array.isArray(answers) ? answers : []).filter(item => item && ['what','who','how_much','return_offered','use_of_proceeds','risks','when_closes','agreement'].includes(item.key)).map((item) => {
        const data = item.data || {};
        let body = null;
        switch (item.key) {
          case 'who':
            body = (
              <>
                <p>
                  {data.entityName
                    ? (data.entityLocation
                      ? t('invest.detail.answers.a.whoNamedLocation', { name: data.entityName, location: data.entityLocation })
                      : data.entityName)
                    : t('invest.detail.answers.a.whoUnnamed', { businessId: data.businessId })}
                </p>
                <p>{t('invest.detail.answers.a.legalDetails', { details: data.legalDetails || t('invest.detail.answers.a.notProvided') })}</p>
                <p>{t('invest.detail.answers.a.ownership', { ownership: data.ownership || t('invest.detail.answers.a.notProvided') })}</p>
              </>
            );
            break;
          case 'how_much':
            body = (
              <p>
                {t('invest.detail.answers.a.howMuch', {
                  target: moneyText(data.target, language),
                  minimum: moneyText(data.minimum, language),
                  reserved: moneyText(data.reserved, language),
                  count: data.investorCount ?? t('invest.common.notSet'),
                })}
              </p>
            );
            break;
          case 'return_offered':
            body = <p>{data.valuationRule || t('invest.detail.answers.a.returnDefault')}</p>;
            break;
          case 'use_of_proceeds':
            body = <p>{data.useOfProceeds || t('invest.detail.answers.a.notProvided')}</p>;
            break;
          case 'risks':
            body = <p>{data.risks || t('invest.detail.answers.a.risksDefault')}</p>;
            break;
          case 'when_closes':
            body = (
              <p>
                {t('invest.detail.answers.a.whenCloses', {
                  date: formatInvestDate(data.deadlineAt, language) || t('invest.common.notSet'),
                  status: opportunityStatusLabel(data.status, t),
                })}
              </p>
            );
            break;
          case 'agreement':
            body = (
              <p>
                {data.agreementVersionId
                  ? t('invest.detail.answers.a.agreementVersion', { versionId: data.agreementVersionId })
                  : t('invest.detail.answers.a.agreementNone')}
              </p>
            );
            break;
          case 'what':
          default:
            body = <p>{data.purpose || t('invest.detail.answers.a.notProvided')}</p>;
            break;
        }
        const content = (
          <>
            <p className="text-sm font-semibold text-fg-white">{answerQuestionKey(item.key, t)}</p>
            <div className="mt-1 text-sm text-fg-gray leading-relaxed">{body}</div>
            {boxed ? (
              <p className="mt-2 text-xs text-fg-gray-muted">{t(provenanceLabelKey(item.provenance))}</p>
            ) : null}
          </>
        );
        return boxed ? (
          <div key={item.key} className="invest-card p-4">{content}</div>
        ) : (
          <div key={item.key}>{content}</div>
        );
      })}
    </>
  );
}

/** INV-07: verification note from the server noteCode, localized. */
export function InvestVerificationNote({ verification, className = 'mt-2 text-sm text-fg-gray leading-relaxed' }) {
  const { t } = useTranslation();
  if (!verification) return null;
  return (
    <p className={className}>
      {verification.noteCode === 'reviewed_items' || verification.status === 'verified_items'
        ? t('invest.detail.verification.noteReviewed')
        : t('invest.detail.verification.noteNotVerified')}
    </p>
  );
}

export function InvestLoading({ label }) {
  return (
    <div className="flex items-center justify-center py-16" role="status" aria-live="polite">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-line-orange-500" aria-hidden="true" />
      <span className="ms-3 text-sm text-fg-gray">{label}</span>
    </div>
  );
}

export function InvestError({ message, retryLabel, onRetry }) {
  return (
    <div className="rounded-2xl border border-line-red-500/75 bg-red-500/10 p-5" role="alert">
      <p className="text-sm font-semibold text-fg-red">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg bg-solid-red px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-red-hover"
        >
          {retryLabel}
        </button>
      ) : null}
    </div>
  );
}

export function InvestNotice({ tone = 'info', children }) {
  const styles = {
    info: 'border-line-sky-500/75 bg-sky-500/10 text-fg-sky-strong',
    warn: 'border-line-amber-500/75 bg-amber-500/10 text-fg-amber-strong',
    ok: 'border-line-emerald-500/75 bg-emerald-500/10 text-fg-emerald-strong',
  };
  return (
    <div className={`rounded-2xl border p-4 text-sm leading-relaxed ${styles[tone] || styles.info}`} role="note">
      {children}
    </div>
  );
}

export function InvestSection({ title, children, hint }) {
  return (
    <section className="invest-card invest-section">
      <h2 className="invest-section-title">{title}</h2>
      {hint ? <p className="mt-1 text-sm text-fg-gray-muted leading-relaxed">{hint}</p> : null}
      <div className="mt-4 flex flex-col gap-3">{children}</div>
    </section>
  );
}

export function InvestField({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-fg-gray-strong">{label}</span>
      {hint ? <span className="mt-1 block text-xs text-fg-gray-muted leading-relaxed">{hint}</span> : null}
      <span className="mt-2 block">{children}</span>
    </label>
  );
}

export const investInputClassName = 'invest-input';
export const investButtonClassName = 'invest-primary';
export const investSecondaryButtonClassName = 'invest-secondary';
