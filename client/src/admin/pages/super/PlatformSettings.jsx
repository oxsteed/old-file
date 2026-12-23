import { useCallback, useEffect, useMemo, useState } from 'react';
import { SuggestDropdown } from '../../../components/SuggestDropdown';
import '../../lib/suggestDropdownAdmin.css';
import {
  AlertTriangle,
  Ban,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  DollarSign,
  FilePlus2,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  X,
  Shield,
  Sparkles,
  ToggleLeft,
  Wrench,
} from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import { useHasGrant } from '../../lib/GrantGuard';
import ConfirmDialog from '../../lib/ConfirmDialog';

const SECTION_CONFIG = {
  fees: {
    labelKey: 'superPlatformSettings.sectionFeesEyebrow',
    titleKey: 'superPlatformSettings.sectionFeesTitle',
    descriptionKey: 'superPlatformSettings.sectionFeesDesc',
    icon: DollarSign,
    tone: 'from-emerald-500/18 via-emerald-500/6 to-transparent border-line-emerald-500/60',
  },
  jobs: {
    labelKey: 'superPlatformSettings.sectionJobsEyebrow',
    titleKey: 'superPlatformSettings.sectionJobsTitle',
    descriptionKey: 'superPlatformSettings.sectionJobsDesc',
    icon: Briefcase,
    tone: 'from-amber-500/18 via-amber-500/6 to-transparent border-line-amber-500/60',
  },
  system: {
    labelKey: 'superPlatformSettings.sectionSystemEyebrow',
    titleKey: 'superPlatformSettings.sectionSystemTitle',
    descriptionKey: 'superPlatformSettings.sectionSystemDesc',
    icon: Shield,
    tone: 'from-sky-500/18 via-sky-500/6 to-transparent border-line-sky-500/60',
  },
};

const BOOLEAN_SETTING_KEYS = new Set([
  'maintenance_mode',
  'new_user_registrations',
  'require_id_verification',
]);

function prettifyKey(key) {
  return key.replace(/_/g, ' ');
}

function countChanged(settings, editing) {
  return settings.filter((setting) => String(editing[setting.key] ?? setting.value) !== String(setting.value)).length;
}

function inferredSection(setting) {
  if (setting.key.includes('fee') || setting.key.includes('broker_cut')) return 'fees';
  if (['max_job_budget', 'bid_expiry_hours', 'escrow_release_delay_hrs', 'min_helper_rating'].includes(setting.key)) return 'jobs';
  if (['maintenance_mode', 'new_user_registrations', 'require_id_verification', 'support_email'].includes(setting.key)) return 'system';
  return 'system';
}

function valueTypeLabelKey(setting) {
  if (setting.value_type === 'number') return 'superPlatformSettings.typeNumeric';
  if (setting.value_type === 'boolean' || BOOLEAN_SETTING_KEYS.has(setting.key)) return 'superPlatformSettings.typeBoolean';
  if ((setting.key || '').includes('email')) return 'superPlatformSettings.typeContact';
  return 'superPlatformSettings.typeText';
}

function isBooleanSetting(setting) {
  return setting.value_type === 'boolean' || BOOLEAN_SETTING_KEYS.has(setting.key);
}

function MessageBanner({ message }) {
  const { t } = useTranslation();
  if (!message) return null;

  const success = message.type === 'success';
  return (
    <div role={success ? 'status' : 'alert'} className={`rounded-2xl border px-4 py-3 text-sm ${
      success
        ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald'
        : 'border-line-red-500/65 bg-red-500/10 text-fg-red'
    }`}>
      {message.text ? message.text : t(message.textKey, message.textParams)}
    </div>
  );
}

function OverviewCard({ icon: Icon, label, value, hint, color = 'text-fg-white' }) {
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{label}</span>
        <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70">
          <Icon className="h-4 w-4 text-fg-gray dark:text-gray-400" />
        </div>
      </div>
      <div className={`text-2xl font-semibold ${color}`}>{value}</div>
      {hint && <p className="mt-2 text-xs leading-5 text-fg-gray-muted">{hint}</p>}
    </div>
  );
}

