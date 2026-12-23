import { useState, useEffect } from 'react';
import { Filter, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Filter bar for the user-action audit log.
 *
 * Props:
 *   value        – current filter object
 *   onChange     – called with new filter (debounced apply via Apply button)
 *   regions      – optional list of {id,name} for region dropdown
 */
const ACTION_TYPES = [
  '',
  'create_user',
  'edit_email',
  'edit_password',
  'edit_first_name',
  'edit_last_name',
  'edit_phone',
  'edit_role',
  'edit_membership_tier',
  'edit_subscription_status',
  'edit_is_active',
  'edit_email_verified',
  'edit_is_verified',
  'edit_background_check_passed',
  'edit_city',
  'edit_state',
  'edit_zip_code',
];

export default function AuditLogFilter({ value, onChange, regions = [] }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(value);
  useEffect(() => { setDraft(value); }, [value]);

  const setField = (k, v) => setDraft(d => ({ ...d, [k]: v }));

  const apply = () => onChange({ ...draft });
  const clear = () => {
    const empty = {
      admin_id: '', target_user_id: '', action_type: '',
      region_id: '', from_date: '', to_date: '',
    };
    setDraft(empty);
    onChange(empty);
  };

  const inputCls =
    'w-full px-2 py-1.5 rounded bg-surf-gray-900 border border-line-gray-700 ' +
    'text-fg-gray-strong text-sm focus:outline-none focus:border-line-orange-500';
  const labelCls = 'block text-xs text-fg-gray-muted mb-1';

  return (
    <div className="rounded-lg border border-line-gray-800 bg-surf-gray-950 p-4 mb-4">
      <div className="flex items-center gap-2 mb-3">
        <Filter size={14} className="text-fg-gray-muted" />
        <span className="text-sm font-medium text-fg-gray">{t('auditLogFilter.filter')}</span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        <div>
          <label className={labelCls}>{t('auditLogFilter.adminUserId')}</label>
          <input
            className={inputCls}
            value={draft.admin_id || ''}
            onChange={e => setField('admin_id', e.target.value)}
            placeholder={t('auditLogFilter.idPlaceholder')}
          />
        </div>
        <div>
          <label className={labelCls}>{t('auditLogFilter.targetUserId')}</label>
          <input
            className={inputCls}
            value={draft.target_user_id || ''}
            onChange={e => setField('target_user_id', e.target.value)}
            placeholder={t('auditLogFilter.idPlaceholder')}
          />
        </div>
        <div>
          <label className={labelCls}>{t('auditLogFilter.actionType')}</label>
          <select
            className={inputCls}
            value={draft.action_type || ''}
            onChange={e => setField('action_type', e.target.value)}
          >
            {ACTION_TYPES.map(a => (
              <option key={a} value={a}>{a || t('auditLogFilter.any')}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>{t('auditLogFilter.region')}</label>
          <select
            className={inputCls}
            value={draft.region_id || ''}
            onChange={e => setField('region_id', e.target.value)}
          >
            <option value="">{t('auditLogFilter.any')}</option>
            {regions.map(r => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={labelCls}>{t('auditLogFilter.fromDate')}</label>
          <input
            type="date"
            className={inputCls}
            value={draft.from_date || ''}
            onChange={e => setField('from_date', e.target.value)}
          />
        </div>
        <div>
          <label className={labelCls}>{t('auditLogFilter.toDate')}</label>
          <input
            type="date"
            className={inputCls}
            value={draft.to_date || ''}
            onChange={e => setField('to_date', e.target.value)}
          />
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 mt-3">
        <button
          onClick={clear}
          type="button"
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs text-fg-gray-muted hover:text-fg-white"
        >
          <X size={12} />
          {t('auditLogFilter.clear')}
        </button>
        <button
          onClick={apply}
          type="button"
          className="px-3 py-1.5 rounded text-xs font-medium bg-solid-orange hover:bg-solid-orange-hover text-on-solid"
        >
          {t('auditLogFilter.apply')}
        </button>
      </div>
    </div>
  );
}
