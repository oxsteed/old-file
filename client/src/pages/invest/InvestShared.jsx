// Shared presentation bits for the investor-facing Invest pages. All
// user-visible copy comes from localized strings.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatInvestCents, opportunityStatusLabel, provenanceLabelKey } from '../../utils/invest';

export function formatInvestDate(value, language) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(language || undefined, { year: 'numeric', month: 'short', day: 'numeric' });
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
  return formatInvestCents(money.amountMinor, money.currency || 'USD', language);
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
      {(answers || []).map((item) => {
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
                  count: data.investorCount || 0,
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
          <div key={item.key} className="rounded-xl border border-line-gray-800 bg-surf-gray-800/50 p-4">{content}</div>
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
      <span className="ml-3 text-sm text-fg-gray">{label}</span>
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
    <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
      <h2 className="text-base font-semibold text-fg-white">{title}</h2>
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

export const investInputClassName = 'w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none';
export const investButtonClassName = 'rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85';
export const investSecondaryButtonClassName = 'rounded-lg border border-line-gray-600 px-4 py-2 text-sm font-semibold text-fg-gray-strong hover:bg-surf-gray-800 disabled:opacity-85';
