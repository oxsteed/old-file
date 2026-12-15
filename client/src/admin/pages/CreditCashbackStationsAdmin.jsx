import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/CreditCashbackStationsPage.css';

// Admin: bonus liability, config/kill switch, stations, AML, complaints.
export default function CreditCashbackStationsAdmin() {
  const { t } = useTranslation('credit');
  const [report, setReport] = useState(null);
  const [stations, setStations] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([
        api.get('/credit-cashback/admin/report').then((x) => x.data),
        api.get('/credit-cashback/admin/stations').then((x) => x.data),
      ]);
      setReport(r); setStations(s);
    } catch { setError(t('cashback.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);
  const setEnabled = async (enabled) => {
    await api.put('/credit-cashback/admin/config', { key: 'enabled', value: enabled });
    await load();
  };
  return (
    <main className="cashback-stations-admin">
      <h1>{t('cashback.adminTitle')}</h1>
      {error && <p role="alert">{error}</p>}
      <label>
        <input type="checkbox" checked={Boolean(report?.config?.enabled)}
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
          <li key={s.id}>{s.name} · {s.country_code} · {s.tier} · {s.status}</li>
        ))}
      </ul>
      <h3>AML</h3>
      <ul>{(stations?.amlFlags || []).map((f) => <li key={f.id}>{f.reason_code}</li>)}</ul>
      <ul>{(stations?.complaints || []).map((c) => <li key={c.id}>{c.category}: {c.body || ''}</li>)}</ul>
    </main>
  );
}
