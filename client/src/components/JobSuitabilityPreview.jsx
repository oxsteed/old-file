import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { ACCESS_CHANGED_EVENT } from '../hooks/useAccessProjection';
import api from '../api/axios';
import { formatMoney, currencyExponent, normalizeCurrency } from '../shared/money.js';
import './HelperWorkPanel.css';
export default function JobSuitabilityPreview({ jobId }) {
  const { user, hasHelperAccess } = useAuth();
  const epoch = currentAuthEpoch();
  return user?.id && hasHelperAccess ? <Preview key={`${user.id}:${epoch}:${jobId}`} jobId={jobId} epoch={epoch} /> : null;
}
function Preview({ jobId, epoch }) {
  const { t, i18n } = useTranslation(), tr = (key, params) => t(`helperSuitability.${key}`, params);
  // G4R2-A1: budget renders in the job's own currency (plain locale
  // number when the job records none, never invented dollars), and
  // distance in the viewer's unit system (miles only for mile locales).
  const fmtBudget = (value, currencyCode) => {
    const currency = normalizeCurrency(currencyCode || '');
    if (!currency) return Number(value).toLocaleString(i18n.language);
    return formatMoney(Math.round(Number(value) * 10 ** currencyExponent(currency)), currency, i18n.language);
  };
  const region = (() => { try { return new Intl.Locale(navigator.language).region; } catch { return null; } })();
  const useMiles = region ? ['US', 'LR', 'MM'].includes(region) : i18n.language === 'en';
  const fmtDistance = miles => useMiles
    ? tr('distance', { miles: Number(miles).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) })
    : tr('distanceKm', { km: (Number(miles) * 1.609344).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) });
  const [data, setData] = useState(null), [error, setError] = useState(false), [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true; setData(null); setError(false);
    api.get(`/helpers/me/suitability/${jobId}`).then(({ data: value }) => {
      if (active && isCurrentAuthEpoch(epoch)) setData(value);
    }).catch(() => { if (active && isCurrentAuthEpoch(epoch)) setError(true); });
    const refresh = () => { active = false; setData(null); setReload(value => value + 1); };
    window.addEventListener(ACCESS_CHANGED_EVENT, refresh);
    return () => { active = false; window.removeEventListener(ACCESS_CHANGED_EVENT, refresh); };
  }, [jobId, epoch, reload]);
  return <section className="helper-work" aria-label={tr('title')} data-track-private>
    <h2>{tr('title')}</h2><p>{tr('help')}</p>
    {error ? <><p role="alert">{tr('loadError')}</p><button type="button" onClick={() => setReload(value => value + 1)}>{tr('reload')}</button></> : !data ? <p role="status">{tr('loading')}</p> : <>
      <p>{tr(data.can_bid_now ? 'eligible' : 'notOpen')}</p><p>{tr(`schedule_${data.schedule}`)}</p>
      <p>{data.distance_miles == null ? tr('distanceUnknown') : fmtDistance(data.distance_miles)}</p>
      {data.budget_min != null && data.budget_max != null ? <p>{tr('budgetRange', { min: fmtBudget(data.budget_min, data.currency_code), max: fmtBudget(data.budget_max, data.currency_code) })}</p> : data.budget_min != null ? <p>{tr('budgetFrom', { min: fmtBudget(data.budget_min, data.currency_code) })}</p> : data.budget_max != null ? <p>{tr('budgetUpTo', { max: fmtBudget(data.budget_max, data.currency_code) })}</p> : <p>{tr('budgetUnknown')}</p>}
      <h3>{tr('review')}</h3><ul>{[...(data.requirements || []), ...(data.required_skills || [])].map((item, index) => <li key={index}>{item}</li>)}</ul>
      {!data.requirements?.length && !data.required_skills?.length && <p>{tr('none')}</p>}
      <button type="button" onClick={() => setReload(value => value + 1)}>{tr('reload')}</button>
    </>}
  </section>;
}
