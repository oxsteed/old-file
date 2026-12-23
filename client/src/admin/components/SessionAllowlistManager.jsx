// Email-audit batch B6 (D-1013): optional per-admin session allow-list.
// An empty list means no restriction. Once entries exist, login and refresh
// must match them. Types: ip (single address), cidr (IPv4 range),
// device (this device's fingerprint, stored as value "current").
// Used by AdminAccounts (a super-admin manages any admin) and by
// AdminUserSettingsPage (an admin manages their own list).
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, ShieldCheck, Trash2 } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';

export default function SessionAllowlistManager({ targetId }) {
  const { t } = useTranslation();
  const { confirmDestructive, dialog } = useDestructiveConfirm();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [entryType, setEntryType] = useState('ip');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const base = targetId
    ? `/admin/super/admin-accounts/${targetId}/session-allowlist`
    : '/admin/session-allowlist';

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const { data } = await adminApi.get(base);
      setEntries(data.entries || []);
    } catch (err) {
      setError(err?.response?.data?.error || t('adminSessionAllowlist.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [base]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (e) => {
    e.preventDefault();
    if (entryType !== 'device' && !value.trim()) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await adminApi.post(base, {
        entry_type: entryType,
        value: entryType === 'device' ? (value.trim() || 'current') : value.trim(),
        label: label.trim() || undefined,
      });
      setEntries((prev) => [...prev, data.entry]);
      setValue('');
      setLabel('');
    } catch (err) {
      setError(err?.response?.data?.error || t('adminSessionAllowlist.addFailed'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (entryId) => {
    // B6 gate fix: the admin UI forbids ad-hoc window.confirm; removals go
    // through the shared destructive-confirm dialog.
    const confirmed = await confirmDestructive({
      title: t('adminSessionAllowlist.removeAriaLabel'),
      description: t('adminSessionAllowlist.confirmRemove'),
      confirmLabel: t('adminSessionAllowlist.removeAriaLabel'),
    });
    if (!confirmed) return;
    try {
      await adminApi.delete(`${base}/${entryId}`);
      setEntries((prev) => prev.filter((entry) => entry.id !== entryId));
    } catch (err) {
      setError(err?.response?.data?.error || t('adminSessionAllowlist.removeFailed'));
    }
  };

  return (
    <div>
      {dialog}
      <p className="text-sm text-fg-gray dark:text-gray-400 mb-3">
        {t('adminSessionAllowlist.hint')}
      </p>
      {loading && <p className="text-sm text-fg-gray dark:text-gray-400">{t('adminSessionAllowlist.loading')}</p>}
      {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-3">{error}</p>}
      {!loading && entries.length === 0 && (
        <p className="text-sm text-fg-gray-muted mb-3">{t('adminSessionAllowlist.empty')}</p>
      )}
      {!loading && entries.length > 0 && (
        <ul className="space-y-2 mb-4">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 bg-gray-100/60 dark:bg-gray-800/60 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                  <span className="inline-flex items-center gap-1 mr-2 text-xs font-semibold uppercase text-fg-gray-muted">
                    <ShieldCheck size={12} /> {entry.entry_type}
                  </span>
                  {entry.entry_type === 'device' ? t('adminSessionAllowlist.thisDevice') : entry.value}
                </p>
                {entry.label && <p className="text-xs text-fg-gray-muted truncate">{entry.label}</p>}
              </div>
              <button type="button" onClick={() => remove(entry.id)} aria-label={t('adminSessionAllowlist.removeAriaLabel')}
                className="text-fg-red-muted hover:text-fg-red-muted shrink-0">
                <Trash2 size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-gray dark:text-gray-400">{t('adminSessionAllowlist.typeLabel')}</span>
          <select value={entryType} onChange={(e) => setEntryType(e.target.value)}
            className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-sm text-gray-900 dark:text-white">
            <option value="ip">{t('adminSessionAllowlist.typeIp')}</option>
            <option value="cidr">{t('adminSessionAllowlist.typeCidr')}</option>
            <option value="device">{t('adminSessionAllowlist.typeDevice')}</option>
          </select>
        </label>
        {entryType !== 'device' && (
          <label className="flex flex-col gap-1 flex-1 min-w-[160px]">
            <span className="text-xs text-fg-gray dark:text-gray-400">{t('adminSessionAllowlist.valueLabel')}</span>
            <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={entryType === 'cidr' ? '203.0.113.0/24' : '203.0.113.42'}
              className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-sm text-gray-900 dark:text-white" />
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-fg-gray dark:text-gray-400">{t('adminSessionAllowlist.labelLabel')}</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('adminSessionAllowlist.labelPlaceholder')}
            className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-2 py-1.5 text-sm text-gray-900 dark:text-white" />
        </label>
        <button type="submit" disabled={saving || (entryType !== 'device' && !value.trim())}
          className="flex items-center gap-1 rounded-lg bg-solid-orange hover:bg-solid-orange-hover disabled:opacity-85 text-on-solid px-3 py-1.5 text-sm font-medium">
          <Plus size={15} /> {t('adminSessionAllowlist.addButton')}
        </button>
      </form>
    </div>
  );
}
