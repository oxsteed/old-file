import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { getTeamCatalog, setMembershipOverrides } from '../../api/vortex';
import { ACCESS_CHANGED_EVENT } from '../../hooks/useAccessProjection';
import BusinessWorkspaceDialog from './BusinessWorkspaceDialog';
import '../../styles/BusinessTeamSecondary.css';

// S-08: per-member permission overrides. Keep the complete existing override
// payload (including retained codes absent from the current display catalog);
// never interpret a failed/malformed catalog as an empty replacement.
const ERROR_KEY_BY_CODE = {
  unknown_permission_code: 'businessHub.permissionsEditor.errorUnknownCode',
  override_expiry_in_past: 'businessHub.permissionsEditor.errorPastExpiry',
  invalid_override_expiry: 'businessHub.permissionsEditor.errorPastExpiry',
  cannot_grant_above_level: 'businessHub.permissionsEditor.errorAboveLevel',
  target_rank_too_high: 'businessHub.permissionsEditor.errorRank',
  cannot_edit_own_overrides: 'businessHub.permissionsEditor.errorOwn',
};
const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const validCatalog = (data, role) => record(data) &&
  Array.isArray(data.roles) && data.roles.every(r => record(r) && typeof r.code === 'string' && Array.isArray(r.permissions) && r.permissions.every(code => typeof code === 'string')) &&
  data.roles.some(r => r.code === role) &&
  Array.isArray(data.permissions) && data.permissions.every(p => record(p) && typeof p.code === 'string' && p.code);
const validOverrides = value => value == null || (Array.isArray(value) && value.every(row =>
  record(row) && typeof row.permission_code === 'string' && ['allow','deny'].includes(row.effect)));

