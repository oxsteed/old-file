import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, Calculator, CheckCircle2, CircleDollarSign, ShieldCheck } from 'lucide-react';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { currencyExponent } from '../shared/money.js';
import {
  MAX_QUOTE_MINOR, parsePricingAmount, formatPricingMinor, formatPricingRate,
  pricingRuleTerms, resolvePricingRule, validatePricingRegistry, validatePricingQuote,
} from './pricingDisplay.js';
import '../styles/ExploreExperience.css';
import './PricingPage.css';

/** Public pricing registry and non-transactional server quote preview. */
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
const state = (key, status, value = null) => ({ key, status, value });

function PriceCard({ rule, channel, currency, locale, t, onCalculate }) {
  const terms = pricingRuleTerms(rule, currency);
  const money = value => formatPricingMinor(value, terms.denomination, locale);
  const rate = value => formatPricingRate(value, locale);
  let price;
  if (rule.feeType==='flat') {
    price=rule.flatMinorUsd===0?t('pricingPage.free'):money(rule.flatMinorUsd);
  } else if (rule.feeType==='band') {
    price=rate(rule.maxRateBps);
  } else {
    price=rule.rateBps===0 && !(terms.minimum>0)?t('pricingPage.noCommission'):rate(rule.rateBps);
  }
  return <article className="ox-explore-card pricing-page__card">
    <div className="pricing-page__card-heading">
      <h3 className="ox-explore-section-title">{t(`pricingPage.channels.${channel}`)}</h3>
      <span className="pricing-page__badge">{t(rule.payer==='customer'?'pricingPage.paidByCustomer':'pricingPage.paidBySeller')}</span>
    </div>
    <div className="pricing-page__metric">
      {(rule.feeType==='band'||rule.isDefaultRate)&&<span>{t(rule.feeType==='band'?'pricingPage.ceilingLabel':'pricingPage.defaultLabel')}</span>}
      <p className="pricing-page__price"><bdi>{price}</bdi></p>
      {rule.feeType==='flat'&&rule.flatMinorUsd>0&&<span>{terms.denomination}</span>}
    </div>
    {!terms.supported&&<p className="pricing-page__notice">{t('pricingPage.pricedCurrencyOnly',{currency:terms.denomination})}</p>}
    <p className="pricing-page__description">{t(`pricingPage.channelNotes.${channel}`)}</p>
    {(terms.minimum!==null||terms.maximum!==null||terms.cap!==null)&&<dl className="pricing-page__terms">
      {terms.minimum!==null&&<div><dt>{t('pricingPage.minimumLabel')}</dt><dd><bdi>{money(terms.minimum)}</bdi></dd></div>}
      {terms.maximum!==null&&<div><dt>{t('pricingPage.maximumLabel')}</dt><dd><bdi>{money(terms.maximum)}</bdi></dd></div>}
      {terms.cap!==null&&<div><dt>{t('pricingPage.capLabel')}</dt><dd><bdi>{rate(terms.cap)}</bdi></dd></div>}
    </dl>}
    {channel==='job'&&<p className="pricing-page__notice">{t('pricingPage.scopedJobNote')}</p>}
    {CALC_CHANNELS.includes(channel)&&<button type="button" className="ox-explore-action ox-explore-action--secondary pricing-page__calculate" onClick={()=>onCalculate(channel)}>{t('pricingPage.estimateForChannel')}<ArrowDown size={18} aria-hidden="true"/></button>}
  </article>;
}

