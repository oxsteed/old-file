import React, { useCallback, useEffect, useState } from 'react';
import api from '../../../api/axios';
import { useTranslation } from 'react-i18next';
import { collectAdminActionStepup } from '../../lib/adminActionStepup';

/**
 * Pricing registry admin. Replaces the old tier price form, which kept
 * hardcoded display prices that could drift from charged rates. Every
 * number here comes from GET /api/pricing/admin/rules; changes are drafts
 * that a second super admin must approve before they take effect.
 */
export default function PricingConfig() {
  const { t } = useTranslation();
  const [rules, setRules] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [audit, setAudit] = useState([]);
  const [channel, setChannel] = useState('job');
  const [rateBps, setRateBps] = useState('');
  const [flatMinorUsd, setFlatMinorUsd] = useState('');
  const [minMinorUsd, setMinMinorUsd] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [impact, setImpact] = useState(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [active, draft, log] = await Promise.all([
        api.get('/pricing/admin/rules', { params: { status: 'active' } }),
        api.get('/pricing/admin/rules', { params: { status: 'draft' } }),
        api.get('/pricing/admin/audit'),
      ]);
      setRules(active.data.rules || []);
      setDrafts(draft.data.rules || []);
      setAudit(log.data.audit || []);
    } catch (err) {
      setError(err.response?.data?.error || t('pricingPage.admin.loadError'));
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  const createDraft = async () => {
    setError(''); setMessage('');
    const changes = {};
    if (rateBps !== '') changes.rateBps = Number(rateBps);
    if (flatMinorUsd !== '') changes.flatMinorUsd = Number(flatMinorUsd);
    if (minMinorUsd !== '') changes.minMinorUsd = Number(minMinorUsd);
    if (Object.keys(changes).length === 0) { setError(t('pricingPage.admin.noChanges')); return; }
    try {
      const stepup = await collectAdminActionStepup(api, '/pricing/admin/stepup-challenges', t);
      const { data } = await api.post('/pricing/admin/drafts', {
        channel, changes,
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom).toISOString() : undefined,
        ...stepup,
      });
      setImpact(data.impact || null);
      setMessage(t('pricingPage.admin.draftCreated'));
      await load();
    } catch (err) {
      setError(err.response?.data?.error || t('pricingPage.admin.loadError'));
    }
  };

  const approve = async (id) => {
    setError(''); setMessage('');
    try {
      const stepup = await collectAdminActionStepup(api, '/pricing/admin/stepup-challenges', t);
      await api.post(`/pricing/admin/drafts/${id}/approve`, stepup);
      setMessage(t('pricingPage.admin.approved'));
      await load();
    } catch (err) {
      setError(err.response?.data?.error || t('pricingPage.admin.loadError'));
    }
  };

  const rollback = async () => {
    setError(''); setMessage('');
    try {
      const stepup = await collectAdminActionStepup(api, '/pricing/admin/stepup-challenges', t);
      await api.post('/pricing/admin/rollback', { channel, ...stepup });
      setMessage(t('pricingPage.admin.rollbackDrafted'));
      await load();
    } catch (err) {
      setError(err.response?.data?.error || t('pricingPage.admin.loadError'));
    }
  };

  const valueLabel = (rule) => {
    if (rule.feeType === 'flat') {
      return rule.flatMinorUsd == null
        ? t('pricingPage.pricedInDashboard')
        : `$${(rule.flatMinorUsd / 100).toFixed(2)}`;
    }
    if (rule.feeType === 'band') return `≤ ${((rule.maxRateBps || 0) / 100).toFixed(2)}%`;
    const rate = `${((rule.rateBps || 0) / 100).toFixed(2)}%`;
    return rule.minMinorUsd ? `${rate} (min $${(rule.minMinorUsd / 100).toFixed(2)})` : rate;
  };
  const channels = [...new Set(rules.map((rule) => rule.channel))];

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-white p-8">
      <div className="max-w-4xl mx-auto">
        <h1 className="text-2xl font-bold mb-2">{t('pricingPage.admin.title')}</h1>
        <p className="text-fg-gray dark:text-gray-400 text-sm mb-8">{t('pricingPage.admin.subtitle')}</p>
        {error && <p role="alert" className="text-fg-red-muted mb-4">{error}</p>}
        {message && <p className="text-green-600 mb-4">{message}</p>}

        <h2 className="font-semibold mb-3">{t('pricingPage.admin.activeRules')}</h2>
        <div className="overflow-x-auto mb-10">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="py-2">{t('pricingPage.channel')}</th>
                <th>{t('pricingPage.admin.value')}</th>
                <th>{t('pricingPage.admin.taxCode')}</th>
                <th>{t('pricingPage.admin.version')}</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((rule) => (
                <tr key={`${rule.channel}-${rule.version}`} className="border-t border-gray-200 dark:border-gray-800">
                  <td className="py-2">{rule.channel}</td>
                  <td>{valueLabel(rule)}</td>
                  <td>{rule.stripeTaxCode}</td>
                  <td>{rule.version}</td>
                  <td>{[rule.country, rule.currency].filter(Boolean).join('/') || 'global'}</td>
                  <td>{rule.effectiveFrom ? new Date(rule.effectiveFrom).toLocaleDateString() : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <h2 className="font-semibold mb-3">{t('pricingPage.admin.newDraft')}</h2>
        <div className="flex flex-wrap gap-3 mb-4">
          <label>
            {t('pricingPage.channel')}
            <select value={channel} onChange={(e) => setChannel(e.target.value)} className="ml-2 bg-gray-100 dark:bg-gray-800 rounded px-3 py-2">
              {channels.map((ch) => <option key={ch} value={ch}>{ch}</option>)}
            </select>
          </label>
          <label>
            {t('pricingPage.admin.rateBps')}
            <input inputMode="numeric" value={rateBps} onChange={(e) => setRateBps(e.target.value)} className="ml-2 bg-gray-100 dark:bg-gray-800 rounded px-3 py-2" />
          </label>
          <label>
            {t('pricingPage.admin.flatMinor')}
            <input inputMode="numeric" value={flatMinorUsd} onChange={(e) => setFlatMinorUsd(e.target.value)} className="ml-2 bg-gray-100 dark:bg-gray-800 rounded px-3 py-2" />
          </label>
          <label>
            {t('pricingPage.admin.minMinor')}
            <input inputMode="numeric" value={minMinorUsd} onChange={(e) => setMinMinorUsd(e.target.value)} className="ml-2 bg-gray-100 dark:bg-gray-800 rounded px-3 py-2" />
          </label>
          <label>
            {t('pricingPage.admin.effectiveFrom')}
            <input type="datetime-local" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className="ml-2 bg-gray-100 dark:bg-gray-800 rounded px-3 py-2" />
          </label>
          <button type="button" onClick={createDraft} className="bg-solid-orange hover:bg-solid-orange-hover text-on-solid px-5 py-2 rounded font-medium">
            {t('pricingPage.admin.createDraft')}
          </button>
          <button type="button" onClick={rollback} className="border border-gray-300 dark:border-gray-700 px-5 py-2 rounded font-medium">
            {t('pricingPage.admin.rollback')}
          </button>
        </div>

        {impact && (
          <div className="mb-10">
            <h3 className="font-semibold mb-2">{t('pricingPage.admin.impact')}</h3>
            <ul className="text-sm">
              {impact.map((row, i) => (
                <li key={i}>{row.channel} {row.currency}: {row.beforeFeeMinor} to {row.afterFeeMinor}</li>
              ))}
            </ul>
          </div>
        )}

        <h2 className="font-semibold mb-3">{t('pricingPage.admin.pendingDrafts')}</h2>
        {drafts.length === 0 && <p className="text-sm mb-10">{t('pricingPage.admin.noDrafts')}</p>}
        <ul className="mb-10">
          {drafts.map((draft) => (
            <li key={draft.id} className="flex items-center gap-4 py-2 border-t border-gray-200 dark:border-gray-800">
              <span>{draft.channel} v{draft.version}: {valueLabel(draft)}</span>
              <button type="button" onClick={() => approve(draft.id)} className="bg-solid-orange hover:bg-solid-orange-hover text-on-solid px-4 py-1 rounded">
                {t('pricingPage.admin.approve')}
              </button>
            </li>
          ))}
        </ul>

        <h2 className="font-semibold mb-3">{t('pricingPage.admin.audit')}</h2>
        <ul className="text-sm">
          {audit.map((row) => (
            <li key={row.id} className="py-1">{row.action} · {new Date(row.created_at).toLocaleString()}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
