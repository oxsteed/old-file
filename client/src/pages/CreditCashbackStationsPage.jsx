import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import './CreditCashbackStationsPage.css';
import QRCodeStyling from 'qr-code-styling';

// Credit cashback wallet + OxSteed Stations (approved spec 2026-12-15).
// Bonus Credit spends inside OxSteed only. Station flow: agent creates
// a live single-use code, customer confirms with agent code plus PIN.
// No SMS code in the loop. Assisted mode speaks the amount (Creole
// first in Haiti via the ht locale and speech language).
function exponentOf(currencyCode, locale) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currencyCode })
      .resolvedOptions().maximumFractionDigits;
  } catch { return 2; }
}
function toMinor(amount, currencyCode, locale) {
  const normalized = String(amount).trim().replace(',', '.');
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 10 ** exponentOf(currencyCode, locale));
}
function money(minor, currencyCode, locale) {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currencyCode })
      .format(minor / 10 ** (new Intl.NumberFormat(locale, { style: 'currency', currency: currencyCode })
        .resolvedOptions().maximumFractionDigits));
  } catch {
    return `${currencyCode} ${minor}`;
  }
}

export default function CreditCashbackStationsPage() {
  const { t, i18n } = useTranslation('credit');
  const [wallet, setWallet] = useState(null);
  const [stations, setStations] = useState([]);
  const [mine, setMine] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assisted, setAssisted] = useState(false);
  const [session, setSession] = useState(null);
  const [form, setForm] = useState({ name: '', countryCode: 'HT', amount: '', currencyCode: 'HTG', kind: 'cash_in', masterStationId: '' });
  const [fxRates, setFxRates] = useState([]);
  const [repay, setRepay] = useState({ amount: '', currencyCode: 'HTG' });
  const [wholesale, setWholesale] = useState({ amount: '', currencyCode: 'HTG' });
  const [confirm, setConfirm] = useState(() => ({
    token: new URLSearchParams(window.location.search).get('t') || '',
    agentCode: '', pin: '', phone: '',
  }));

  const load = useCallback(async () => {
    try {
      const [w, f, m, fx] = await Promise.all([
        api.get('/credit-cashback/wallet').then((r) => r.data).catch(() => null),
        api.get('/credit-cashback/stations/finder').then((r) => r.data.stations || []),
        api.get('/credit-cashback/stations/mine').then((r) => r.data.stations || []).catch(() => []),
        api.get('/credit-cashback/stations/fx-rates').then((r) => r.data.rates || []).catch(() => []),
      ]);
      setWallet(w); setStations(f); setMine(m); setFxRates(fx);
    } catch { setError(t('cashback.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    window.speechSynthesis.speak(u);
  };
  const run = async (fn) => {
    setError(''); setNotice('');
    try { await fn(); setNotice(t('cashback.success')); await load(); }
    catch (e) { setError(e?.response?.data?.error || t('cashback.error')); }
  };

  const bondLabel = (s) => t(`cashback.bond${{ collected: 'Collected', pending: 'Pending', released: 'Released', forfeited: 'Forfeited' }[s.bond_state] || 'Pending'}`);
  const idem = () => (window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random()}`);

  return (
    <main className={`ox-page cashback-stations-page${assisted ? ' assisted' : ''}`}>
      <h1>{t('cashback.title')}</h1>
      <p>{t('cashback.subtitle')}</p>
      <label>
        <input type="checkbox" checked={assisted} onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('cashback.assisted')}
      </label>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}

      <section aria-label={t('cashback.bonusBalance')}>
        <h2>{t('cashback.bonusBalance')}</h2>
        {!wallet?.balances?.length && <p>{t('cashback.emptyBonus')}</p>}
        {wallet?.balances?.map((b) => (
          <div key={b.currencyCode}>
            <strong>{money(b.spendableMinor, b.currencyCode, i18n.language)}</strong>
            {' '}{t('cashback.spendable')} · {t('cashback.pending')}: {money(b.pendingMinor, b.currencyCode, i18n.language)}
            <div>{b.expiryAt
              ? t('cashback.expiryOn', { date: new Date(b.expiryAt).toLocaleDateString(i18n.language) })
              : t('cashback.expiry')}</div>
          </div>
        ))}
        <h3>{t('cashback.history')}</h3>
        <ul>
          {(wallet?.history || []).map((h) => (
            <li key={h.id}>
              {t(`cashback.source.${h.source}`, { defaultValue: t('cashback.source.cashback') })}
              {' · '}{money(Number(h.amount_minor), h.currency_code, i18n.language)}
              {' · '}{t(`cashback.status.${h.status}`, { defaultValue: t('cashback.status.pending') })}
              {h.status === 'pending' && h.vest_at
                ? ` · ${t('cashback.vestsOn', { date: new Date(h.vest_at).toLocaleDateString(i18n.language) })}`
                : ''}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label={t('cashback.stations')}>
        <h2>{t('cashback.finder')}</h2>
        <p>{t('cashback.parNote')} {t('cashback.receiptNote')}</p>
        <h3>{t('cashback.postedRates')}</h3>
        {!fxRates.length && <p>{t('cashback.noPostedRates')}</p>}
        <ul>
          {fxRates.map((r) => (
            <li key={`${r.baseCurrency}-${r.quoteCurrency}`}>
              {t('cashback.fxRateLine', { base: r.baseCurrency, quote: r.quoteCurrency, rate: r.rateMicros / 1000000, spread: r.spreadBps })}
            </li>
          ))}
        </ul>
        <ul>
          {stations.map((s) => (
            <li key={s.id}>
              <strong>{s.name}</strong> {s.address || ''}
              {' · '}{t('cashback.cashIn')}: {s.cashInAvailable ? t('cashback.available') : t('cashback.unavailable')}
              {' · '}{t('cashback.cashOut')}: {s.cashOutAvailable ? t('cashback.available') : t('cashback.unavailable')}
              {s.distanceKm != null && ` · ${s.distanceKm} km`}
              {s.rating != null && ` · ${s.rating}/5`}
            </li>
          ))}
        </ul>

        <h3>{t('cashback.myStations')}</h3>
        <ul>
          {mine.map((s) => (
            <li key={s.id}>
              {s.name} · {s.tier} · {s.status} · {bondLabel(s)}
              {Number(s.bond_collected_minor) > 0
                ? ` · ${money(Number(s.bond_collected_minor), s.bond_currency, i18n.language)}` : ''}
              {s.master_station_id && s.master_consent_state === 'pending'
                ? ` · ${t('cashback.consentPending')}` : ''}
              {(s.float_lines || []).length > 0 && (
                <div>{t('cashback.floatLines')}: {(s.float_lines || []).map((line) => (
                  <span key={line.id}>
                    {line.currency_code} {t('cashback.floatDrawn', {
                      drawn: money(Number(line.drawn_minor), line.currency_code, i18n.language),
                      limit: money(Number(line.limit_minor), line.currency_code, i18n.language),
                    })}{' '}
                  </span>
                ))}</div>
              )}
              {(s.sub_agents || []).length > 0 && (
                <div>
                  {t('cashback.subAgents')}:
                  <ul>
                    {(s.sub_agents || []).map((sub) => (
                      <li key={sub.id}>
                        {sub.name} · {sub.master_consent_state}
                        {sub.master_consent_state === 'pending' && (
                          <>
                            {' '}<button type="button" onClick={() => run(async () => {
                              await api.post(`/credit-cashback/stations/${sub.id}/master-consent`, { approve: true });
                            })}>{t('cashback.approveSub')}</button>
                            {' '}<button type="button" onClick={() => run(async () => {
                              await api.post(`/credit-cashback/stations/${sub.id}/master-consent`, { approve: false });
                            })}>{t('cashback.rejectSub')}</button>
                          </>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => { e.preventDefault(); run(async () => {
          await api.post('/credit-cashback/stations', {
            name: form.name, countryCode: form.countryCode,
            masterStationId: form.masterStationId || null,
          });
        }); }}>
          <label>{t('cashback.stationName')}
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </label>
          <label>{t('cashback.country')}
            <input value={form.countryCode} maxLength={2} onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} required />
          </label>
          <label>{t('cashback.masterStation')}
            <select value={form.masterStationId} onChange={(e) => setForm({ ...form, masterStationId: e.target.value })}>
              <option value="">{t('cashback.noMaster')}</option>
              {stations.filter((s) => s.tier === 'master').map((s) => (
                <option key={s.id} value={s.id}>{s.name} · {s.country_code}</option>
              ))}
            </select>
          </label>
          <button type="submit">{t('cashback.registerStation')}</button>
        </form>

        {mine[0] && (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => {
            const r = await api.post(`/credit-cashback/stations/${mine[0].id}/sessions`, {
              kind: form.kind, amountMinor: toMinor(form.amount, form.currencyCode, i18n.language), currencyCode: form.currencyCode,
            });
            setSession(r.data);
            speak(`${form.amount} ${form.currencyCode}`);
          }); }}>
            <label>{t('cashback.amount')}
              <input inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
            </label>
            <label>{t('cashback.currency')}
              <input value={form.currencyCode} maxLength={3} onChange={(e) => setForm({ ...form, currencyCode: e.target.value.toUpperCase() })} required />
            </label>
            <button type="button" onClick={() => speak(`${form.amount} ${form.currencyCode}`)}>{t('cashback.speakAmount')}</button>
            <button type="submit">{t('cashback.createSession')}</button>
          </form>
        )}
        {mine[0] && (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => {
            await api.post(`/credit-cashback/stations/${mine[0].id}/float/repay`, {
              amountMinor: toMinor(repay.amount, repay.currencyCode, i18n.language),
              currencyCode: repay.currencyCode, idempotencyKey: idem(),
            });
          }); }}>
            <label>{t('cashback.amount')}
              <input inputMode="decimal" value={repay.amount} onChange={(e) => setRepay({ ...repay, amount: e.target.value })} required />
            </label>
            <label>{t('cashback.currency')}
              <input value={repay.currencyCode} maxLength={3} onChange={(e) => setRepay({ ...repay, currencyCode: e.target.value.toUpperCase() })} required />
            </label>
            <button type="submit">{t('cashback.floatRepay')}</button>
          </form>
        )}
        {mine[0]?.master_station_id && mine[0]?.master_consent_state === 'approved' && (
          <form onSubmit={(e) => { e.preventDefault(); run(async () => {
            await api.post(`/credit-cashback/stations/${mine[0].id}/master-wholesale`, {
              amountMinor: toMinor(wholesale.amount, wholesale.currencyCode, i18n.language),
              currencyCode: wholesale.currencyCode, idempotencyKey: idem(),
            });
          }); }}>
            <label>{t('cashback.amount')}
              <input inputMode="decimal" value={wholesale.amount} onChange={(e) => setWholesale({ ...wholesale, amount: e.target.value })} required />
            </label>
            <label>{t('cashback.currency')}
              <input value={wholesale.currencyCode} maxLength={3} onChange={(e) => setWholesale({ ...wholesale, currencyCode: e.target.value.toUpperCase() })} required />
            </label>
            <button type="submit">{t('cashback.masterWholesale')}</button>
          </form>
        )}
        {session && (
          <div>
            <div ref={(el) => { if (el && !el.firstChild) { new QRCodeStyling({ width: 220, height: 220, data: session.qrPayload }).append(el); } }} />
            <p>{t('cashback.agentCode')}: <strong>{session.agentCode}</strong></p>
            <p>{money(session.amountMinor, session.currencyCode, i18n.language)}</p>
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); run(async () => {
          await api.post('/credit-cashback/stations/sessions/confirm', confirm);
        }); }}>
          <label>{t('cashback.sessionCode')}
            <input value={confirm.token} onChange={(e) => setConfirm({ ...confirm, token: e.target.value })} required />
          </label>
          <label>{t('cashback.phone')}
            <input value={confirm.phone} inputMode="tel" autoComplete="tel" onChange={(e) => setConfirm({ ...confirm, phone: e.target.value })} />
          </label>
          <label>{t('cashback.enterAgentCode')}
            <input value={confirm.agentCode} inputMode="numeric" onChange={(e) => setConfirm({ ...confirm, agentCode: e.target.value })} required />
          </label>
          <label>{t('cashback.pin')}
            <input type="password" inputMode="numeric" value={confirm.pin} onChange={(e) => setConfirm({ ...confirm, pin: e.target.value })} required />
          </label>
          <p>{t('cashback.pinWarning')}</p>
          <button type="submit">{t('cashback.confirm')}</button>
        </form>
      </section>
    </main>
  );
}
