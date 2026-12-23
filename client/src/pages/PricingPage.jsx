import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import './PricingPage.css';

/**
 * Public /pricing, driven entirely by the server pricing registry
 * (GET /api/pricing + POST /api/pricing/quote). No fee literal lives in
 * this file; scripts/check-hardcoded-fees.cjs fails CI if one appears.
 * Cards resolve the same scoped rule the quote engine would use for
 * the selected country/currency, minimum fees are shown next to the
 * rate, and default/band rates are labeled as such instead of being
 * presented as exact fixed prices (D-2487).
 */
const PERSONA_CHANNELS = {
  customers: ['job', 'food', 'retail', 'delivery'],
  helpers: ['job'],
  businesses: ['consulting', 'qr', 'invoice', 'delivery', 'logistics', 'templates'],
  restaurants: ['food'],
  retail: ['retail'],
  stations: ['station_cashout'],
  verify: ['verify_optional', 'verify_optional_credit', 'verify_first_required'],
};
const CALC_CHANNELS = ['job', 'qr', 'consulting', 'food', 'retail', 'invoice', 'delivery', 'logistics', 'station_cashout'];
const CURRENCIES = ['USD', 'HTG', 'JPY', 'KWD'];
const DECIMALS = { USD: 2, HTG: 2, JPY: 0, KWD: 3 };

function fmtMinor(minor, currency, locale) {
  if (minor == null) return '';
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency })
      .format(minor / (10 ** (DECIMALS[currency] ?? 2)));
  } catch {
    return `${(minor / (10 ** (DECIMALS[currency] ?? 2))).toFixed(DECIMALS[currency] ?? 2)} ${currency}`;
  }
}