export default function MemberPermissionsEditor({ businessId, member, onClose, onSaved }) {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [choices, setChoices] = useState({});
  const [details, setDetails] = useState({});
  const [original, setOriginal] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const savingLock = useRef(false);
  const mounted = useRef(false);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    mounted.current = true;
    const invalidate = () => { generation.current += 1; close.current(); };
    window.addEventListener(ACCESS_CHANGED_EVENT, invalidate);
    return () => { mounted.current = false; generation.current += 1; window.removeEventListener(ACCESS_CHANGED_EVENT, invalidate); };
  }, []);

  useEffect(() => {
    const seq = ++generation.current;
    const current = () => mounted.current && seq === generation.current;
    setCatalog(null); setLoadFailed(false); setError(''); setChoices({}); setDetails({}); setOriginal('');
    getTeamCatalog(businessId)
      .then(data => {
        if (!current()) return;
        if (!validCatalog(data, member.role) || !validOverrides(member.overrides)) throw new Error('Invalid permission catalog');
        const initialChoices = {}, initialDetails = {};
        for (const o of member.overrides || []) {
          initialChoices[o.permission_code] = o.effect;
          initialDetails[o.permission_code] = {
            reason: o.reason || '',
            expires_at: o.expires_at ? String(o.expires_at).slice(0, 16) : '',
          };
        }
        setCatalog(data); setChoices(initialChoices); setDetails(initialDetails);
        setOriginal(JSON.stringify([initialChoices, initialDetails]));
      })
      .catch(() => { if (current()) setLoadFailed(true); });
    return () => { generation.current += 1; };
  }, [businessId, member, reload]);

  const roleDefaults = useMemo(() => {
    if (!catalog) return new Set();
    return new Set(catalog.roles.find(r => r.code === member.role).permissions);
  }, [catalog, member.role]);
  const groups = useMemo(() => {
    if (!catalog) return [];
    const byGroup = new Map();
    for (const p of catalog.permissions) {
      const key = p.group_key || 'general';
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(p);
    }
    return [...byGroup.entries()].sort(([a],[b]) => a.localeCompare(b));
  }, [catalog]);
  const memberName = member.first_name ? `${member.first_name} ${member.last_name || ''}`.trim() : (member.member_email || member.invite_email || '');
  const dirty = Boolean(catalog && original !== JSON.stringify([choices, details]));

  async function handleSave() {
    if (!catalog?.permissions.length || loadFailed || savingLock.current) return;
    const seq = generation.current;
    const current = () => mounted.current && seq === generation.current;
    savingLock.current = true; setSaving(true); setError('');
    try {
      const overrides = [];
      for (const [code, effect] of Object.entries(choices)) {
        if (effect !== 'allow' && effect !== 'deny') continue;
        const entry = { permission_code: code, effect };
        const d = details[code] || {};
        if (d.reason && d.reason.trim()) entry.reason = d.reason.trim();
        if (d.expires_at) {
          const expiration = new Date(d.expires_at);
          if (Number.isNaN(expiration.getTime())) { setError(t('businessHub.permissionsEditor.errorPastExpiry')); return; }
          entry.expires_at = expiration.toISOString();
        }
        overrides.push(entry);
      }
      await setMembershipOverrides(businessId, member.id, overrides);
      if (current()) { toast.success(t('businessHub.permissionsEditor.saved')); onSaved(); }
    } catch (err) {
      if (!current()) return;
      const code = err?.response?.data?.code;
      const key = code && ERROR_KEY_BY_CODE[code];
      setError(key ? t(key) : (err?.response?.data?.error || t('businessHub.permissionsEditor.saveError')));
      if ([401,403,404].includes(err?.response?.status)) { setCatalog(null); setLoadFailed(true); }
    } finally {
      savingLock.current = false;
      if (mounted.current) setSaving(false);
    }
  }

  return <BusinessWorkspaceDialog title={t('businessHub.permissionsEditor.title')} onClose={onClose} busy={saving} dirty={dirty}>
    <div className="bh-member-permissions">
      <p className="bh-permission-member">{memberName}</p>
      <p className="bh-permission-help">{t('businessHub.permissionsEditor.description')}</p>
      {loadFailed ? (
        <div className="bh-team-secondary-error" role="alert"><p>{t('businessHub.permissionsEditor.loadError')}</p>
          <button type="button" className="bh-btn" onClick={() => setReload(value => value + 1)} data-track-private>{t('common.retry')}</button></div>
      ) : !catalog ? (
        <p className="bh-team-secondary-state" role="status">{t('businessHub.permissionsEditor.loading')}</p>
      ) : groups.length === 0 ? (
        <p className="bh-team-secondary-state">{t('common.noResults')}</p>
      ) : (
        <div className="bh-permission-groups">
          {groups.map(([groupKey, perms]) => (
            <section key={groupKey} className="bh-permission-group">
              <h3>{groupKey}</h3>
              {perms.map(p => {
                const choice = choices[p.code] || 'inherit';
                const overridden = choice === 'allow' || choice === 'deny';
                const d = details[p.code] || {};
                const issuedStatementRead = p.code === 'statements.view';
                const permissionLabel = issuedStatementRead ? t('statementCenter.delegatedReadPermission') : p.code;
                return <div key={p.code} className="bh-permission-card">
                  <div className="bh-permission-row">
                    <div className="bh-permission-description">
                      <strong>{permissionLabel}</strong>
                      {!issuedStatementRead && p.description && <p>{p.description}</p>}
                    </div>
                    <span className={`ox-status-pill ox-tone-${roleDefaults.has(p.code) ? 'success' : 'neutral'}`}>
                      {roleDefaults.has(p.code) ? t('businessHub.permissionsEditor.roleDefaultOn') : t('businessHub.permissionsEditor.roleDefaultOff')}
                    </span>
                    <select className="bh-select" aria-label={permissionLabel} value={choice}
                      onChange={e => setChoices(prev => ({ ...prev, [p.code]: e.target.value }))}>
                      <option value="inherit">{t('businessHub.permissionsEditor.inherit')}</option>
                      <option value="allow">{t('businessHub.permissionsEditor.allow')}</option>
                      <option value="deny">{t('businessHub.permissionsEditor.deny')}</option>
                    </select>
                  </div>
                  {overridden && <div className="bh-permission-details">
                    <label>{t('businessHub.permissionsEditor.reasonPlaceholder')}
                      <input type="text" value={d.reason || ''} placeholder={t('businessHub.permissionsEditor.reasonPlaceholder')}
                        onChange={e => setDetails(prev => ({ ...prev, [p.code]: { ...(prev[p.code] || {}), reason: e.target.value } }))}/>
                    </label>
                    <label>{t('businessHub.permissionsEditor.expiresLabel')}
                      <input type="datetime-local" value={d.expires_at || ''}
                        onChange={e => setDetails(prev => ({ ...prev, [p.code]: { ...(prev[p.code] || {}), expires_at: e.target.value } }))}/>
                    </label>
                  </div>}
                </div>;
              })}
            </section>
          ))}
        </div>
      )}
      {error && <p className="bh-team-secondary-error" role="alert">{error}</p>}
      <div className="bh-modal-actions">
        <button type="button" className="bh-btn" data-workspace-dialog-cancel data-track="ui.0257a72f45.1">{t('businessHub.btnCancel')}</button>
        <button type="button" className="bh-btn primary" onClick={handleSave} disabled={saving || !catalog?.permissions.length || loadFailed} data-track="ui.0257a72f45.2">
          {saving ? t('businessHub.permissionsEditor.saving') : t('businessHub.permissionsEditor.save')}
        </button>
      </div>
    </div>
  </BusinessWorkspaceDialog>;
}