export default function PricingPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const [registryRead, setRegistryRead] = useState(state(0,'loading'));
  const [registryReload, setRegistryReload] = useState(0);
  const [persona, setPersona] = useState('customers');
  const [amount, setAmount] = useState('100');
  const [channel, setChannel] = useState('job');
  const [currency, setCurrency] = useState('USD');
  const [country, setCountry] = useState('US');
  const [payment, setPayment] = useState('card');
  const [quoteRead, setQuoteRead] = useState(state('', 'loading'));
  const [quoteReload, setQuoteReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setRegistryRead(state(registryReload,'loading'));
    api.get('/pricing', { signal: controller.signal })
      .then(({ data }) => validatePricingRegistry(data))
      .then(data => { if (!controller.signal.aborted) setRegistryRead(state(registryReload,'ready',data)); })
      .catch(() => { if (!controller.signal.aborted) setRegistryRead(state(registryReload,'error')); });
    return () => controller.abort();
  }, [registryReload]);

  const amountMinor = useMemo(() => parsePricingAmount(amount,currency,locale), [amount,currency,locale]);
  const quoteInput = useMemo(()=>({ channel, amountMinor, currency, country, paymentMethod:payment }),[channel,amountMinor,currency,country,payment]);
  const quoteKey = JSON.stringify([quoteInput,quoteReload]);
  useEffect(() => {
    if (amountMinor === null) return undefined;
    setQuoteRead(state(quoteKey,'loading'));
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api.post('/pricing/quote', quoteInput, { signal: controller.signal })
        .then(({ data })=>validatePricingQuote(data,quoteInput))
        .then(data => { if (!controller.signal.aborted) setQuoteRead(state(quoteKey,'ready',data)); })
        .catch(() => { if (!controller.signal.aborted) setQuoteRead(state(quoteKey,'error')); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [quoteInput,quoteKey,amountMinor]);

  // A previous result is NEVER rendered against new amount/currency/inputs,
  // including the render before an effect clears the previous request.
  const registryStatus=registryRead.key===registryReload?registryRead.status:'loading';
  const registry=registryStatus==='ready'?registryRead.value:null;
  const personas=registry?registry.personas.filter(p=>Object.hasOwn(PERSONA_CHANNELS,p)):Object.keys(PERSONA_CHANNELS);
  const activePersona=personas.includes(persona)?persona:personas[0];
  const cards=registry?(PERSONA_CHANNELS[activePersona]||[]).flatMap(ch=>{
    const rule=resolvePricingRule(registry.rules,ch,country,currency);
    return rule?[{ch,rule}]:[];
  }):[];
  const quoteStatus=amountMinor===null?'invalid':quoteRead.key===quoteKey?quoteRead.status:'loading';
  const quote=quoteStatus==='ready'?quoteRead.value:null;
  const quoteMoney=value=>formatPricingMinor(value,quote.currency,locale);
  const onCalculate=ch=>{
    setChannel(ch);
    document.getElementById('pricing-calculator')?.focus();
    document.getElementById('pricing-calculator')?.scrollIntoView({block:'start'});
  };
  const quoteRow=(label,value,extra='')=><div className={`pricing-page__row ${extra}`}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>;

  return (
    <PageShell>
      <PageMeta title={t('pricingPage.title')} description={t('pricingPage.subtitle')} />
      <div className="pricing-page ox-explore-container">
        <header className="ox-explore-hero pricing-page__hero">
          <div>
            <p className="pricing-page__eyebrow"><CircleDollarSign size={20} aria-hidden="true"/>{t('pricingPage.title')}</p>
            <h1 className="ox-explore-title">{t('pricingPage.heading')}</h1>
            <p className="ox-explore-subtitle">{t('pricingPage.subtitle')}</p>
            <button type="button" className="ox-explore-action ox-explore-action--primary" onClick={()=>onCalculate(channel)}><Calculator size={19} aria-hidden="true"/>{t('pricingPage.calculator')}<ArrowDown size={17} aria-hidden="true"/></button>
          </div>
          <aside className="pricing-page__hero-aside">
            <ShieldCheck size={30} aria-hidden="true"/>
            <strong>{t('pricingPage.trustHeading')}</strong>
            <p>{t('pricingPage.trustNoHidden')}</p>
          </aside>
        </header>

        <section aria-labelledby="pricing-rates">
          <div className="pricing-page__section-head">
            <div><h2 id="pricing-rates" className="ox-explore-section-title">{t('pricingPage.publishedHeading')}</h2><p>{t('pricingPage.publishedNote')}</p></div>
            <div className="pricing-page__scope">
              <label htmlFor="pricing-country">{t('pricingPage.country')}<select id="pricing-country" className="ox-explore-control" value={country} onChange={e=>setCountry(e.target.value)}>
                <option value="US">{t('pricingPage.countryUS')}</option><option value="HT">{t('pricingPage.countryHT')}</option>
              </select></label>
              <label htmlFor="pricing-currency">{t('pricingPage.currency')}<select id="pricing-currency" className="ox-explore-control" value={currency} onChange={e=>setCurrency(e.target.value)}>
                {CURRENCIES.map(c=><option key={c} value={c}>{c}</option>)}
              </select></label>
            </div>
          </div>
          <div className="pricing-page__tabs" role="group" aria-label={t('pricingPage.audience')}>
            {personas.map(p=><button key={p} type="button" aria-pressed={activePersona===p} className="ox-explore-filter" onClick={()=>setPersona(p)}>{t(`pricingPage.personas.${p}`)}</button>)}
          </div>

          {registryStatus==='error'?<div className="ox-explore-state" role="alert"><p>{t('pricingPage.loadError')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setRegistryReload(n=>n+1)}>{t('common.retry')}</button></div>
          :registryStatus==='loading'?<div className="pricing-page__grid" role="status" aria-busy="true" aria-label={t('pricingPage.loading')}>{Array.from({length:4},(_,i)=><div className="ox-explore-card pricing-page__skeleton" key={i} aria-hidden="true"><span/><span/><span/></div>)}</div>
          :cards.length?<div className="pricing-page__grid" aria-live="polite">{cards.map(({ch,rule})=><PriceCard key={ch} channel={ch} rule={rule} currency={currency} locale={locale} t={t} onCalculate={onCalculate}/>)}</div>
          :<div className="ox-explore-state" role="status">{t('pricingPage.noPublishedRates')}</div>}
        </section>

        <section className="ox-explore-panel pricing-page__calc" aria-labelledby="pricing-calculator">
          <div>
            <h2 id="pricing-calculator" className="ox-explore-section-title" tabIndex={-1}><Calculator size={22} aria-hidden="true"/>{t('pricingPage.calculator')}</h2>
            <p className="pricing-page__intro">{t('pricingPage.calculatorNote')}</p>
            <div className="pricing-page__form">
              <label className="pricing-page__amount" htmlFor="pricing-amount"><span>{t('pricingPage.amount')} <bdi>({currency})</bdi></span>
                <input id="pricing-amount" className="ox-explore-control" inputMode={currencyExponent(currency)===0?'numeric':'decimal'} type="text" value={amount} maxLength={64} aria-describedby="pricing-amount-hint" aria-invalid={amountMinor===null} onChange={e=>setAmount(e.target.value)}/>
                <small id="pricing-amount-hint">{t('pricingPage.precisionHint',{digits:currencyExponent(currency),max:formatPricingMinor(MAX_QUOTE_MINOR,currency,locale)})}</small>
              </label>
              <label htmlFor="pricing-calc-country">{t('pricingPage.country')}<select id="pricing-calc-country" className="ox-explore-control" value={country} onChange={e=>setCountry(e.target.value)}>
                <option value="US">{t('pricingPage.countryUS')}</option><option value="HT">{t('pricingPage.countryHT')}</option>
              </select></label>
              <label htmlFor="pricing-calc-currency">{t('pricingPage.currency')}<select id="pricing-calc-currency" className="ox-explore-control" value={currency} onChange={e=>setCurrency(e.target.value)}>
                {CURRENCIES.map(c=><option key={c} value={c}>{c}</option>)}
              </select></label>
              <label htmlFor="pricing-channel">{t('pricingPage.channel')}<select id="pricing-channel" className="ox-explore-control" value={channel} onChange={e=>setChannel(e.target.value)}>
                {CALC_CHANNELS.map(ch=><option key={ch} value={ch}>{t(`pricingPage.channels.${ch}`)}</option>)}
              </select></label>
              <label htmlFor="pricing-payment">{t('pricingPage.payment')}<select id="pricing-payment" className="ox-explore-control" value={payment} onChange={e=>setPayment(e.target.value)}>
                <option value="card">{t('pricingPage.payCard')}</option><option value="oxsteed_credit">{t('pricingPage.payCredit')}</option><option value="cash">{t('pricingPage.payCash')}</option>
              </select></label>
            </div>
            <p className="pricing-page__scope-note">{t('pricingPage.estimateScope',{country:t(country==='US'?'pricingPage.countryUS':'pricingPage.countryHT'),currency})}</p>
          </div>
          <div className="pricing-page__result" aria-live="polite" aria-busy={quoteStatus==='loading'}>
            <div className="pricing-page__result-heading"><h3 className="ox-explore-section-title">{t('pricingPage.estimateHeading')}</h3><span className="pricing-page__badge">{currency}</span></div>
            {quote?<>
              <dl className="pricing-page__totals">
                {quoteRow(t(quote.feeType==='band'?'pricingPage.creditSubmitted':'pricingPage.customerPays'),quoteMoney(quote.customerPaysMinor),'pricing-page__total')}
                {quoteRow(t('pricingPage.oxsteedFee'),quoteMoney(quote.feeMinor))}
                {quoteRow(t('pricingPage.feePayer'),t(quote.feePayer==='customer'?'pricingPage.paidByCustomer':'pricingPage.paidBySeller'))}
                {quote.rateBps!==null&&quoteRow(t('pricingPage.quoteRate'),formatPricingRate(quote.rateBps,locale))}
                {quote.feeType==='band'&&quoteRow(t('pricingPage.ceilingLabel'),formatPricingRate(quote.maxRateBps,locale))}
                {quote.minimumFeeMinor!=null&&quoteRow(t('pricingPage.minimumLabel'),formatPricingMinor(quote.minimumFeeMinor,quote.minimumFeeCurrency,locale))}
                {quote.maximumFeeMinor!=null&&quoteRow(t('pricingPage.maximumLabel'),formatPricingMinor(quote.maximumFeeMinor,quote.maximumFeeCurrency,locale))}
                {quote.feeType==='commission'&&quote.maxRateBps!==null&&quoteRow(t('pricingPage.capLabel'),formatPricingRate(quote.maxRateBps,locale))}
                {quoteRow(t(quote.feeType==='band'?'pricingPage.cashReceived':'pricingPage.sellerReceives'),quoteMoney(quote.sellerReceivesMinor))}
                {quote.cashbackMinor>0&&quoteRow(t('pricingPage.cashbackEstimate'),quoteMoney(quote.cashbackMinor))}
              </dl>
              {quote.minimumFeeApplied&&<p className="pricing-page__notice">{t('pricingPage.quoteMinimum')}</p>}
              {quote.feeCapped&&<p className="pricing-page__notice">{t('pricingPage.quoteCapped')}</p>}
              {quote.feeType==='band'?<p>{t('pricingPage.bandEstimateNote')}</p>:quote.isDefaultRate&&<p>{t('pricingPage.defaultRateNote')}</p>}
              <p>{t('pricingPage.processingNote')}</p><p>{t('pricingPage.taxNote')}</p>
            </>:quoteStatus==='loading'?<p role="status">{t('pricingPage.quoteLoading')}</p>
              :quoteStatus==='invalid'?<p role="status">{t('pricingPage.quoteInvalidAmount')}</p>
              :<div role="alert"><p>{t('pricingPage.quoteUnavailable')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setQuoteReload(n=>n+1)}>{t('common.retry')}</button></div>}
          </div>
        </section>

        <section className="ox-explore-panel pricing-page__trust" aria-labelledby="pricing-trust">
          <h2 id="pricing-trust" className="ox-explore-section-title">{t('pricingPage.trustHeading')}</h2>
          <ul>{['trustNoHidden','trustTemplatesFree','trustCashback','trustRefunds'].map(k=><li key={k}><CheckCircle2 size={20} aria-hidden="true"/><span>{t(`pricingPage.${k}`)}</span></li>)}</ul>
        </section>
      </div>
    </PageShell>
  );
}
