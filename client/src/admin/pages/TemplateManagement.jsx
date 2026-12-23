// client/src/admin/pages/TemplateManagement.jsx
// Admin: Template pricing editor, access grants, grant history & revoke

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import PageMeta from '../../components/PageMeta';
import { TEMPLATE_REGISTRY, getTemplateBehavior } from '../../components/profileTemplates/index';
import { TemplatePreviewThumb, TemplatePreviewPanel } from '../components/AdminTemplatePreview';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

// ── Icons ──────────────────────────────────────────────────────────────────
const Ico = ({ children, size = 18, cls = 'text-fg-gray dark:text-gray-400', ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
    className={`flex-shrink-0 ${cls}`} {...rest}>{children}</svg>
);
const IcoEdit     = p => <Ico {...p}><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></Ico>;
const IcoSave     = p => <Ico {...p}><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></Ico>;
const IcoX        = p => <Ico {...p}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></Ico>;
const IcoPlus     = p => <Ico {...p}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></Ico>;
const IcoTrash    = p => <Ico {...p}><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></Ico>;
const IcoRefresh  = p => <Ico {...p}><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"/></Ico>;
const IcoUser     = p => <Ico {...p}><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></Ico>;
const IcoShield   = p => <Ico {...p}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></Ico>;
const IcoClock    = p => <Ico {...p}><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></Ico>;
const IcoEye      = p => <Ico {...p}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></Ico>;
const IcoExternal = p => <Ico {...p}><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></Ico>;

// ── Helpers ────────────────────────────────────────────────────────────────
const cents = v => Math.round(parseFloat(v || '0') * 100);
const dollars = v => (v / 100).toFixed(2);
// Local YYYY-MM-DD (toISOString() is UTC and shifts the day west of UTC).
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const TABS = ['pricing', 'grants', 'stats'];

const Badge = ({ type, t }) => {
  const m = {
    active:    'bg-emerald-500/15 text-fg-emerald-muted',
    expired:   'bg-yellow-500/15 text-fg-yellow-muted',
    revoked:   'bg-red-500/15 text-fg-red-muted',
    permanent: 'bg-blue-500/15 text-fg-blue-muted',
    timed:     'bg-purple-500/15 text-fg-purple-muted',
    purchase_lifetime: 'bg-amber-500/15 text-fg-amber-muted',
    admin_grant: 'bg-indigo-500/15 text-fg-indigo-muted',
  };
  return (
    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${m[type] || 'bg-gray-200 dark:bg-gray-700 text-fg-gray dark:text-gray-400'}`}>
      {t ? t(`adminTemplates.badge${type?.split('_').map(part => part.charAt(0).toUpperCase() + part.slice(1)).join('')}`, { defaultValue: type?.replace(/_/g, ' ') }) : type?.replace(/_/g, ' ')}
    </span>
  );
};

// ── Preview modal (full-screen overlay) ────────────────────────────────────
function TemplatePreviewModal({ slug, name, category, onClose, t }) {
  if (!slug) return null;
  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-black/80 backdrop-blur-sm p-4 md:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tm-preview-title"
    >
      <div
        className="flex flex-col flex-1 min-h-0 max-w-6xl mx-auto w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl overflow-hidden shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-gray-200 dark:border-gray-800 shrink-0">
          <div>
            <p id="tm-preview-title" className="text-gray-900 dark:text-white font-bold text-lg">{name}</p>
            <p className="text-fg-gray-muted text-xs font-mono mt-0.5">{slug}</p>
            <p className="text-fg-gray dark:text-gray-400 text-xs capitalize mt-1">{category} · {t(getTemplateBehavior(slug).labelKey)}</p>
            <p className="text-fg-amber-muted/90 text-xs mt-2">{t('adminTemplates.previewDisclaimer')}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition" aria-label={t('adminTemplates.closePreview')}>
            <IcoX size={20} cls="text-fg-gray dark:text-gray-400" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-auto p-3 md:p-4 bg-gray-50 dark:bg-gray-950">
          <TemplatePreviewPanel slug={slug} scale={0.42} maxHeight="none" />
        </div>
      </div>
    </div>
  );
}

// ── Edit pricing modal (form + preview) ──────────────────────────────────
function EditPricingModal({ row, onClose, onSave, saving, t }) {
  const [monthly, setMonthly] = useState(dollars(row.monthly_price_cents || 999));
  const [lifetime, setLifetime] = useState(dollars(row.lifetime_price_cents || 4999));
  const [active, setActive] = useState(row.is_active !== false);
  const [saveError, setSaveError] = useState('');
  const templateMeta = TEMPLATE_REGISTRY[row.slug] || {};
  const displayName = row.name || templateMeta.name || row.slug;

  const handleSave = async () => {
    setSaveError('');
    try {
      await onSave(row.slug, {
        monthly_price_cents: cents(monthly),
        lifetime_price_cents: cents(lifetime),
        is_active: active,
      });
      onClose();
    } catch (err) {
      // Keep the modal open and surface the failure instead of silently closing.
      setSaveError(err?.response?.data?.error || t('adminTemplates.pricingSaveFailed'));
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl w-full max-w-5xl max-h-[92vh] overflow-hidden flex flex-col shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-800 shrink-0">
          <div>
            <h2 className="text-gray-900 dark:text-white font-bold text-lg">{t('adminTemplates.editPricingTitle')}</h2>
            <p className="text-fg-gray-muted text-xs font-mono">{row.slug}</p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800" aria-label={t('adminTemplates.closePreview')}>
            <IcoX size={18} cls="text-fg-gray dark:text-gray-400" aria-hidden="true" />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto grid md:grid-cols-2 gap-0 md:divide-x divide-gray-200 dark:divide-gray-800">
          <div className="p-4 md:p-5 space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-gray-200 dark:border-gray-800">
              <TemplatePreviewThumb slug={row.slug} width={88} height={64} />
              <div>
                <p className="text-gray-900 dark:text-white font-semibold">{displayName}</p>
                <p className="text-fg-gray-muted text-xs capitalize">{row.category}</p>
              </div>
            </div>
            {row.is_free ? (
              <p className="text-fg-emerald-muted text-sm font-medium">{t('adminTemplates.freeTemplateNoPricing')}</p>
            ) : (
              <>
                <div>
                  <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1">{t('adminTemplates.monthlyUsd')}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={monthly}
                    onChange={e => setMonthly(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1">{t('adminTemplates.lifetimeUsd')}</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={lifetime}
                    onChange={e => setLifetime(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-blue-500"
                  />
                </div>
                <label className="flex items-center gap-3 cursor-pointer">
                  <input type="checkbox" checked={active} onChange={() => setActive(!active)} className="rounded border-gray-300 dark:border-gray-600" />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{t('adminTemplates.activeListing')}</span>
                </label>
              </>
            )}
            <div className="flex flex-wrap gap-2 pt-2">
              {saveError && (
                <p className="w-full text-sm text-fg-red-muted" role="alert">{saveError}</p>
              )}
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || row.is_free}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-solid-blue hover:bg-solid-blue-hover text-on-solid text-sm font-semibold disabled:opacity-85"
              >
                {saving ? <IcoRefresh size={14} cls="text-gray-900 dark:text-white animate-spin" /> : <IcoSave size={14} cls="text-fg-white" />}
                {t('adminTemplates.save')}
              </button>
              <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm">
                {t('adminTemplates.cancel')}
              </button>
            </div>
          </div>
          <div className="p-4 md:p-5 bg-gray-50 dark:bg-gray-950 min-h-[200px] md:min-h-0">
            <p className="text-fg-gray dark:text-gray-400 text-xs font-medium uppercase tracking-wide mb-2">{t('adminTemplates.previewPaneTitle')}</p>
            <TemplatePreviewPanel slug={row.slug} scale={0.34} maxHeight="min(55vh, 480px)" />
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Pricing row (read + actions; edit opens modal) ─────────────────────────
const PricingRow = ({ row, onSave, saving, onPreview, onEdit, t }) => {
  const templateMeta = TEMPLATE_REGISTRY[row.slug] || {};
  const previewPath = `/admin/template-preview?slug=${encodeURIComponent(row.slug)}`;

  return (
    <tr className="border-b border-gray-200 dark:border-gray-800 hover:bg-gray-100/30 dark:hover:bg-gray-800/30 transition">
      <td className="py-3 px-4">
        <div className="flex items-center gap-3">
          <TemplatePreviewThumb slug={row.slug} />
          <div className="min-w-0">
            <div className="text-gray-900 dark:text-white text-sm font-medium truncate">{row.name || templateMeta.name}</div>
            <div className="text-fg-gray-muted text-xs font-mono truncate">{row.slug}</div>
          </div>
        </div>
      </td>
      <td className="py-3 px-4">
        <span className="text-xs text-fg-gray dark:text-gray-400 capitalize">{row.category}</span>
      </td>
      <td className="py-3 px-4">
        {row.is_free
          ? <span className="text-fg-emerald-muted text-xs font-semibold">{t('adminTemplates.free')}</span>
          : <span className="text-gray-900 dark:text-white text-sm">${dollars(row.monthly_price_cents || 999)}</span>
        }
      </td>
      <td className="py-3 px-4">
        {row.is_free
          ? <span className="text-fg-gray-muted text-xs">-</span>
          : <span className="text-gray-900 dark:text-white text-sm">${dollars(row.lifetime_price_cents || 4999)}</span>
        }
      </td>
      <td className="py-3 px-4">
        <span className={`text-xs font-semibold ${row.is_active !== false ? 'text-fg-emerald-muted' : 'text-fg-gray-muted'}`}>
          {row.is_active !== false ? t('adminTemplates.statusActive') : t('adminTemplates.statusInactive')}
        </span>
      </td>
      <td className="py-3 px-4 text-right">
        <div className="flex flex-wrap justify-end gap-1.5">
          <button
            type="button"
            onClick={() => onPreview(row.slug)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 text-xs transition"
            title={t('adminTemplates.previewTooltip')}
          >
            <IcoEye size={13} cls="text-fg-gray dark:text-gray-400" />
            {t('adminTemplates.preview')}
          </button>
          <a
            href={previewPath}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-100/80 dark:bg-gray-800/80 hover:bg-gray-200 dark:hover:bg-gray-700 text-fg-blue text-xs transition"
            title={t('adminTemplates.viewAsUserTooltip')}
          >
            <IcoExternal size={13} cls="text-fg-blue-muted" />
            {t('adminTemplates.viewAsUser')}
          </a>
          {!row.is_free && (
            <button
              type="button"
              onClick={() => onEdit(row)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-solid-blue hover:bg-solid-blue-hover text-on-solid text-xs font-medium transition"
            >
              <IcoEdit size={12} cls="text-fg-white" /> {t('adminTemplates.edit')}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
};

// ── Grant Form Modal ────────────────────────────────────────────────────────
const GrantModal = ({ open, onClose, onGrant, granting }) => {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    user_id: '',
    template_slug: '',
    grant_type: 'permanent',
    expiry_date: '',
    internal_note: '',
  });

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const handleSubmit = async e => {
    e.preventDefault();
    if (!form.user_id.trim()) { toast.error(t('adminTemplates.userIdRequired')); return; }
    if (!form.template_slug)  { toast.error(t('adminTemplates.selectTemplate')); return; }
    if (form.grant_type === 'timed' && !form.expiry_date) { toast.error(t('adminTemplates.expiryRequired')); return; }
    await onGrant(form);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}>
      <div className="bg-white dark:bg-gray-900 border border-line-gray-700/86 rounded-2xl w-full max-w-md shadow-2xl p-6"
        onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-gray-900 dark:text-white font-bold text-lg">{t('adminTemplates.grantTitle')}</h2>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition" aria-label={t('adminTemplates.closePreview')}>
            <IcoX size={16} cls="text-fg-gray dark:text-gray-400" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1.5">{t('adminTemplates.userIdOrEmail')}</label>
            <input
              value={form.user_id}
              onChange={e => set('user_id', e.target.value)}
              placeholder={t('adminTemplates.uuidOrEmailPlaceholder')}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500"
            />
            <p className="text-fg-gray text-xs mt-1">{t('adminTemplates.userIdHelp')}</p>
          </div>

          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1.5">{t('adminTemplates.templateRequired')}</label>
            <select
              value={form.template_slug}
              onChange={e => set('template_slug', e.target.value)}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-blue-500"
            >
              <option value="">{t('adminTemplates.selectTemplateOption')}</option>
              {Object.entries(TEMPLATE_REGISTRY)
                .filter(([, meta]) => !meta.is_free)
                .map(([slug, meta]) => (
                  <option key={slug} value={slug}>{meta.name}</option>
                ))
              }
            </select>
          </div>

          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1.5">{t('adminTemplates.grantTypeRequired')}</label>
            <div className="flex gap-3">
              {[
                { val: 'permanent', label: t('adminTemplates.permanent'), icon: IcoShield },
                { val: 'timed',     label: t('adminTemplates.timed'),     icon: IcoClock },
              ].map(({ val, label, icon: Icon }) => (
                <label key={val} className={`flex-1 flex items-center gap-2 p-3 rounded-xl border cursor-pointer transition ${form.grant_type === val ? 'border-line-blue-500 bg-blue-500/10' : 'border-gray-300 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'}`}>
                  <input type="radio" name="grant_type" value={val} checked={form.grant_type === val}
                    onChange={() => set('grant_type', val)} className="sr-only" />
                  <Icon size={14} cls={form.grant_type === val ? 'text-fg-blue-muted' : 'text-fg-gray-muted'} />
                  <span className={`text-sm font-medium ${form.grant_type === val ? 'text-gray-900 dark:text-white' : 'text-fg-gray dark:text-gray-400'}`}>{label}</span>
                </label>
              ))}
            </div>
          </div>

          {form.grant_type === 'timed' && (
            <div>
              <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1.5">{t('adminTemplates.expiryDateRequired')}</label>
              <input
                type="date"
                value={form.expiry_date}
                min={todayLocal()}
                onChange={e => set('expiry_date', e.target.value)}
                className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-gray-900 dark:text-white focus:outline-none focus:border-line-blue-500"
              />
            </div>
          )}

          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-xs font-medium mb-1.5">{t('adminTemplates.internalNote')}</label>
            <textarea
              value={form.internal_note}
              onChange={e => set('internal_note', e.target.value)}
              rows={2}
              placeholder={t('adminTemplates.internalNotePlaceholder')}
              className="w-full px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-line-gray-700/80 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-blue-500 resize-none"
            />
          </div>

          <div className="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={granting}
              className="flex-1 py-2.5 rounded-xl bg-solid-blue hover:bg-solid-blue-hover text-on-solid font-semibold text-sm transition disabled:opacity-85 flex items-center justify-center gap-2"
            >
              {granting ? <IcoRefresh size={15} cls="text-gray-900 dark:text-white animate-spin" /> : <IcoPlus size={15} cls="text-fg-white" />}
              {granting ? t('adminTemplates.granting') : t('adminTemplates.grantAccess')}
            </button>
            <button type="button" onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm transition">
              {t('adminTemplates.cancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ── Revoke confirm modal ────────────────────────────────────────────────────
const RevokeConfirm = ({ grant, onConfirm, onCancel, revoking }) => {
  const { t } = useTranslation();
  if (!grant) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onCancel}>
      <div className="bg-white dark:bg-gray-900 border border-line-red-500/75 rounded-2xl w-full max-w-sm p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <h3 className="text-gray-900 dark:text-white font-bold mb-2">{t('adminTemplates.revokeTitle')}</h3>
        <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">
          {t('adminTemplates.revokeDescription', { template: TEMPLATE_REGISTRY[grant.template_slug]?.name || grant.template_slug, userId: grant.user_id })}
        </p>
        <div className="flex gap-3">
          <button onClick={onConfirm} disabled={revoking}
            className="flex-1 py-2.5 rounded-xl bg-solid-red hover:bg-solid-red-hover text-on-solid font-semibold text-sm transition disabled:opacity-85 flex items-center justify-center gap-2">
            {revoking ? <IcoRefresh size={14} cls="text-gray-900 dark:text-white animate-spin" /> : <IcoTrash size={14} cls="text-fg-white" />}
            {revoking ? t('adminTemplates.revoking') : t('adminTemplates.confirmRevoke')}
          </button>
          <button onClick={onCancel}
            className="px-4 py-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-sm transition">
            {t('adminTemplates.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
};

// ═══════════════════════════════════════════════════════════════════════════
export default function TemplateManagement() {
  const { t } = useTranslation();

  const [tab, setTab]               = useState('pricing');
  const [pricingRows, setPricingRows] = useState([]);
  const [grants, setGrants]         = useState([]);
  const [stats, setStats]           = useState([]);
  const [loading, setLoading]       = useState(true);
  const [savingSlug, setSavingSlug] = useState(null);
  const [granting, setGranting]     = useState(false);
  const [showGrantModal, setShowGrantModal] = useState(false);
  const [revokeTarget, setRevokeTarget]     = useState(null);
  const [revoking, setRevoking]     = useState(false);
  const [previewSlug, setPreviewSlug] = useState(null);
  const [editRow, setEditRow]       = useState(null);

  // Grants filter state
  const [grantSearch, setGrantSearch] = useState('');
  const [grantStatusFilter, setGrantStatusFilter] = useState('active');
  const [grantsPage, setGrantsPage]   = useState(0);
  const [grantsHasNext, setGrantsHasNext] = useState(false);
  const GRANTS_PER_PAGE = 20;

  // Typeahead suggestions from the latest loaded grant rows.
  const grantSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const g of grants) {
      if (g.id == null || seen.has(g.id)) continue;
      seen.add(g.id);
      items.push({
        id: g.id,
        title: TEMPLATE_REGISTRY[g.template_slug]?.name || g.template_slug || String(g.id),
        meta: g.user_id || undefined,
      });
    }
    return items;
  }, [grants]);

  const previewMeta = previewSlug ? (TEMPLATE_REGISTRY[previewSlug] || {}) : {};
  const previewName = previewSlug && (pricingRows.find(r => r.slug === previewSlug)?.name || previewMeta.name || previewSlug);
  const previewCategory = previewSlug && (pricingRows.find(r => r.slug === previewSlug)?.category || previewMeta.category || '');

  // ── Load pricing ───────────────────────────────────────────────────────
  const loadPricing = useCallback(async () => {
    try {
      const res = await api.get('/templates/admin/pricing');
      setPricingRows(res.data?.data || []);
    } catch (e) {
      toast.error(t('adminTemplates.loadPricingFailed'));
    }
  }, []);

  // ── Load grants ────────────────────────────────────────────────────────
  // The API takes a 1-based `page` (no `offset`); `hasNext` is derived from a
  // full page so the user can never page into a dead end with no way back.
  const loadGrants = useCallback(async () => {
    try {
      const params = new URLSearchParams({ status: grantStatusFilter, limit: GRANTS_PER_PAGE, page: grantsPage + 1 });
      if (grantSearch) params.set('user_id', grantSearch);
      const res = await api.get(`/templates/admin/grants?${params}`);
      const rows = res.data?.data || [];
      setGrants(rows);
      setGrantsHasNext(rows.length === GRANTS_PER_PAGE);
    } catch (e) {
      toast.error(t('adminTemplates.loadGrantsFailed'));
    }
  }, [grantSearch, grantStatusFilter, grantsPage]);

  // ── Load stats ─────────────────────────────────────────────────────────
  const loadStats = useCallback(async () => {
    try {
      const res = await api.get('/templates/admin/stats');
      setStats(res.data?.data || []);
    } catch (e) {
      toast.error(t('adminTemplates.loadStatsFailed'));
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    Promise.all([loadPricing(), loadGrants(), loadStats()]).finally(() => setLoading(false));
  }, []);

  useEffect(() => { if (tab === 'grants') loadGrants(); }, [tab, grantSearch, grantStatusFilter, grantsPage, loadGrants]);
  useEffect(() => { if (tab === 'stats')  loadStats();  }, [tab, loadStats]);

  // ── Save pricing ───────────────────────────────────────────────────────
  const handleSavePricing = async (slug, data) => {
    setSavingSlug(slug);
    try {
      await api.patch(`/templates/admin/pricing/${slug}`, data);
      await loadPricing();
      toast.success(t('adminTemplates.pricingUpdated', { slug }));
    } catch (e) {
      // Rethrow so the pricing modal keeps itself open and shows the failure inline.
      throw e;
    } finally {
      setSavingSlug(null);
    }
  };

  // ── Grant access ───────────────────────────────────────────────────────
  const handleGrant = async (form) => {
    setGranting(true);
    try {
      await api.post('/templates/admin/grants', form);
      toast.success(t('adminTemplates.accessGranted'));
      setShowGrantModal(false);
      await loadGrants();
    } catch (e) {
      toast.error(e.response?.data?.error || t('adminTemplates.grantFailed'));
    } finally {
      setGranting(false);
    }
  };

  // ── Revoke access ──────────────────────────────────────────────────────
  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setRevoking(true);
    try {
      await api.delete(`/templates/admin/grants/${revokeTarget.id}`);
      toast.success(t('adminTemplates.accessRevoked'));
      setRevokeTarget(null);
      await loadGrants();
    } catch (e) {
      toast.error(e.response?.data?.error || t('adminTemplates.revokeFailed'));
    } finally {
      setRevoking(false);
    }
  };

  const formatDate = ts => ts ? new Date(ts).toLocaleDateString() : '-';

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <div className="p-6 min-h-screen bg-gray-50 dark:bg-gray-950">
      <PageMeta title={t('adminTemplates.pageTitle')} />

      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminTemplates.heading')}</h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm mt-0.5">{t('adminTemplates.subheading')}</p>
        </div>
        <button
          onClick={() => setShowGrantModal(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-solid-blue hover:bg-solid-blue-hover text-on-solid text-sm font-semibold transition"
        >
          <IcoPlus size={16} cls="text-fg-white" />
          {t('adminTemplates.grantAccess')}
        </button>
      </div>

      {/* Stats summary bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[
          { label: t('adminTemplates.statTotal'), value: pricingRows.length },
          { label: t('adminTemplates.statPremium'), value: pricingRows.filter(r => !r.is_free).length },
          { label: t('adminTemplates.statActiveGrants'), value: grants.filter(g => g.status === 'active').length },
          { label: t('adminTemplates.statGrantRecords'), value: grants.length },
        ].map(({ label, value }) => (
          <div key={label} className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-4">
            <div className="text-2xl font-bold text-gray-900 dark:text-white">{loading ? '-' : value}</div>
            <div className="text-fg-gray dark:text-gray-400 text-xs mt-0.5">{label}</div>
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-1 w-fit">
        {TABS.map(tb => (
          <button
            key={tb}
            onClick={() => setTab(tb)}
            className={`px-5 py-2 rounded-lg text-sm font-medium transition ${tab === tb ? 'bg-solid-blue text-on-solid' : 'text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`}
          >
            {tb === 'pricing' ? t('adminTemplates.tabPricing') : tb === 'grants' ? t('adminTemplates.tabGrants') : t('adminTemplates.tabStats')}
          </button>
        ))}
      </div>

      {/* ── Pricing tab ─────────────────────────────────────────────────── */}
      {tab === 'pricing' && (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between gap-3 flex-wrap">
            <h2 className="text-gray-900 dark:text-white font-semibold">{t('adminTemplates.pricingTableTitle')}</h2>
            <span className="text-fg-gray-muted text-xs max-w-xl">{t('adminTemplates.pricingTableHint')}</span>
          </div>
          {loading ? (
            <div className="p-8 text-center text-fg-gray-muted">{t('adminTemplates.loading')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-800 text-fg-gray dark:text-gray-400 text-xs uppercase tracking-wider">
                    <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colTemplate')}</th>
                    <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colCategory')}</th>
                    <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colMonthly')}</th>
                    <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colLifetime')}</th>
                    <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colStatus')}</th>
                    <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colActions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pricingRows.map(row => (
                    <PricingRow
                      key={row.slug}
                      row={row}
                      onSave={handleSavePricing}
                      saving={savingSlug === row.slug}
                      onPreview={setPreviewSlug}
                      onEdit={setEditRow}
                      t={t}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ── Grants tab ──────────────────────────────────────────────────── */}
      {tab === 'grants' && (
        <div className="space-y-4">
          {/* Filters */}
          <div className="flex flex-wrap gap-3 items-center">
            <SuggestDropdown
              id="template-grants-search"
              items={grantSuggestItems}
              value={grantSearch}
              onQueryChange={(q) => { setGrantSearch(q); setGrantsPage(0); }}
              onSelect={(item) => { setGrantSearch(item.title || ''); setGrantsPage(0); }}
              recentsKey="oxsteed_admin_template_grants_search_recents"
              placeholder={t('adminTemplates.searchUserPlaceholder')}
              ariaLabel={t('adminTemplates.searchUserPlaceholder')}
              className="sd-admin-dark flex-1 min-w-[200px]"
            />
            <div className="flex rounded-lg overflow-hidden border border-gray-300 dark:border-gray-700">
              {['all', 'active', 'expired', 'revoked'].map(s => (
                <button
                  key={s}
                  onClick={() => { setGrantStatusFilter(s); setGrantsPage(0); }}
                  className={`px-3 py-2 text-xs font-medium transition ${grantStatusFilter === s ? 'bg-solid-blue text-on-solid' : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'}`}
                >
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </button>
              ))}
            </div>
            <button onClick={loadGrants} className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 transition" title={t('common.refresh')} aria-label={t('common.refresh')}>
              <IcoRefresh size={15} cls="text-fg-gray dark:text-gray-400" aria-hidden="true" />
            </button>
          </div>

          <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-800 text-fg-gray dark:text-gray-400 text-xs uppercase tracking-wider">
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colUserId')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colTemplate')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colType')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colStatus')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colGranted')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colExpires')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colNote')}</th>
                  <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={8} className="py-10 text-center text-fg-gray-muted">{t('adminTemplates.loading')}</td></tr>
                ) : grants.length === 0 ? (
                  <tr><td colSpan={8} className="py-10 text-center text-fg-gray-muted">{t('adminTemplates.noGrants')}</td></tr>
                ) : grants.map(g => (
                  <tr key={g.id} className="border-b border-gray-200 dark:border-gray-800 hover:bg-gray-100/30 dark:hover:bg-gray-800/30 transition">
                    <td className="py-3 px-4">
                      <span className="font-mono text-fg-blue text-xs">{g.user_id?.slice(0, 12)}…</span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-gray-900 dark:text-white text-sm">{TEMPLATE_REGISTRY[g.template_slug]?.name || g.template_slug}</div>
                      <div className="text-fg-gray text-xs font-mono">{g.template_slug}</div>
                    </td>
                    <td className="py-3 px-4"><Badge type={g.access_type} t={t} /></td>
                    <td className="py-3 px-4"><Badge type={g.status} t={t} /></td>
                    <td className="py-3 px-4 text-fg-gray dark:text-gray-400 text-xs">{formatDate(g.start_date || g.created_at)}</td>
                    <td className="py-3 px-4 text-fg-gray dark:text-gray-400 text-xs">
                      {g.grant_type === 'permanent' ? (
                        <span className="text-fg-blue-muted">{t('adminTemplates.permanent')}</span>
                      ) : formatDate(g.expiry_date)}
                    </td>
                    <td className="py-3 px-4">
                      <span className="text-fg-gray-muted text-xs truncate max-w-[120px] block" title={g.internal_note}>
                        {g.internal_note || '-'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {g.status === 'active' && (
                        <button
                          onClick={() => setRevokeTarget(g)}
                          className="flex items-center gap-1 ml-auto px-3 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-fg-red-muted text-xs font-medium transition"
                        >
                          <IcoX size={12} cls="text-fg-red-muted" /> {t('adminTemplates.revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Pagination: always render Previous when past page 1 so the user
                can get back from a full final page that led to an empty page. */}
            {(grantsPage > 0 || grantsHasNext) && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200 dark:border-gray-800">
                <button disabled={grantsPage === 0}
                  onClick={() => setGrantsPage(p => p - 1)}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs disabled:opacity-85 transition">
                  Previous
                </button>
                <span className="text-fg-gray-muted text-xs">{t('adminTemplates.pageNumber', { page: grantsPage + 1 })}</span>
                <button onClick={() => setGrantsPage(p => p + 1)} disabled={!grantsHasNext}
                  className="px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs transition disabled:opacity-85">
                  Next
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Stats tab ───────────────────────────────────────────────────── */}
      {tab === 'stats' && (
        <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-gray-200 dark:border-gray-800">
            <h2 className="text-gray-900 dark:text-white font-semibold">{t('adminTemplates.statsTitle')}</h2>
            <p className="text-fg-gray-muted text-xs mt-0.5">{t('adminTemplates.statsDescription')}</p>
          </div>
          {loading ? (
            <div className="p-8 text-center text-fg-gray-muted">{t('adminTemplates.loading')}</div>
          ) : stats.length === 0 ? (
            <div className="p-8 text-center text-fg-gray-muted">{t('adminTemplates.noStats')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-800 text-fg-gray dark:text-gray-400 text-xs uppercase tracking-wider">
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colTemplate')}</th>
                  <th className="text-left py-3 px-4 font-medium">{t('adminTemplates.colCategory')}</th>
                  <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colHelperProfiles')}</th>
                  <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colBusinessProfiles')}</th>
                  <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colTotalAccess')}</th>
                  <th className="text-right py-3 px-4 font-medium">{t('adminTemplates.colActiveGrants')}</th>
                </tr>
              </thead>
              <tbody>
                {stats.map(row => (
                  <tr key={row.slug} className="border-b border-gray-200 dark:border-gray-800 hover:bg-gray-100/30 dark:hover:bg-gray-800/30 transition">
                    <td className="py-3 px-4">
                      <div className="text-gray-900 dark:text-white text-sm font-medium">{row.name}</div>
                      <div className="text-fg-gray text-xs font-mono">{row.slug}</div>
                    </td>
                    <td className="py-3 px-4 text-fg-gray dark:text-gray-400 text-xs capitalize">{row.category} · {t(getTemplateBehavior(row.slug).labelKey)}</td>
                    <td className="py-3 px-4 text-right">
                      <span className="text-gray-900 dark:text-white font-semibold">{row.helper_count || 0}</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span className="text-gray-900 dark:text-white font-semibold">{row.business_count || 0}</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span className="text-gray-700 dark:text-gray-300">{row.total_access || 0}</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <span className={`font-semibold ${row.active_grants > 0 ? 'text-fg-emerald-muted' : 'text-fg-gray-muted'}`}>
                        {row.active_grants || 0}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {previewSlug && (
        <TemplatePreviewModal
          slug={previewSlug}
          name={previewName}
          category={previewCategory}
          onClose={() => setPreviewSlug(null)}
          t={t}
        />
      )}

      {editRow && (
        <EditPricingModal
          row={editRow}
          onClose={() => setEditRow(null)}
          onSave={handleSavePricing}
          saving={savingSlug === editRow.slug}
          t={t}
        />
      )}

      {/* Modals */}
      <GrantModal
        open={showGrantModal}
        onClose={() => setShowGrantModal(false)}
        onGrant={handleGrant}
        granting={granting}
      />
      <RevokeConfirm
        grant={revokeTarget}
        onConfirm={handleRevoke}
        onCancel={() => setRevokeTarget(null)}
        revoking={revoking}
      />
    </div>
  );
}