function rateText(bps) {
  return `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
}

// Same resolution as the server quote engine: country+currency scope
// beats currency, beats country, beats global.
function resolveRule(rules, channel, country, currency) {
  const candidates = (rules || []).filter((r) => r.channel === channel
    && (!r.country || r.country === country)
    && (!r.currency || r.currency === currency));
  const score = (r) => (r.country === country && r.country ? 2 : 0)
    + (r.currency === currency && r.currency ? 1 : 0);
  candidates.sort((a, b) => score(b) - score(a) || (b.version || 0) - (a.version || 0));
  return candidates[0] || null;
}

export default function PricingPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const [registry, setRegistry] = useState(null);
  const [error, setError] = useState(false);
  const [persona, setPersona] = useState('customers');
  const [amount, setAmount] = useState('100');
  const [channel, setChannel] = useState('job');
  const [currency, setCurrency] = useState('USD');
  const [country, setCountry] = useState('US');
  const [payment, setPayment] = useState('card');
  const [quote, setQuote] = useState(null);
  const [quoteState, setQuoteState] = useState('loading');
  const [registryReload, setRegistryReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError(false);
    api.get('/pricing', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setRegistry(data); })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [registryReload]);

  const amountMinor = useMemo(() => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n * (10 ** (DECIMALS[currency] ?? 2)));
  }, [amount, currency]);

  useEffect(() => {
    if (amountMinor == null) { setQuote(null); setQuoteState('invalid'); return undefined; }
    setQuoteState('loading');
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.post('/pricing/quote', {
        channel, amountMinor, currency, country, paymentMethod: payment,
      }, { signal: controller.signal })
        .then(({ data }) => { if (!controller.signal.aborted) { setQuote(data); setQuoteState('ready'); } })
        .catch(() => { if (!controller.signal.aborted) { setQuote(null); setQuoteState('error'); } });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [channel, amountMinor, currency, country, payment]);

  const rateLabel = (rule) => {
    if (!rule) return '';
    if (rule.feeType === 'flat') {
      if (rule.flatMinorUsd === 0) return t('pricingPage.free');
      return fmtMinor(rule.flatMinorUsd, 'USD', locale);
    }
    if (rule.feeType === 'band') {
      return t('pricingPage.upToRate', { rate: (rule.maxRateBps || 0) / 100 });
    }
    if (!rule.rateBps) return t('pricingPage.noCommission');
    const base = rule.isDefaultRate
      ? t('pricingPage.defaultRate', { rate: (rule.rateBps / 100).toFixed(2).replace(/\.?0+$/, '') })
      : rateText(rule.rateBps);
    return rule.minMinorUsd
      ? `${base} · ${t('pricingPage.minimumFee', { amount: fmtMinor(rule.minMinorUsd, 'USD', locale) })}`
      : base;
  };

  return (
    <PageShell>
      <PageMeta title={t('pricingPage.title')} description={t('pricingPage.subtitle')} />
      <main className="pricing-page">
        <h1>{t('pricingPage.heading')}</h1>
        <p className="pricing-page__sub">{t('pricingPage.subtitle')}</p>

        <div className="pricing-page__tabs" role="group" aria-label={t('pricingPage.title')}>
          {(registry?.personas || Object.keys(PERSONA_CHANNELS)).map((p) => (
            <button
              key={p} type="button" aria-pressed={persona === p}
              className={persona === p ? 'is-on' : ''}
              onClick={() => setPersona(p)}
            >
              {t(`pricingPage.personas.${p}`)}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="pricing-page__error">
            <p>{t('pricingPage.loadError')}</p>
            <button type="button" onClick={() => setRegistryReload((n) => n + 1)}>{t('common.retry')}</button>
          </div>
        )}
        {!registry && !error && <p role="status">{t('pricingPage.loading')}</p>}

        {registry && (
          <section className="pricing-page__grid" aria-live="polite">
            {PERSONA_CHANNELS[persona].map((ch) => {
              const rule = resolveRule(registry.rules, ch, country, currency);
              if (!rule) return null;
              return (
                <article key={ch} className="pricing-page__card">
                  <h2>{t(`pricingPage.channels.${ch}`)}</h2>
                  <p className="pricing-page__price">{rateLabel(rule)}</p>
                  <p>{t(`pricingPage.channelNotes.${ch}`)}</p>
                  <p className="pricing-page__payer">
                    {t(rule.payer === 'customer' ? 'pricingPage.paidByCustomer' : 'pricingPage.paidBySeller')}
                  </p>
                </article>
              );
            })}
          </section>
        )}

        <section className="pricing-page__calc">
          <div>
            <h2>{t('pricingPage.calculator')}</h2>
            <label>
              {t('pricingPage.amount')}
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label>
              {t('pricingPage.channel')}
              <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                {CALC_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>{t(`pricingPage.channels.${ch}`)}</option>
                ))}
              </select>
            </label>
            <label>
              {t('pricingPage.currency')}
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label>
              {t('pricingPage.country')}
              <select value={country} onChange={(e) => setCountry(e.target.value)}>
                <option value="US">{t('pricingPage.countryUS')}</option>
                <option value="HT">{t('pricingPage.countryHT')}</option>
              </select>
            </label>
            <label>
              {t('pricingPage.payment')}
              <select value={payment} onChange={(e) => setPayment(e.target.value)}>
                <option value="card">{t('pricingPage.payCard')}</option>
                <option value="oxsteed_credit">{t('pricingPage.payCredit')}</option>
                <option value="cash">{t('pricingPage.payCash')}</option>
              </select>
            </label>
          </div>
          <div aria-live="polite">
            {quote ? (
              <>
                <div className="pricing-page__row"><span>{t('pricingPage.customerPays')}</span><strong>{fmtMinor(quote.customerPaysMinor, currency, locale)}</strong></div>
                <div className="pricing-page__row"><span>{t('pricingPage.oxsteedFee')}</span><strong>{fmtMinor(quote.feeMinor, currency, locale)}</strong></div>
                {quote.rateBps != null && <div className="pricing-page__row"><span>{t('pricingPage.quoteRate')}</span><strong>{rateText(quote.rateBps)}</strong></div>}
                {quote.minimumFeeApplied && <p>{t('pricingPage.quoteMinimum')}</p>}
                {quote.feeCapped && <p>{t('pricingPage.quoteCapped')}</p>}
                <div className="pricing-page__row"><span>{t('pricingPage.sellerReceives')}</span><strong>{fmtMinor(quote.sellerReceivesMinor, currency, locale)}</strong></div>
                {quote.cashbackMinor > 0 && (
                  <div className="pricing-page__row"><span>{t('pricingPage.cashbackEstimate')}</span><strong>{fmtMinor(quote.cashbackMinor, currency, locale)}</strong></div>
                )}
                {quote.isDefaultRate && <p>{t('pricingPage.defaultRateNote')}</p>}
                <p>{t('pricingPage.processingNote')}</p>
              </>
            ) : quoteState === 'loading' ? <p role="status">{t('pricingPage.quoteLoading')}</p>
              : quoteState === 'invalid' ? <p>{t('pricingPage.quoteInvalidAmount')}</p>
              : <p role="alert">{t('pricingPage.quoteUnavailable')}</p>}
          </div>
        </section>

        <section className="pricing-page__trust">
          <h2>{t('pricingPage.trustHeading')}</h2>
          <ul>
            <li>{t('pricingPage.trustNoHidden')}</li>
            <li>{t('pricingPage.trustTemplatesFree')}</li>
            <li>{t('pricingPage.trustFirstVerifyFree')}</li>
            <li>{t('pricingPage.trustCashback')}</li>
            <li>{t('pricingPage.trustRefunds')}</li>
          </ul>
        </section>
      </main>
    </PageShell>
  );
}
