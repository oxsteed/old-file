import { currencyExponent, normalizeCurrency, MAX_MINOR_AMOUNT } from '../shared/money.js';
import { moneyMinor } from '../lib/moneyExact.js';

// Use the existing shared safe amount limit; no new pricing policy.
export const MAX_QUOTE_MINOR = MAX_MINOR_AMOUNT;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const optionalInteger = value => value === null || integer(value);
const rate = value => integer(value) && value <= 10000;
const optionalRate = value => value === null || rate(value);
const payer = value => value === 'customer' || value === 'seller';

export function parsePricingAmount(value, currency, locale) {
  if (!normalizeCurrency(currency) || typeof value !== 'string' || value.length > 64) return null;
  const nf = new Intl.NumberFormat(locale, { useGrouping: false });
  const decimal = nf.formatToParts(1.1).find(p => p.type === 'decimal')?.value || '.';
  let text = value.trim();
  for (let i=0; i<10; i++) text=text.replaceAll(nf.format(i), String(i));
  // Arabic keyboards can return either Arabic digit set, even when the
  // locale defaults to Latin digits.
  text=text.replace(/[٠-٩۰-۹]/g, char => String(char.charCodeAt(0) - (char >= '۰' ? 0x6f0 : 0x660)));
  if (decimal !== '.') text=text.replaceAll(decimal, '.');
  text=text.replaceAll('٫','.');
  const match=/^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const exp=currencyExponent(currency);
  const fraction=match[2]||'';
  if (fraction.length>exp) return null;
  const amount=BigInt(match[1])*10n**BigInt(exp)+BigInt(fraction.padEnd(exp,'0')||'0');
  return amount>0n && amount<=BigInt(MAX_QUOTE_MINOR) ? Number(amount) : null;
}

export function formatPricingMinor(value, currency, locale) {
  if (!integer(value) || !normalizeCurrency(currency)) return null;
  return moneyMinor(value, currency, locale);
}

export function formatPricingRate(bps, locale) {
  return rate(bps) ? new Intl.NumberFormat(locale,{style:'percent',maximumFractionDigits:2}).format(bps/10000) : null;
}

function validRule(rule) {
  return rule && typeof rule.channel==='string' && typeof rule.persona==='string'
    && ['flat','commission','band'].includes(rule.feeType) && payer(rule.payer)
    && (rule.country===null || /^[A-Z]{2}$/.test(rule.country))
    && (rule.currency===null || /^[A-Z]{3}$/.test(rule.currency))
    && integer(rule.version) && typeof rule.isDefaultRate==='boolean'
    && optionalRate(rule.rateBps) && optionalRate(rule.maxRateBps)
    && optionalInteger(rule.flatMinorUsd) && optionalInteger(rule.minMinorUsd) && optionalInteger(rule.maxMinorUsd)
    && (rule.feeType==='flat' ? integer(rule.flatMinorUsd) : rule.feeType==='band' ? rate(rule.maxRateBps) : rate(rule.rateBps));
}

export function validatePricingRegistry(data) {
  if (!data || !integer(data.registryVersion) || !Array.isArray(data.personas)
    || !data.personas.every(p=>typeof p==='string') || !Array.isArray(data.rules)
    || !data.rules.every(validRule)) throw new Error('Invalid pricing registry');
  return data;
}

// Same scope ordering as server/pricing/pricingRegistry.findRule. The
// public registry has already removed ineffective and non-public rules.
export function resolvePricingRule(rules, channel, country, currency) {
  const candidates=rules.filter(r=>r.channel===channel && (!r.country || r.country===country)
    && (!r.currency || r.currency===currency));
  const score=r=>(r.country===country && r.country?2:0)+(r.currency===currency && r.currency?1:0);
  return candidates.sort((a,b)=>score(b)-score(a)||b.version-a.version)[0]||null;
}

export function pricingRuleTerms(rule, currency) {
  if (!rule) return null;
  const boundsApply=currency==='USD'||rule.currency===currency;
  return {
    denomination:rule.currency||'USD',
    supported:rule.feeType!=='flat'||rule.flatMinorUsd===0||boundsApply,
    minimum:rule.feeType==='commission'&&boundsApply?rule.minMinorUsd:null,
    maximum:rule.feeType==='commission'&&boundsApply?rule.maxMinorUsd:null,
    cap:rule.feeType==='commission'?rule.maxRateBps:null,
  };
}

function validQuoteBound(data, field) {
  const amount=data[field+'FeeMinor'],currency=data[field+'FeeCurrency'];
  // Older API responses did not expose the bound denomination.
  return amount===undefined&&currency===undefined || amount===null&&currency===null ||
    integer(amount)&&currency===data.currency;
}

export function validatePricingQuote(data, input) {
  if (!data || !['channel','currency','country','paymentMethod','amountMinor'].every(k=>data[k]===input[k])
    || !['commission','band'].includes(data.feeType) || !payer(data.feePayer)
    || !['feeMinor','customerPaysMinor','sellerReceivesMinor','cashbackMinor'].every(k=>integer(data[k]))
    || !optionalRate(data.rateBps) || !optionalRate(data.maxRateBps)
    || (data.feeType==='band' ? !rate(data.maxRateBps) : !rate(data.rateBps))
    || !['minimumFeeApplied','feeCapped','isDefaultRate'].every(k=>typeof data[k]==='boolean')
    || !validQuoteBound(data,'minimum') || !validQuoteBound(data,'maximum')
    || data.cashbackIsEstimate!==true || !integer(data.ruleVersion)
    || !integer(data.registryVersion)
    || BigInt(data.feeMinor)+BigInt(data.sellerReceivesMinor)!==BigInt(data.customerPaysMinor)) {
    throw new Error('Invalid or mismatched pricing quote');
  }
  return data;
}