function SettingsSection({ sectionKey, config, settings, editing, setEditing, onSave, onReset, onRollback, onPropose, saving, rollbacking }) {
  const { t } = useTranslation();
  const Icon = config.icon;

  return (
    <section className={`min-w-0 rounded-[28px] border bg-gradient-to-br p-5 ${config.tone}`}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <div className="max-w-2xl">
          <div className="mb-3 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-veil/10 bg-black/20">
              <Icon className="h-5 w-5 text-gray-900 dark:text-white" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t(config.labelKey)}</p>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t(config.titleKey)}</h2>
            </div>
          </div>
          <p className="text-sm leading-6 text-gray-700 dark:text-gray-300">{t(config.descriptionKey)}</p>
        </div>
        <div className="hidden rounded-2xl border border-veil/10 bg-black/20 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 lg:block">
          {t('superPlatformSettings.settingsCount', { count: settings.length })}
        </div>
      </div>

      <div className="space-y-3">
        {settings.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/25 dark:bg-gray-950/25 px-4 py-8 text-center text-sm text-fg-gray-muted">
            {t('superPlatformSettings.noSettingsMatch')}
          </div>
        ) : settings.map((setting) => {
          const currentValue = editing[setting.key] ?? setting.value;
          const dirty = String(currentValue) !== String(setting.value);

          return (
            <div
              key={setting.key}
              className={`min-w-0 rounded-2xl border p-4 transition ${
                dirty
                  ? 'border-line-orange-500/65 bg-orange-500/8'
                  : 'border-gray-200 dark:border-gray-800 bg-white/85 dark:bg-[#111318]/85'
              }`}
            >
              <div className="flex flex-col gap-4 2xl:flex-row 2xl:items-center 2xl:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-gray-900 dark:text-white">{prettifyKey(setting.key)}</p>
                    <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-gray-900/80 px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em] text-fg-gray dark:text-gray-400">
                      {t(valueTypeLabelKey(setting))}
                    </span>
                    {dirty && (
                      <span className="rounded-full border border-line-orange-500/65 bg-orange-500/12 px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em] text-fg-orange">
                        {t('superPlatformSettings.unsavedBadge')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-5 text-fg-gray-muted">
                    {setting.description || t('superPlatformSettings.noDescSetting')}
                  </p>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row sm:items-center 2xl:shrink-0">
                  {isBooleanSetting(setting) ? (
                    <select
                      value={String(currentValue).toLowerCase() === 'true' ? 'true' : 'false'}
                      onChange={(event) => setEditing((prev) => ({
                        ...prev,
                        [setting.key]: event.target.value,
                      }))}
                      aria-label={prettifyKey(setting.key)}
                      className="min-w-[170px] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none transition focus:border-line-orange-500"
                    >
                      <option value="true">{t('superPlatformSettings.enabledOption')}</option>
                      <option value="false">{t('superPlatformSettings.disabledOption')}</option>
                    </select>
                  ) : (
                    <input
                      type={setting.value_type === 'number' ? 'number' : 'text'}
                      value={currentValue}
                      onChange={(event) => setEditing((prev) => ({
                        ...prev,
                        [setting.key]: event.target.value,
                      }))}
                      aria-label={prettifyKey(setting.key)}
                      step={setting.value_type === 'number' ? '0.01' : undefined}
                      className="min-w-[170px] rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none transition focus:border-line-orange-500"
                    />
                  )}
                  {dirty && (
                    <button
                      type="button"
                      onClick={() => onReset(setting.key)}
                      title={t('superPlatformSettings.discardChangeTitle')}
                      aria-label={t('superPlatformSettings.resetLabel', { name: prettifyKey(setting.key) })}
                      className="inline-flex items-center justify-center rounded-xl border border-gray-300 dark:border-gray-700 px-3 py-2 text-fg-gray dark:text-gray-400 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white focus:outline-none focus:ring-2 focus:ring-line-orange-500"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSave(setting.key)}
                    disabled={saving !== null || !dirty}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85"
                  >
                    {saving === setting.key ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    {saving === setting.key ? t('superPlatformSettings.saving') : t('superPlatformSettings.save')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onPropose(setting)}
                    disabled={saving !== null}
                    title={t('adminSettingsChanges.propose.title')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-line-sky-500/85 hover:text-fg-sky-strong disabled:cursor-not-allowed disabled:opacity-85"
                  >
                    <FilePlus2 className="h-4 w-4" />
                    {t('adminSettingsChanges.proposeButton')}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRollback(setting.key)}
                    disabled={saving !== null || rollbacking === ('setting:' + setting.key) || dirty}
                    title={t('superPlatformSettings.rollbackTitle')}
                    aria-label={t('superPlatformSettings.rollbackLabel', { name: prettifyKey(setting.key) })}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-line-orange-500/85 hover:text-fg-orange-strong disabled:cursor-not-allowed disabled:opacity-85"
                  >
                    <RotateCcw className={`h-4 w-4 ${rollbacking === ('setting:' + setting.key) ? 'animate-spin' : ''}`} />
                    {t('superPlatformSettings.rollback')}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function FeatureFlagRow({ flag, onToggle, onRollback, onPropose, updating, rollbacking }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">{prettifyKey(flag.key)}</p>
            <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em] ${
              flag.enabled
                ? 'border-line-emerald-500/65 bg-emerald-500/12 text-fg-emerald'
                : 'border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 text-fg-gray dark:text-gray-400'
            }`}>
              {flag.enabled ? t('superPlatformSettings.flagLive') : t('superPlatformSettings.flagOff')}
            </span>
          </div>
          <p className="text-xs leading-5 text-fg-gray-muted">
            {flag.description || t('superPlatformSettings.noDescFlag')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onPropose(flag)}
          disabled={updating}
          title={t('adminSettingsChanges.propose.title')}
          aria-label={t('adminSettingsChanges.propose.title')}
          className="inline-flex items-center gap-2 rounded-2xl border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-line-sky-500/85 hover:text-fg-sky-strong disabled:cursor-not-allowed disabled:opacity-85"
        >
          <FilePlus2 className="h-5 w-5" />
          {t('adminSettingsChanges.proposeButton')}
        </button>
        <button
          type="button"
          onClick={onToggle}
          disabled={updating}
          aria-pressed={flag.enabled}
          aria-label={t(flag.enabled ? 'superPlatformSettings.disableFlag' : 'superPlatformSettings.enableFlag', { flag: prettifyKey(flag.key) })}
          className={`inline-flex items-center gap-3 rounded-2xl border px-4 py-2 text-sm font-medium transition ${
            flag.enabled
              ? 'border-line-orange-500/65 bg-orange-500/12 text-fg-orange-strong hover:bg-orange-500/18'
              : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 hover:border-gray-500 hover:text-gray-900 dark:hover:text-white'
          }`}
        >
          {updating ? <Loader2 className="h-5 w-5 animate-spin text-fg-orange" /> : <ToggleLeft className={`h-5 w-5 transition ${flag.enabled ? 'rotate-180 text-fg-orange' : 'text-fg-gray-muted'}`} />}
          {updating ? t('superPlatformSettings.updating') : flag.enabled ? t('superPlatformSettings.disableFlagShort') : t('superPlatformSettings.enableFlagShort')}
          <ChevronRight className="h-4 w-4 opacity-60" />
        </button>
        <button
          type="button"
          onClick={onRollback}
          disabled={updating || rollbacking}
          aria-label={t('superPlatformSettings.rollbackFlagLabel', { flag: prettifyKey(flag.key) })}
          className="inline-flex items-center gap-2 rounded-2xl border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-line-orange-500/85 hover:text-fg-orange-strong disabled:cursor-not-allowed disabled:opacity-85"
        >
          <RotateCcw className={`h-5 w-5 ${rollbacking ? 'animate-spin' : ''}`} />
          {t('superPlatformSettings.rollback')}
        </button>
      </div>
    </div>
  );
}

const CHANGES_API_BASE = '/admin/settings-changes';
const PROPOSED_STATUSES = ['proposed', 'scheduled', 'approved'];
const HISTORY_STATUSES = ['applied', 'rejected', 'cancelled'];

function normalizeChangeList(payload) {
  if (!payload) return [];
  const list = payload.change_requests || payload.requests || payload.items;
  if (Array.isArray(list)) return list;
  if (Array.isArray(payload)) return payload;
  return [];
}

function changeValueText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return String(value);
}

function formatEffectiveAt(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

const STATUS_TONES = {
  proposed: 'border-line-amber-500/65 bg-amber-500/12 text-fg-amber',
  scheduled: 'border-line-sky-500/65 bg-sky-500/12 text-fg-sky',
  approved: 'border-line-emerald-500/65 bg-emerald-500/12 text-fg-emerald',
  applied: 'border-line-violet-500/65 bg-violet-500/12 text-fg-violet',
  rejected: 'border-line-red-500/65 bg-red-500/12 text-fg-red',
  cancelled: 'border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 text-fg-gray dark:text-gray-400',
};

function StatusPill({ status }) {
  const { t } = useTranslation();
  return (
    <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em] ${STATUS_TONES[status] || STATUS_TONES.cancelled}`}>
      {t(`adminSettingsChanges.status.${status}`)}
    </span>
  );
}

function FieldRow({ label, children }) {
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-gray-muted">{label}</p>
      <div className="min-w-0 text-sm text-gray-700 dark:text-gray-200">{children}</div>
    </div>
  );
}

function ChangeRequestCard({ request, canApprove, onPreview, onReject, onSchedule, onCancel }) {
  const { t } = useTranslation();
  const { status } = request;
  const approveGuarded = (props) => (!canApprove
    ? { ...props, disabled: true, title: t('adminSettingsChanges.noApproveRights') }
    : props);

  return (
    <div className="min-w-0 rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/85 dark:bg-[#111318]/85 p-4">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-gray-900 dark:text-white">{prettifyKey(request.key || '')}</p>
            <span className="rounded-full border border-gray-300 dark:border-gray-700 bg-white/80 dark:bg-gray-900/80 px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.14em] text-fg-gray dark:text-gray-400">
              {request.kind === 'flag' ? t('superPlatformSettings.filterFlags') : t('superPlatformSettings.cardSettings')}
            </span>
            <StatusPill status={status} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <FieldRow label={t('adminSettingsChanges.fieldProposedValue')}>
              <code className="break-all rounded bg-white dark:bg-gray-900 px-1.5 py-0.5 text-[13px] text-fg-sky">
                {changeValueText(request.proposed_value)}
              </code>
            </FieldRow>
            {request.current_value !== undefined && (
              <FieldRow label={t('adminSettingsChanges.preview.current')}>
                <code className="break-all rounded bg-white dark:bg-gray-900 px-1.5 py-0.5 text-[13px] text-fg-gray dark:text-gray-400">
                  {changeValueText(request.current_value)}
                </code>
              </FieldRow>
            )}
            <FieldRow label={t('adminSettingsChanges.fieldReason')}>
              <span className="break-words text-gray-700 dark:text-gray-300">{request.reason || ''}</span>
            </FieldRow>
            <FieldRow label={t('adminSettingsChanges.fieldProposedBy')}>
              <span className="break-words text-fg-gray dark:text-gray-400">
                {request.proposed_by_name || request.proposed_by_email || request.proposed_by || ''}
              </span>
            </FieldRow>
            {request.effective_at && (
              <FieldRow label={t('adminSettingsChanges.fieldEffectiveAt')}>
                <span className="text-fg-gray dark:text-gray-400">{formatEffectiveAt(request.effective_at)}</span>
              </FieldRow>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:flex-col lg:items-stretch lg:shrink-0">
          {status === 'proposed' && (
            <>
              <button
                type="button"
                onClick={onPreview}
                {...approveGuarded({})}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-emerald px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:cursor-not-allowed disabled:opacity-85"
              >
                <CheckCircle2 className="h-4 w-4" />
                {t('adminSettingsChanges.buttons.approve')}
              </button>
              <button
                type="button"
                onClick={onReject}
                {...approveGuarded({})}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-line-red-500/65 px-4 py-2 text-sm font-medium text-fg-red transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-85"
              >
                <Ban className="h-4 w-4" />
                {t('adminSettingsChanges.buttons.reject')}
              </button>
              <button
                type="button"
                onClick={onSchedule}
                {...approveGuarded({})}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-line-sky-500/85 hover:text-fg-sky-strong disabled:cursor-not-allowed disabled:opacity-85"
              >
                <CalendarClock className="h-4 w-4" />
                {t('adminSettingsChanges.buttons.schedule')}
              </button>
            </>
          )}
          {status === 'scheduled' && (
            <button
              type="button"
              onClick={onPreview}
              {...approveGuarded({})}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-emerald px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:cursor-not-allowed disabled:opacity-85"
            >
              <CheckCircle2 className="h-4 w-4" />
              {t('adminSettingsChanges.buttons.approve')}
            </button>
          )}
          {(status === 'proposed' || status === 'scheduled' || status === 'approved') && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-2 text-sm font-medium text-fg-gray dark:text-gray-400 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white"
            >
              <X className="h-4 w-4" />
              {t('adminSettingsChanges.buttons.cancelRequest')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ChangeRequestList({ requests, loading, error, emptyKey, canApprove, onRetry, onPreview, onReject, onSchedule, onCancel }) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] px-4 py-10 text-center text-sm text-fg-gray dark:text-gray-400">
        <Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin text-fg-orange-muted" />
        {t('adminSettingsChanges.preview.loading')}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-10 text-center">
        <p className="mb-4 text-sm text-fg-red-strong">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-2 rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
        >
          <RefreshCw className="h-4 w-4" />
          {t('common.retry')}
        </button>
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/25 dark:bg-gray-950/25 px-4 py-10 text-center text-sm text-fg-gray-muted">
        {t(emptyKey)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {requests.map((request) => (
        <ChangeRequestCard
          key={request.id}
          request={request}
          canApprove={canApprove}
          onPreview={() => onPreview(request)}
          onReject={() => onReject(request)}
          onSchedule={() => onSchedule(request)}
          onCancel={() => onCancel(request)}
        />
      ))}
    </div>
  );
}

function useEscapeToClose(open, onClose) {
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);
}

const modalOverlayClass = 'fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4';
const modalPanelClass = 'w-full max-w-lg rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-6 shadow-xl';
const modalInputClass = 'w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none transition focus:border-line-orange-500';
const modalLabelClass = 'mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300';

function ProposeChangeModal({ target, onClose, onSubmitted }) {
  const { t } = useTranslation();
  const [proposedValue, setProposedValue] = useState(String(target.currentValue ?? ''));
  const [reason, setReason] = useState('');
  const [effectiveAt, setEffectiveAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEscapeToClose(true, onClose);

  const isFlag = target.kind === 'flag';
  const isBoolean = isFlag || target.valueType === 'boolean';
  const reasonOk = reason.trim().length > 0;
  const effectiveDate = effectiveAt ? new Date(effectiveAt) : null;
  const effectiveOk = !effectiveAt || (effectiveDate && !Number.isNaN(effectiveDate.getTime()));
  const canSubmit = reasonOk && effectiveOk && !busy;

  const submit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      await adminApi.post(CHANGES_API_BASE, {
        kind: target.kind,
        key: target.key,
        proposed_value: isBoolean ? (proposedValue === 'true' ? 'true' : 'false') : proposedValue,
        reason: reason.trim(),
        ...(effectiveAt ? { effective_at: effectiveDate.toISOString() } : {}),
      });
      onSubmitted(t('adminSettingsChanges.toast.proposed'));
    } catch (err) {
      setError(err.response?.data?.error || t('adminSettingsChanges.toast.actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={modalOverlayClass} role="dialog" aria-modal="true" onClick={onClose}>
      <div className={modalPanelClass} onClick={(event) => event.stopPropagation()}>
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{prettifyKey(target.key)}</p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminSettingsChanges.propose.title')}</h2>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={modalLabelClass}>{t('adminSettingsChanges.propose.currentValue')}</label>
              <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-fg-gray dark:text-gray-400">
                <code className="break-all">{changeValueText(target.currentValue)}</code>
              </div>
            </div>
            <div>
              <label htmlFor="propose-value" className={modalLabelClass}>
                {t('adminSettingsChanges.propose.proposedValue')} <span className="text-fg-red-muted">*</span>
              </label>
              {isBoolean ? (
                <select
                  id="propose-value"
                  value={proposedValue === 'true' ? 'true' : 'false'}
                  onChange={(event) => setProposedValue(event.target.value)}
                  className={modalInputClass}
                >
                  <option value="true">{t('superPlatformSettings.enabledOption')}</option>
                  <option value="false">{t('superPlatformSettings.disabledOption')}</option>
                </select>
              ) : (
                <input
                  id="propose-value"
                  type={target.valueType === 'number' ? 'number' : 'text'}
                  step={target.valueType === 'number' ? '0.01' : undefined}
                  value={proposedValue}
                  onChange={(event) => setProposedValue(event.target.value)}
                  className={modalInputClass}
                />
              )}
            </div>
          </div>

          <div>
            <label htmlFor="propose-reason" className={modalLabelClass}>
              {t('adminSettingsChanges.propose.reason')} <span className="text-fg-red-muted">*</span>
            </label>
            <textarea
              id="propose-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('adminSettingsChanges.propose.reasonPlaceholder')}
              rows={3}
              className={modalInputClass}
            />
            {!reasonOk && reason.length > 0 && (
              <p className="mt-1 text-xs text-fg-red-muted">{t('adminSettingsChanges.propose.reasonRequired')}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="propose-effective" className={modalLabelClass}>
                {t('adminSettingsChanges.propose.effectiveAt')}
              </label>
              <input
                id="propose-effective"
                type="datetime-local"
                value={effectiveAt}
                onChange={(event) => setEffectiveAt(event.target.value)}
                className={modalInputClass}
              />
              <p className="mt-1 text-xs text-fg-gray-muted">{t('adminSettingsChanges.propose.effectiveAtHint')}</p>
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-sm text-fg-red" role="alert">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:opacity-85"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85"
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('adminSettingsChanges.propose.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function ImpactPreviewModal({ request, canApprove, onClose, onApproved, onRequestReject }) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEscapeToClose(true, onClose);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError('');
      try {
        const { data: payload } = await adminApi.get(`${CHANGES_API_BASE}/${request.id}/preview`);
        if (cancelled) return;
        setPreview(payload.preview || payload);
      } catch (err) {
        if (cancelled) return;
        setError(err.response?.data?.error || t('adminSettingsChanges.preview.loadFailed'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [request.id, t]);

  const approve = async () => {
    if (!canApprove || busy) return;
    setBusy(true);
    setError('');
    try {
      await adminApi.post(`${CHANGES_API_BASE}/${request.id}/approve`, {});
      onApproved(t('adminSettingsChanges.toast.approved'));
    } catch (err) {
      const code = err.response?.data?.error_code || err.response?.data?.code;
      setError(code === 'sod_violation' || code === 'separation_of_duties'
        ? t('adminSettingsChanges.sodError')
        : (err.response?.data?.error || t('adminSettingsChanges.toast.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const consumers = Array.isArray(preview?.consumers)
    ? preview.consumers
    : (preview?.affected_consumers
      ? String(preview.affected_consumers).split(/,\s*/).filter(Boolean)
      : []);

  return (
    <div className={modalOverlayClass} role="dialog" aria-modal="true" onClick={onClose}>
      <div className={`${modalPanelClass} max-w-2xl`} onClick={(event) => event.stopPropagation()}>
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{prettifyKey(request.key || '')}</p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminSettingsChanges.preview.title')}</h2>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-fg-gray dark:text-gray-400">
            <Loader2 className="h-5 w-5 animate-spin text-fg-orange-muted" />
            {t('adminSettingsChanges.preview.loading')}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/60 dark:bg-gray-950/60 p-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-gray-muted">
                  {t('adminSettingsChanges.preview.current')}
                </p>
                <code className="break-all text-sm text-gray-700 dark:text-gray-300">
                  {changeValueText(preview?.current_value ?? request.current_value)}
                </code>
              </div>
              <div className="rounded-2xl border border-line-sky-500/60 bg-sky-500/8 p-4">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-sky/80">
                  {t('adminSettingsChanges.preview.proposed')}
                </p>
                <code className="break-all text-sm text-fg-sky-strong">
                  {changeValueText(preview?.proposed_value ?? request.proposed_value)}
                </code>
              </div>
            </div>

            <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg-gray-muted">
                {t('adminSettingsChanges.preview.consumers')}
              </p>
              {consumers.length === 0 ? (
                <p className="text-sm text-fg-gray-muted">{t('adminSettingsChanges.preview.noConsumers')}</p>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm text-gray-700 dark:text-gray-300">
                  {consumers.map((consumer, index) => (
                    <li key={index} className="break-words">
                      {typeof consumer === 'string' ? consumer : (consumer.name || consumer.label || JSON.stringify(consumer))}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {error && (
              <div className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-sm text-fg-red" role="alert">
                {error}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-3">
              <button
                type="button"
                onClick={onRequestReject}
                disabled={busy || !canApprove}
                title={canApprove ? undefined : t('adminSettingsChanges.noApproveRights')}
                className="inline-flex items-center gap-2 rounded-xl border border-line-red-500/65 px-4 py-2 text-sm font-medium text-fg-red transition hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-85"
              >
                <Ban className="h-4 w-4" />
                {t('adminSettingsChanges.buttons.reject')}
              </button>
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:opacity-85"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                onClick={approve}
                disabled={busy || !canApprove}
                title={canApprove ? undefined : t('adminSettingsChanges.noApproveRights')}
                className="inline-flex items-center gap-2 rounded-xl bg-solid-emerald px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:cursor-not-allowed disabled:opacity-85"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                {t('adminSettingsChanges.buttons.approve')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ScheduleChangeModal({ request, onClose, onScheduled }) {
  const { t } = useTranslation();
  const [effectiveAt, setEffectiveAt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEscapeToClose(true, onClose);

  const effectiveDate = effectiveAt ? new Date(effectiveAt) : null;
  const effectiveOk = effectiveAt !== '' && effectiveDate && !Number.isNaN(effectiveDate.getTime());
  const canSubmit = effectiveOk && !busy;

  const submit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError('');
    try {
      // ADM-104: staged rollouts were never enforced; the control is removed.
      await adminApi.post(`${CHANGES_API_BASE}/${request.id}/schedule`, {
        effective_at: effectiveDate.toISOString(),
      });
      onScheduled(t('adminSettingsChanges.toast.scheduled'));
    } catch (err) {
      setError(err.response?.data?.error || t('adminSettingsChanges.toast.actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={modalOverlayClass} role="dialog" aria-modal="true" onClick={onClose}>
      <div className={modalPanelClass} onClick={(event) => event.stopPropagation()}>
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{prettifyKey(request.key || '')}</p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminSettingsChanges.schedule.title')}</h2>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor="schedule-effective" className={modalLabelClass}>
              {t('adminSettingsChanges.schedule.effectiveAt')} <span className="text-fg-red-muted">*</span>
            </label>
            <input
              id="schedule-effective"
              type="datetime-local"
              value={effectiveAt}
              onChange={(event) => setEffectiveAt(event.target.value)}
              className={modalInputClass}
            />
            {effectiveAt && !effectiveOk && (
              <p className="mt-1 text-xs text-fg-red-muted">{t('adminSettingsChanges.schedule.effectiveAtRequired')}</p>
            )}
          </div>

          {error && (
            <div className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-sm text-fg-red" role="alert">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:opacity-85"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 rounded-xl bg-solid-sky px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-sky-hover disabled:cursor-not-allowed disabled:opacity-85"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" />}
              {t('adminSettingsChanges.schedule.submit')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function PlatformSettings() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState([]);
  const [flags, setFlags] = useState([]);

  // Typeahead suggestions from the loaded setting and feature-flag rows.
  const platformSettingSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const setting of settings) {
      const id = `setting:${setting.key}`;
      if (!setting.key || seen.has(id)) continue;
      seen.add(id);
      items.push({ id, title: setting.key, meta: setting.label || undefined });
    }
    for (const flag of flags) {
      const id = `flag:${flag.key}`;
      if (!flag.key || seen.has(id)) continue;
      seen.add(id);
      items.push({ id, title: flag.key, meta: flag.label || 'feature flag' });
    }
    return items;
  }, [settings, flags]);
  const [editing, setEditing] = useState({});
  const [saving, setSaving] = useState(null);
  const [message, setMessage] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [flagUpdating, setFlagUpdating] = useState(null);
  const [lastLoadedAt, setLastLoadedAt] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState('all');
  const [pendingFlag, setPendingFlag] = useState(null);
  const [pendingRollback, setPendingRollback] = useState(null);
  const [rollbacking, setRollbacking] = useState(null);
  const [activeTab, setActiveTab] = useState('direct');
  const [changeRequests, setChangeRequests] = useState([]);
  const [changesLoaded, setChangesLoaded] = useState(false);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState('');
  const [proposeTarget, setProposeTarget] = useState(null);
  const [previewRequest, setPreviewRequest] = useState(null);
  const [scheduleRequest, setScheduleRequest] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const { allowed: canApprove } = useHasGrant('approve_settings');

  const loadChangeRequests = useCallback(async () => {
    setChangesLoading(true);
    setChangesError('');
    try {
      const { data: payload } = await adminApi.get(CHANGES_API_BASE);
      setChangeRequests(normalizeChangeList(payload));
      setChangesLoaded(true);
    } catch (err) {
      setChangesError(err.response?.data?.error || t('adminSettingsChanges.toast.loadFailed'));
    } finally {
      setChangesLoading(false);
    }
  }, [t]);

  useEffect(() => {
    if (activeTab !== 'direct' && !changesLoaded && !changesLoading) {
      loadChangeRequests();
    }
  }, [activeTab, changesLoaded, changesLoading, loadChangeRequests]);

  const finishChangeMutation = (toastTextKey) => {
    setProposeTarget(null);
    setPreviewRequest(null);
    setScheduleRequest(null);
    setRejectTarget(null);
    setCancelTarget(null);
    setMessage({ type: 'success', textKey: toastTextKey });
    loadChangeRequests();
  };

  const openProposeForSetting = (setting) => {
    setProposeTarget({
      kind: 'setting',
      key: setting.key,
      currentValue: setting.value,
      valueType: setting.value_type,
    });
  };

  const openProposeForFlag = (flag) => {
    setProposeTarget({
      kind: 'flag',
      key: flag.key,
      currentValue: flag.enabled ? 'true' : 'false',
      valueType: 'boolean',
    });
  };

  const { data, loading, error: fetchError, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/settings', { signal });
    return payload;
  }, []);

  useEffect(() => {
    if (!data) return;
    setSettings(data.settings || []);
    setFlags(data.flags || []);
    const editMap = {};
    (data.settings || []).forEach((setting) => {
      editMap[setting.key] = setting.value;
    });
    setEditing(editMap);
    setLastLoadedAt(new Date());
    setLoadError('');
  }, [data]);

  useEffect(() => {
    if (loading || !fetchError) return;
    setLoadError(t('superPlatformSettings.errorLoadFull'));
    setMessage({ type: 'error', textKey: 'superPlatformSettings.errorLoadShort' });
  }, [fetchError, loading, t]);

  useEffect(() => {
    if (!loading) setRefreshing(false);
  }, [loading]);

  const silentRefresh = () => {
    setLoadError('');
    setMessage(null);
    setRefreshing(true);
    reload();
  };

  const retryLoad = () => {
    setLoadError('');
    setMessage(null);
    reload();
  };

  const filterText = query.trim().toLowerCase();
  const matchesQuery = (item) => (
    !filterText || `${item.key} ${item.description || ''}`.toLowerCase().includes(filterText)
  );

  const filteredSettings = useMemo(() => settings.filter((setting) => {
    if (filterMode === 'flags') return false;
    const dirty = String(editing[setting.key] ?? setting.value) !== String(setting.value);
    return (filterMode !== 'changed' || dirty) && matchesQuery(setting);
  }), [settings, editing, filterMode, filterText]);

  const filteredFlags = useMemo(() => flags.filter((flag) => (
    filterMode !== 'changed' && matchesQuery(flag)
  )), [flags, filterMode, filterText]);

  const saveSetting = async (key) => {
    setSaving(key);
    setMessage(null);
    try {
      const { status } = await adminApi.put(`/admin/settings/${key}`, { value: editing[key] });
      if (status === 202) {
        // Review P2-1-F06: direct edits now propose a change request instead
        // of applying immediately. A second admin must approve it; revert the
        // local edit and refresh the change-request queue.
        resetSetting(key);
        setMessage({ type: 'success', textKey: 'superPlatformSettings.proposedKey', textParams: { key } });
        loadChangeRequests();
      } else {
        setSettings((prev) => prev.map((setting) => (
          setting.key === key ? { ...setting, value: editing[key] } : setting
        )));
        setMessage({ type: 'success', textKey: 'superPlatformSettings.savedKey', textParams: { key } });
      }
    } catch (err) {
      setMessage({
        type: 'error',
        text: err.response?.data?.error,
        textKey: 'superPlatformSettings.saveFailed',
      });
    } finally {
      setSaving(null);
    }
  };

  const resetSetting = (key) => {
    const saved = settings.find((setting) => setting.key === key);
    if (!saved) return;
    setEditing((prev) => ({ ...prev, [key]: saved.value }));
    setMessage(null);
  };

  const resetAll = () => {
    const savedValues = {};
    settings.forEach((setting) => {
      savedValues[setting.key] = setting.value;
    });
    setEditing(savedValues);
    setMessage({ type: 'success', textKey: 'superPlatformSettings.discarded' });
  };

  const rollbackSetting = async (key) => {
    setRollbacking(`setting:${key}`);
    setMessage(null);
    try {
      const { status, data: result } = await adminApi.post(`/admin/settings/${key}/rollback`);
      if (status === 202) {
        // ADM-034: rollback now proposes a change request instead of applying
        // immediately. A second admin must approve it before it takes effect.
        setMessage({ type: 'success', textKey: 'superPlatformSettings.proposedKey', textParams: { key } });
        loadChangeRequests();
      } else {
        setSettings((prev) => prev.map((setting) => (
          setting.key === key ? { ...setting, value: result.value } : setting
        )));
        setEditing((prev) => ({ ...prev, [key]: result.value }));
        setMessage({ type: 'success', textKey: 'superPlatformSettings.rolledBack', textParams: { key } });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.error, textKey: 'superPlatformSettings.rollbackFailed' });
      throw err;
    } finally {
      setRollbacking(null);
    }
  };

  const rollbackFlag = async (key) => {
    setRollbacking(`flag:${key}`);
    setMessage(null);
    try {
      const { status, data: result } = await adminApi.post(`/admin/feature-flags/${key}/rollback`);
      if (status === 202) {
        // ADM-034: rollback now proposes a change request instead of applying
        // immediately. A second admin must approve it before it takes effect.
        setMessage({ type: 'success', textKey: 'superPlatformSettings.proposedKey', textParams: { key } });
        loadChangeRequests();
      } else {
        setFlags((prev) => prev.map((flag) => (
          flag.key === key ? { ...flag, enabled: result.enabled } : flag
        )));
        setMessage({ type: 'success', textKey: 'superPlatformSettings.flagRolledBack', textParams: { key } });
      }
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.error, textKey: 'superPlatformSettings.rollbackFailed' });
      throw err;
    } finally {
      setRollbacking(null);
    }
  };

  const saveAll = async () => {
    const dirtySettings = settings.filter((setting) => (
      String(editing[setting.key] ?? setting.value) !== String(setting.value)
    ));
    if (!dirtySettings.length) return;

    setSaving('__all__');
    setMessage(null);
    let savedCount = 0;
    let proposedCount = 0;
    try {
      for (const setting of dirtySettings) {
        const { status } = await adminApi.put(`/admin/settings/${setting.key}`, { value: editing[setting.key] });
        if (status === 202) {
          // Review P2-1-F06: proposed, not applied; revert the local edit.
          proposedCount += 1;
          resetSetting(setting.key);
        } else {
          savedCount += 1;
          setSettings((prev) => prev.map((item) => (
            item.key === setting.key ? { ...item, value: editing[setting.key] } : item
          )));
        }
      }
      if (proposedCount > 0) loadChangeRequests();
      if (proposedCount > 0 && savedCount === 0) {
        setMessage({ type: 'success', textKey: 'superPlatformSettings.proposedCount', textParams: { count: proposedCount } });
      } else {
        setMessage({ type: 'success', textKey: 'superPlatformSettings.savedCount', textParams: { count: savedCount } });
      }
    } catch (err) {
      setMessage({
        type: 'error',
        text: err.response?.data?.error,
        textKey: 'superPlatformSettings.partialSave',
        textParams: { saved: savedCount },
      });
    } finally {
      setSaving(null);
    }
  };

  const toggleFlag = async (key, current) => {
    setMessage(null);
    setFlagUpdating(key);
    try {
      const { status } = await adminApi.put(`/admin/feature-flags/${key}`, { enabled: !current });
      if (status === 202) {
        // Review P2-1-F06: proposed, not applied; the flag keeps its current
        // value until a second admin approves the change request.
        setMessage({ type: 'success', textKey: 'superPlatformSettings.flagProposed', textParams: { key } });
        loadChangeRequests();
      } else {
        setFlags((prev) => prev.map((flag) => (
          flag.key === key ? { ...flag, enabled: !current } : flag
        )));
        setMessage({ type: 'success', textKey: 'superPlatformSettings.flagUpdated', textParams: { key } });
      }
    } catch (err) {
      setMessage({
        type: 'error',
        text: err.response?.data?.error,
        textKey: 'superPlatformSettings.updateFailed',
      });
    } finally {
      setFlagUpdating(null);
    }
  };

  const groupedSettings = useMemo(() => {
    const groups = { fees: [], jobs: [], system: [] };
    filteredSettings.forEach((setting) => {
      groups[inferredSection(setting)].push(setting);
    });
    return groups;
  }, [filteredSettings]);

  const changedCount = useMemo(() => countChanged(settings, editing), [settings, editing]);
  const enabledFlagsCount = flags.filter((flag) => flag.enabled).length;

  const proposedRequests = useMemo(
    () => changeRequests.filter((request) => PROPOSED_STATUSES.includes(request.status)),
    [changeRequests],
  );
  const historyRequests = useMemo(
    () => changeRequests.filter((request) => HISTORY_STATUSES.includes(request.status)),
    [changeRequests],
  );

  const hasFilteredResults = filteredSettings.length > 0 || filteredFlags.length > 0;

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 py-12">
        <div className="rounded-3xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] px-6 py-5 text-center text-fg-gray dark:text-gray-400">
          <Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin text-fg-orange-muted" />
          {t('superPlatformSettings.loading')}
        </div>
      </div>
    );
  }

  if (loadError && settings.length === 0 && flags.length === 0) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6 py-12">
        <div className="max-w-md rounded-3xl border border-line-red-500/65 bg-red-500/10 px-6 py-6 text-center">
          <AlertTriangle className="mx-auto mb-3 h-6 w-6 text-fg-red" />
          <p className="text-sm text-fg-red-strong">{loadError}</p>
          <button
            type="button"
            onClick={retryLoad}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
          >
            <RefreshCw className="h-4 w-4" />
            {t('superPlatformSettings.tryAgain')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-transparent px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="overflow-hidden rounded-[30px] border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-12151c via-surf-hex-0f1218 to-surf-hex-0b0d11">
          <div className="grid gap-6 p-5 lg:grid-cols-[minmax(0,1.25fr)_360px] lg:p-7">
            <div className="space-y-5">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-line-orange-500/60 bg-orange-500/12">
                  <Wrench className="h-5 w-5 text-fg-orange-muted" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-fg-orange/80">{t('superPlatformSettings.eyebrow')}</p>
                  <h1 className="mt-1 text-3xl font-semibold text-gray-900 dark:text-white">{t('superPlatformSettings.title')}</h1>
                  <p className="mt-3 max-w-2xl text-sm leading-7 text-gray-700 dark:text-gray-300">
                    {t('superPlatformSettings.intro')}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                <OverviewCard
                  icon={Wrench}
                  label={t('superPlatformSettings.cardSettings')}
                  value={settings.length}
                  hint={t('superPlatformSettings.cardSettingsHint')}
                  color="text-fg-sky"
                />
                <OverviewCard
                  icon={Sparkles}
                  label={t('superPlatformSettings.cardFlags')}
                  value={flags.length}
                  hint={t('superPlatformSettings.cardFlagsHint')}
                  color="text-fg-violet"
                />
                <OverviewCard
                  icon={AlertTriangle}
                  label={t('superPlatformSettings.cardUnsaved')}
                  value={changedCount}
                  hint={t('superPlatformSettings.cardUnsavedHint')}
                  color={changedCount > 0 ? 'text-fg-orange' : 'text-fg-emerald'}
                />
                <OverviewCard
                  icon={ToggleLeft}
                  label={t('superPlatformSettings.cardFlagsOn')}
                  value={enabledFlagsCount}
                  hint={t('superPlatformSettings.cardFlagsOnHint')}
                  color="text-fg-emerald"
                />
              </div>
            </div>

            <div className="rounded-[26px] border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-5">
              <div className="mb-4 flex items-center gap-2">
                <Building2 className="h-4 w-4 text-fg-orange-muted" />
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('superPlatformSettings.notesTitle')}</p>
              </div>
              <div className="space-y-3 text-sm leading-6 text-gray-700 dark:text-gray-300">
                <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 p-4">
                  {t('superPlatformSettings.note1')}
                </div>
                <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 p-4">
                  {t('superPlatformSettings.note2')}
                </div>
                <div className="rounded-2xl border border-line-orange-500/55 bg-orange-500/8 p-4 text-fg-orange-strong">
                  {t('superPlatformSettings.note3')}
                </div>
              </div>
            </div>
          </div>
        </div>

        <MessageBanner message={message} />

        <nav aria-label={t('adminSettingsChanges.tabs.direct')} className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-surf-hex-0f1117 p-2">
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            {[
              { id: 'direct', labelKey: 'adminSettingsChanges.tabs.direct', icon: Wrench, count: null },
              { id: 'proposed', labelKey: 'adminSettingsChanges.tabs.proposed', icon: ClipboardList, count: proposedRequests.length },
              { id: 'history', labelKey: 'adminSettingsChanges.tabs.history', icon: History, count: historyRequests.length },
            ].map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-line-orange-500 ${
                    selected
                      ? 'border-line-orange-500/85 bg-orange-500/12 text-fg-orange-strong'
                      : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400 hover:border-gray-500 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {t(tab.labelKey)}
                  {tab.count !== null && (
                    <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] ${selected ? 'bg-orange-500/20 text-fg-orange-strong' : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400'}`}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {activeTab === 'direct' ? (
          <>
        <section className="sticky top-0 z-20 rounded-2xl border border-gray-200 dark:border-gray-800 bg-surf-hex-0f1117/95 p-3 shadow-xl shadow-black/10 backdrop-blur">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">{t('superPlatformSettings.searchSr')}</span>
              <SuggestDropdown
                id="platform-settings-search"
                items={platformSettingSuggestItems}
                value={query}
                onQueryChange={setQuery}
                onSelect={(item) => setQuery(item.title || '')}
                recentsKey="oxsteed_admin_platform_settings_search_recents"
                placeholder={t('superPlatformSettings.searchPlaceholder')}
                ariaLabel={t('superPlatformSettings.searchPlaceholder')}
                className="sd-admin-dark"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label={t('superPlatformSettings.clearSearch')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-fg-gray-muted hover:text-gray-900 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </label>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('superPlatformSettings.filtersLabel')}>
              {[
                { value: 'all', labelKey: 'superPlatformSettings.filterAll', count: settings.length + flags.length },
                { value: 'changed', labelKey: 'superPlatformSettings.filterChanged', count: changedCount },
                { value: 'flags', labelKey: 'superPlatformSettings.filterFlags', count: flags.length },
              ].map((filter) => (
                <button
                  key={filter.value}
                  type="button"
                  onClick={() => setFilterMode(filter.value)}
                  aria-pressed={filterMode === filter.value}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-line-orange-500 ${filterMode === filter.value ? 'border-line-orange-500/85 bg-orange-500/12 text-fg-orange-strong' : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-fg-gray dark:text-gray-400 hover:border-gray-500 hover:text-gray-900 dark:hover:text-white'}`}
                >
                  {t(filter.labelKey)} <span className="ml-1 text-[10px] opacity-70">{filter.count}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={silentRefresh}
                disabled={refreshing || saving !== null || flagUpdating !== null}
                title={t('superPlatformSettings.reloadTitle')}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:cursor-not-allowed disabled:opacity-85"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                {t('superPlatformSettings.refresh')}
              </button>
              <button
                type="button"
                onClick={saveAll}
                disabled={changedCount === 0 || saving !== null || flagUpdating !== null}
                className="inline-flex items-center gap-2 rounded-xl bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid transition hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85"
              >
                {saving === '__all__' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {t('superPlatformSettings.saveChanges')}{changedCount > 0 ? ` (${changedCount})` : ''}
              </button>
              <button
                type="button"
                onClick={resetAll}
                disabled={changedCount === 0 || saving !== null || flagUpdating !== null}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:cursor-not-allowed disabled:opacity-85"
              >
                <RotateCcw className="h-4 w-4" />
                {t('superPlatformSettings.discardChanges')}
              </button>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-fg-gray-muted">
            <span>{filterText ? t('superPlatformSettings.matching', { count: filteredSettings.length + filteredFlags.length }) : t('superPlatformSettings.totalControls', { count: settings.length + flags.length })}</span>
            <span>{lastLoadedAt ? t('superPlatformSettings.lastRefreshed', { time: lastLoadedAt.toLocaleTimeString() }) : t('superPlatformSettings.notRefreshed')}</span>
          </div>
        </section>

        {filterMode !== 'flags' && (
          <div className="grid gap-5 xl:grid-cols-2">
            {Object.entries(SECTION_CONFIG).map(([sectionKey, config]) => (
              <SettingsSection
                key={sectionKey}
                sectionKey={sectionKey}
                config={config}
                settings={groupedSettings[sectionKey]}
                editing={editing}
                setEditing={setEditing}
                onSave={saveSetting}
                onReset={resetSetting}
                onRollback={(key) => setPendingRollback({ kind: 'setting', key })}
                onPropose={openProposeForSetting}
                saving={saving}
                rollbacking={rollbacking}
              />
            ))}
          </div>
        )}

        <section className="rounded-[30px] border border-gray-200 dark:border-gray-800 bg-surf-hex-0f1117 p-5 lg:p-6">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <div className="mb-3 flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line-indigo-500/55 bg-indigo-500/10">
                  <ToggleLeft className="h-5 w-5 text-fg-indigo" />
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('superPlatformSettings.rolloutsEyebrow')}</p>
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('superPlatformSettings.flagsTitle')}</h2>
                </div>
              </div>
              <p className="max-w-2xl text-sm leading-6 text-gray-700 dark:text-gray-300">
                {t('superPlatformSettings.flagsIntro')}
              </p>
            </div>
            <div className="hidden rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] px-3 py-2 text-xs text-fg-gray dark:text-gray-400 lg:block">
              {t('superPlatformSettings.enabledCount', { count: enabledFlagsCount })}
            </div>
          </div>

          <div className="space-y-3">
            {filteredFlags.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/25 dark:bg-gray-950/25 px-4 py-8 text-center text-sm text-fg-gray-muted">
                {t('superPlatformSettings.noFlagsMatch')}
              </div>
            ) : filteredFlags.map((flag) => (
              <FeatureFlagRow
                key={flag.key}
                flag={flag}
                updating={flagUpdating === flag.key}
                rollbacking={rollbacking === `flag:${flag.key}`}
                onToggle={() => setPendingFlag({ key: flag.key, current: flag.enabled })}
                onRollback={() => setPendingRollback({ kind: 'flag', key: flag.key })}
                onPropose={openProposeForFlag}
              />
            ))}
          </div>
        </section>
        {!hasFilteredResults && (
          <div className="rounded-2xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/25 dark:bg-gray-950/25 px-4 py-10 text-center text-sm text-fg-gray-muted">
            {t('superPlatformSettings.noControlsMatch', { query })}
          </div>
        )}
          </>
        ) : (
          <section className="rounded-[30px] border border-gray-200 dark:border-gray-800 bg-surf-hex-0f1117 p-5 lg:p-6">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="mb-3 flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line-sky-500/55 bg-sky-500/10">
                    {activeTab === 'proposed'
                      ? <ClipboardList className="h-5 w-5 text-fg-sky" />
                      : <History className="h-5 w-5 text-fg-sky" />}
                  </div>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
                      {t(activeTab === 'proposed' ? 'adminSettingsChanges.tabs.proposed' : 'adminSettingsChanges.tabs.history')}
                    </p>
                    <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                      {t(activeTab === 'proposed' ? 'adminSettingsChanges.tabs.proposed' : 'adminSettingsChanges.tabs.history')}
                    </h2>
                  </div>
                </div>
                {activeTab === 'proposed' && (
                  <p className="max-w-2xl text-sm leading-6 text-gray-700 dark:text-gray-300">
                    {t('adminSettingsChanges.tabHint')}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={loadChangeRequests}
                disabled={changesLoading}
                title={t('superPlatformSettings.reloadTitle')}
                className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 transition hover:border-gray-500 hover:text-gray-900 dark:hover:text-white disabled:cursor-not-allowed disabled:opacity-85"
              >
                <RefreshCw className={`h-4 w-4 ${changesLoading ? 'animate-spin' : ''}`} />
                {t('superPlatformSettings.refresh')}
              </button>
            </div>

            <ChangeRequestList
              requests={activeTab === 'proposed' ? proposedRequests : historyRequests}
              loading={changesLoading && !changesLoaded}
              error={changesError}
              emptyKey={activeTab === 'proposed' ? 'adminSettingsChanges.proposedEmpty' : 'adminSettingsChanges.historyEmpty'}
              canApprove={canApprove}
              onRetry={loadChangeRequests}
              onPreview={setPreviewRequest}
              onReject={setRejectTarget}
              onSchedule={setScheduleRequest}
              onCancel={setCancelTarget}
            />
          </section>
        )}
      </div>

      <ConfirmDialog
        open={!!pendingFlag}
        title={t('superPlatformSettings.flagConfirmTitle')}
        message={pendingFlag
          ? t('superPlatformSettings.flagConfirmMessage', {
            flag: prettifyKey(pendingFlag.key),
            state: pendingFlag.current ? t('superPlatformSettings.disabledOption') : t('superPlatformSettings.enabledOption'),
          })
          : ''}
        confirmLabel={t('superPlatformSettings.flagConfirmButton')}
        onConfirm={async () => { await toggleFlag(pendingFlag.key, pendingFlag.current); }}
        onClose={() => setPendingFlag(null)}
      />
      <ConfirmDialog
        open={!!pendingRollback}
        title={t('superPlatformSettings.rollbackConfirmTitle')}
        message={pendingRollback
          ? t('superPlatformSettings.rollbackConfirmMessage', { name: prettifyKey(pendingRollback.key) })
          : ''}
        confirmLabel={t('superPlatformSettings.rollbackConfirmButton')}
        danger
        onConfirm={async () => {
          if (pendingRollback.kind === 'setting') await rollbackSetting(pendingRollback.key);
          else await rollbackFlag(pendingRollback.key);
        }}
        onClose={() => setPendingRollback(null)}
      />

      {proposeTarget && (
        <ProposeChangeModal
          target={proposeTarget}
          onClose={() => setProposeTarget(null)}
          onSubmitted={() => finishChangeMutation('adminSettingsChanges.toast.proposed')}
        />
      )}

      {previewRequest && (
        <ImpactPreviewModal
          request={previewRequest}
          canApprove={canApprove}
          onClose={() => setPreviewRequest(null)}
          onApproved={() => finishChangeMutation('adminSettingsChanges.toast.approved')}
          onRequestReject={() => {
            setRejectTarget(previewRequest);
            setPreviewRequest(null);
          }}
        />
      )}

      {scheduleRequest && (
        <ScheduleChangeModal
          request={scheduleRequest}
          onClose={() => setScheduleRequest(null)}
          onScheduled={() => finishChangeMutation('adminSettingsChanges.toast.scheduled')}
        />
      )}

      <ConfirmDialog
        open={!!rejectTarget}
        title={t('adminSettingsChanges.buttons.reject')}
        message={rejectTarget ? prettifyKey(rejectTarget.key || '') : ''}
        confirmLabel={t('adminSettingsChanges.buttons.reject')}
        danger
        requireReason
        reasonLabel={t('adminSettingsChanges.fieldReason')}
        onConfirm={async (reason) => {
          await adminApi.post(`${CHANGES_API_BASE}/${rejectTarget.id}/reject`, { reason });
          finishChangeMutation('adminSettingsChanges.toast.rejected');
        }}
        onClose={() => setRejectTarget(null)}
      />

      <ConfirmDialog
        open={!!cancelTarget}
        title={t('adminSettingsChanges.buttons.cancelRequest')}
        message={cancelTarget ? prettifyKey(cancelTarget.key || '') : ''}
        confirmLabel={t('adminSettingsChanges.buttons.cancelRequest')}
        danger
        onConfirm={async () => {
          await adminApi.post(`${CHANGES_API_BASE}/${cancelTarget.id}/cancel`, {});
          finishChangeMutation('adminSettingsChanges.toast.cancelled');
        }}
        onClose={() => setCancelTarget(null)}
      />
    </div>
  );
}
