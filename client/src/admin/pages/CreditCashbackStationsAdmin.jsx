import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/CreditCashbackStationsPage.css';
import SectionLoadError from '../../components/SectionLoadError';

// Admin: bonus liability, config/kill switch, stations, AML, complaints,
// bond escrow (collect on verify, release, forfeit), float lines,
// posted FX rates, and the monthly volume bonus run/report.
// Bond state shown is the honest escrow state, never just the
// required amount.
function exponentOf(currencyCode, locale) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currencyCode })
      .resolvedOptions().maximumFractionDigits;
  } catch { return 2; }
}
function toMinor(amount, currencyCode, locale) {
  if (amount === '' || amount == null) return null;
  const value = Number(String(amount).trim().replace(',', '.'));
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 10 ** exponentOf(currencyCode, locale));
}

export default function CreditCashbackStationsAdmin() {
  const { t, i18n } = useTranslation('credit');
  const [report, setReport] = useState(null);
  const [stations, setStations] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [stationId, setStationId] = useState('');
  const [verify, setVerify] = useState({
    bondAmount: '', bondCurrency: 'USD', tier: '',
    trainingCompleted: false, identityVerified: false,
  });
  const [suspendReason, setSuspendReason] = useState('');
  const [floatForm, setFloatForm] = useState({ amount: '', currencyCode: 'USD' });
  const [forfeitReason, setForfeitReason] = useState('');
  const [fx, setFx] = useState({ baseCurrency: 'USD', quoteCurrency: 'HTG', rateMicros: '', spreadBps: '0' });
  const [periodMonth, setPeriodMonth] = useState('');
  const [liquidity, setLiquidity] = useState([]);
  const [mystery, setMystery] = useState([]);
  const [retailPayables, setRetailPayables] = useState([]);
  const [mysteryOutcome, setMysteryOutcome] = useState({
    parPricingHonored: true, receiptGiven: true, pinNotRequested: true, availabilityHonest: true,
  });

  // D-3131: each secondary read settles on its own; failure is named
  // with an exact retry, stale rows stay, never a false empty list.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: true }));
  const clearSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: false }));
  const loadLiquidity = useCallback(async () => {
    try {
      const x = await api.get('/credit-cashback/admin/liquidity-forecast');
      setLiquidity(x.data.stations || []); clearSectionError('liquidity');
    } catch { markSectionError('liquidity'); }
  }, []);
  const loadMystery = useCallback(async () => {
    try {
      const x = await api.get('/credit-cashback/admin/mystery-checks');
      setMystery(x.data.checks || []); clearSectionError('mystery');
    } catch { markSectionError('mystery'); }
  }, []);
  const loadRetailPayables = useCallback(async () => {
    try {
      const x = await api.get('/credit-cashback/admin/retail-seller-payables');
      setRetailPayables(x.data.sellers || []); clearSectionError('retailPayables');
    } catch { markSectionError('retailPayables'); }
  }, []);
  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([
        api.get('/credit-cashback/admin/report').then((x) => x.data),
        api.get('/credit-cashback/admin/stations').then((x) => x.data),
      ]);
      setReport(r); setStations(s); clearSectionError('primary');
      if (!stationId && s.stations?.[0]) setStationId(s.stations[0].id);
    } catch { markSectionError('primary'); setError(t('cashback.error')); }
    loadLiquidity(); loadMystery(); loadRetailPayables();
  }, [t, stationId, loadLiquidity, loadMystery, loadRetailPayables]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setError(''); setNotice('');
    try { await fn(); setNotice(t('cashback.success')); await load(); }
    catch { setError(t('cashback.error')); }
  };
  const setEnabled = async (enabled) => {
    await api.put('/credit-cashback/admin/config', { key: 'enabled', value: enabled });
    await load();
  };
  const bondLabel = (s) => t(`cashback.bond${{ collected: 'Collected', pending: 'Pending', released: 'Released', forfeited: 'Forfeited' }[s.bond_state] || 'Pending'}`);

  return (
    <main className="cashback-stations-admin">
      <h1>{t('cashback.adminTitle')}</h1>
      {error && <p role="alert">{error}</p>}
      {sectionErrors.primary && <SectionLoadError compact onRetry={load} />}
      {notice && <p role="status">{notice}</p>}
      <label>
        <input type="checkbox" disabled={!report || sectionErrors.primary} checked={Boolean(report?.config?.enabled)}
          onChange={(e) => setEnabled(e.target.checked)} />
        {' '}{t('cashback.killSwitch')}
      </label>
      <h2>{t('cashback.liability')}</h2>
      <ul>
        {(report?.reconciliation || []).map((r) => (
          <li key={r.currencyCode}>
            {r.currencyCode}: {t('cashback.spendable')} {r.lotsVestedMinor} · {t('cashback.pending')} {r.lotsPendingMinor}
            {!r.pendingMatches && ` · ${t('cashback.error')}`}
          </li>
        ))}
      </ul>

      <h2>{t('cashback.stations')}</h2>
      <ul>
        {(stations?.stations || []).map((s) => (
          <li key={s.id}>
            {s.name} · {s.country_code} · {s.tier} · {s.status} · {bondLabel(s)}
            {Number(s.bond_collected_minor) > 0
              ? ` · ${s.bond_currency} ${Number(s.bond_collected_minor)}` : ''}
            {s.master_consent_state && s.master_consent_state !== 'none'
              ? ` · ${s.master_consent_state}` : ''}
          </li>
        ))}
      </ul>
      <label>{t('cashback.stationId')}
        <select value={stationId} onChange={(e) => setStationId(e.target.value)}>
          {(stations?.stations || []).map((s) => (
            <option key={s.id} value={s.id}>{s.name} · {s.country_code} · {s.status}</option>
          ))}
        </select>
      </label>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api.post(`/credit-cashback/admin/stations/${stationId}/verify`, {
          trainingCompleted: verify.trainingCompleted,
          identityVerified: verify.identityVerified,
          tier: verify.tier,
          bondMinor: toMinor(verify.bondAmount, verify.bondCurrency, i18n.language),
          bondCurrency: verify.bondCurrency,
        });
      }); }}>
        <h3>{t('cashback.verifyStation')}</h3>
        <label>{t('cashback.bondAmount')}
          <input inputMode="decimal" value={verify.bondAmount}
            onChange={(e) => setVerify({ ...verify, bondAmount: e.target.value })} />
        </label>
        <label>{t('cashback.bondCurrency')}
          <input value={verify.bondCurrency} maxLength={3}
            onChange={(e) => setVerify({ ...verify, bondCurrency: e.target.value.toUpperCase() })} />
        </label>
        <label>{t('cashback.tier')}
          <select value={verify.tier} onChange={(e) => setVerify({ ...verify, tier: e.target.value })}>
            <option value="">{t('cashback.tier')}</option>
            <option value="starter">starter</option>
            <option value="station">station</option>
            <option value="master">master</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={verify.trainingCompleted}
            onChange={(e) => setVerify({ ...verify, trainingCompleted: e.target.checked })} />
          {' '}{t('cashback.trainingCompleted')}
        </label>
        <label>
          <input type="checkbox" checked={verify.identityVerified}
            onChange={(e) => setVerify({ ...verify, identityVerified: e.target.checked })} />
          {' '}{t('cashback.identityVerified')}
        </label>
        <button type="submit" disabled={!stationId || sectionErrors.primary}>{t('cashback.verifyStation')}</button>
      </form>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api.post(`/credit-cashback/admin/stations/${stationId}/float`, {
          currencyCode: floatForm.currencyCode,
          limitMinor: toMinor(floatForm.amount, floatForm.currencyCode, i18n.language),
        });
      }); }}>
        <h3>{t('cashback.floatLines')}</h3>
        <ul>
          {(stations?.floatLines || []).map((line) => (
            <li key={line.id}>
              {line.currency_code} · {t('cashback.floatDrawn', {
                drawn: Number(line.drawn_minor), limit: Number(line.limit_minor),
              })} · {line.status}
              {line.status === 'frozen' && (
                <button type="button" onClick={() => run(async () => {
                  await api.post(`/credit-cashback/admin/stations/${line.station_id}/float/unfreeze`, {});
                })}>{t('cashback.unfreezeFloatLines')}</button>
              )}
            </li>
          ))}
        </ul>
        <label>{t('cashback.floatLimit')}
          <input inputMode="decimal" value={floatForm.amount}
            onChange={(e) => setFloatForm({ ...floatForm, amount: e.target.value })} required />
        </label>
        <label>{t('cashback.currency')}
          <input value={floatForm.currencyCode} maxLength={3}
            onChange={(e) => setFloatForm({ ...floatForm, currencyCode: e.target.value.toUpperCase() })} required />
        </label>
        <button type="submit" disabled={!stationId || sectionErrors.primary}>{t('cashback.createFloatLine')}</button>
        <button type="button" onClick={() => run(async () => {
          await api.post('/credit-cashback/admin/float-liability-backfill', {});
        })}>{t('cashback.backfillFloatLiability')}</button>
      </form>

      <div>
        <button type="button" disabled={!stationId || sectionErrors.primary} onClick={() => run(async () => {
          await api.post(`/credit-cashback/admin/stations/${stationId}/bond/release`, {});
        })}>{t('cashback.releaseBond')}</button>
        <label>{t('cashback.forfeitReason')}
          <input value={forfeitReason} onChange={(e) => setForfeitReason(e.target.value)} />
        </label>
        <button type="button" disabled={!stationId || sectionErrors.primary} onClick={() => run(async () => {
          await api.post(`/credit-cashback/admin/stations/${stationId}/bond/forfeit`, { reason: forfeitReason });
        })}>{t('cashback.forfeitBond')}</button>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api.post(`/credit-cashback/admin/stations/${stationId}/suspend`, { reason: suspendReason });
      }); }}>
        <label>{t('cashback.suspendReason')}
          <input value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} />
        </label>
        <button type="submit" disabled={!stationId || sectionErrors.primary}>{t('cashback.suspend')}</button>
      </form>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api.put('/credit-cashback/admin/fx-rates', {
          baseCurrency: fx.baseCurrency, quoteCurrency: fx.quoteCurrency,
          rateMicros: Number(fx.rateMicros), spreadBps: Number(fx.spreadBps),
        });
      }); }}>
        <h3>{t('cashback.postedRates')}</h3>
        {!stations?.fxRates?.length && <p>{t('cashback.noPostedRates')}</p>}
        <ul>
          {(stations?.fxRates || []).map((r) => (
            <li key={`${r.baseCurrency}-${r.quoteCurrency}`}>
              {t('cashback.fxRateLine', {
                base: r.baseCurrency, quote: r.quoteCurrency,
                rate: r.rateMicros / 1000000, spread: r.spreadBps,
              })}
            </li>
          ))}
        </ul>
        <label>{t('cashback.fxBase')}
          <input value={fx.baseCurrency} maxLength={3}
            onChange={(e) => setFx({ ...fx, baseCurrency: e.target.value.toUpperCase() })} required />
        </label>
        <label>{t('cashback.fxQuote')}
          <input value={fx.quoteCurrency} maxLength={3}
            onChange={(e) => setFx({ ...fx, quoteCurrency: e.target.value.toUpperCase() })} required />
        </label>
        <label>{t('cashback.fxRateMicros')}
          <input inputMode="numeric" value={fx.rateMicros}
            onChange={(e) => setFx({ ...fx, rateMicros: e.target.value })} required />
        </label>
        <label>{t('cashback.fxSpreadBps')}
          <input inputMode="numeric" value={fx.spreadBps}
            onChange={(e) => setFx({ ...fx, spreadBps: e.target.value })} required />
        </label>
        <button type="submit">{t('cashback.saveFxRate')}</button>
      </form>

      <form onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api.post('/credit-cashback/admin/volume-bonuses/run', {
          periodMonth: periodMonth || null,
        });
      }); }}>
        <h3>{t('cashback.volumeBonus')}</h3>
        <ul>
          {(stations?.volumeBonuses || []).map((b) => (
            <li key={b.id}>
              {b.station_name} · {String(b.period_month).slice(0, 7)} · {b.currency_code}
              {' '}{Number(b.bonus_minor)} / {Number(b.volume_minor)}
            </li>
          ))}
        </ul>
        <label>{t('cashback.periodMonth')}
          <input value={periodMonth} placeholder="YYYY-MM"
            onChange={(e) => setPeriodMonth(e.target.value)} />
        </label>
        <button type="submit">{t('cashback.runVolumeBonus')}</button>
      </form>

      <h3>{t('cashback.liquidityTitle')}</h3>
      {sectionErrors.liquidity && <SectionLoadError compact onRetry={loadLiquidity} />}
      <ul>
        {liquidity.map((l) => (
          <li key={`${l.stationId}-${l.currencyCode}`}>
            {l.name} · {l.countryCode} · {l.currencyCode} {l.availableMinor}
            {' · '}{t(`cashback.liquidityRisk${{ critical: 'Critical', low: 'Low', ok: 'Ok', unknown: 'Unknown', surplus: 'Surplus' }[l.risk] || 'Unknown'}`)}
            {l.daysOfCover != null ? ` · ${t('cashback.liquidityDaysCover', { days: l.daysOfCover })}` : ''}
          </li>
        ))}
      </ul>

      <h3>{t('cashback.mysteryTitle')}</h3>
      {sectionErrors.mystery && <SectionLoadError compact onRetry={loadMystery} />}
      <button type="button" disabled={!stationId} onClick={() => run(async () => {
        await api.post('/credit-cashback/admin/mystery-checks', { stationId, kind: 'cash_in' });
      })}>{t('cashback.mysterySchedule')}</button>
      <div>
        {[['parPricingHonored', 'mysteryPar'], ['receiptGiven', 'mysteryReceipt'],
          ['pinNotRequested', 'mysteryPin'], ['availabilityHonest', 'mysteryAvailability']].map(([field, label]) => (
          <label key={field}>
            <input type="checkbox" checked={mysteryOutcome[field]}
              onChange={(e) => setMysteryOutcome({ ...mysteryOutcome, [field]: e.target.checked })} />
            {' '}{t(`cashback.${label}`)}
          </label>
        ))}
      </div>
      <ul>
        {mystery.map((c) => (
          <li key={c.id}>
            {c.station_name} · {c.kind}
            {' · '}{t(`cashback.mysteryStatus${{ scheduled: 'Scheduled', passed: 'Passed', failed: 'Failed' }[c.status] || 'Scheduled'}`)}
            {c.status === 'scheduled' && (
              <>{' '}<button type="button" disabled={sectionErrors.mystery} onClick={() => run(async () => {
                await api.post(`/credit-cashback/admin/mystery-checks/${c.id}/record`, { outcome: mysteryOutcome });
              })}>{t('cashback.mysteryRecord')}</button></>
            )}
          </li>
        ))}
      </ul>

      <h3>{t('cashback.retailPayableTitle')}</h3>
      {sectionErrors.retailPayables && <SectionLoadError compact onRetry={loadRetailPayables} />}
      <p>{t('cashback.retailPayableNote')}</p>
      <ul>
        {retailPayables.map((r) => (
          <li key={`${r.businessId}-${r.currencyCode}`}>
            {r.businessName || r.businessId} · {r.currencyCode} {r.payableMinor}
            {' · '}{t('cashback.retailPayableOrders', { count: r.orders })}
          </li>
        ))}
      </ul>

      <h3>AML</h3>
      <ul>{(stations?.amlFlags || []).map((f) => <li key={f.id}>{f.reason_code}</li>)}</ul>
      <ul>{(stations?.complaints || []).map((c) => <li key={c.id}>{c.category}: {c.body || ''}</li>)}</ul>
    </main>
  );
}
