// S-20: minors and Fair Workweek for managers. Minor status is a band plus
// the date it ends (never a birth date); schedule changes to published
// shifts inside the notice window are listed as predictability pay owed.
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

export default function StaffLaborRulesPanel({ businessId, staffMembers, staffName }) {
  const { t, i18n } = useTranslation();
  const ids = { staff: useId(), band: useId(), until: useId() };
  const [userId, setUserId] = useState('');
  const [profile, setProfile] = useState({ minor_band: '', minor_until: '' });
  const [changes, setChanges] = useState(null);
  const [profileRead, setProfileRead]=useState({key:null,status:'idle'});
  const [retryProfile,setRetryProfile]=useState(0);
  const selectionKey=JSON.stringify([businessId,userId]);
  const currentSelection=useRef(selectionKey);currentSelection.current=selectionKey;
  const ready=Boolean(userId && profileRead.key===selectionKey && profileRead.status==='ready');
  const saveLock=useRef(false);
  const [saving, setSaving] = useState(false);
  // Portal Phase 5: rule-pack rollout. State is proven or labeled
  // unknown: loading, error with retry, and empty are distinct, never
  // a false zero-store report.
  const [rollout, setRollout] = useState({ status: 'loading', data: null });
  const loadRollout = useCallback(async () => {
    setRollout((r) => ({ status: 'loading', data: r.data }));
    try {
      const res = await api.get(`/businesses/${businessId}/staff/labor-jurisdiction/rollout`);
      if(!res.data?.summary||!Array.isArray(res.data?.stores))throw new Error('Invalid rollout');
      setRollout({ status: 'ok', data: res.data });
    } catch { setRollout({ status: 'error', data: null }); }
  }, [businessId]);
  useEffect(() => { loadRollout(); }, [loadRollout]);
  const exportRollout = () => {
    if (!rollout.data) return;
    const blob = new Blob([JSON.stringify(rollout.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'labor-rule-pack-rollout.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadChanges = useCallback(async () => {
    try { const res = await api.get(`/businesses/${businessId}/staff/schedule-changes`); if(!Array.isArray(res.data?.changes))throw new Error('Invalid schedule changes');setChanges(res.data.changes); }
    catch { setChanges(null); }
  }, [businessId]);
  useEffect(() => { loadChanges(); }, [loadChanges]);
  useEffect(() => {
    if (!userId) { setProfileRead({key:selectionKey,status:'idle'}); return; }
    let active=true;
    const epoch=currentAuthEpoch();
    const current=()=>active&&currentSelection.current===selectionKey&&isCurrentAuthEpoch(epoch);
    setProfileRead({key:selectionKey,status:'loading'});
    api.get(`/businesses/${businessId}/staff/members/${userId}/labor-profile`)
      .then((res) => {
        if (!current())return;
        if (!res.data || !Object.hasOwn(res.data,'profile')) throw new Error('Invalid labor profile');
        setProfile({minor_band:res.data.profile?.minor_band||'',minor_until:String(res.data.profile?.minor_until||'').slice(0,10),updated_at:res.data.profile?.updated_at??null});
        setProfileRead({key:selectionKey,status:'ready'});
      }).catch(()=>{if(current())setProfileRead({key:selectionKey,status:'error'});});
    return ()=>{active=false;};
  }, [businessId,userId,selectionKey,retryProfile]);

  const save = async (e) => {
    e.preventDefault();
    if(!ready||saveLock.current)return;
    const epoch=currentAuthEpoch();
    const current=()=>currentSelection.current===selectionKey&&isCurrentAuthEpoch(epoch);
    saveLock.current=true;setSaving(true);
    try {
      const res=await api.put(`/businesses/${businessId}/staff/members/${userId}/labor-profile`, {
        minor_band: profile.minor_band || null,
        minor_until: profile.minor_band ? profile.minor_until || null : null,
        expected_updated_at: profile.updated_at,
      },{_authEpoch:epoch});
      if(current()){setProfile(p=>({...p,updated_at:res.data?.profile?.updated_at??null}));toast.success(t('businessHub.staffScheduler.labor.saved'));}
    } catch { if(current()){setProfileRead({key:selectionKey,status:'error'});toast.error(t('businessHub.staffScheduler.labor.saveFailed'));} }
    finally { saveLock.current=false;setSaving(false); }
  };

  const nameFor = (id) => { const m = staffMembers.find((x) => x.user_id === id); return m ? staffName(m) : t('businessHub.staffScheduler.labor.formerStaff'); };
  const when = (v) => { try { return new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v)); } catch { return String(v); } };
  const field = { width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' };

  return (
    <div style={{ display: 'grid', gap: '1.5rem' }}>
      <section aria-labelledby={`${ids.staff}-title`} style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1.25rem' }}>
        <h4 id={`${ids.staff}-title`} style={{ margin: '0 0 0.5rem' }}>{t('businessHub.staffScheduler.labor.minorsTitle')}</h4>
        <p style={{ margin: '0 0 1rem', color: 'var(--muted-text)', fontSize: '0.875rem' }}>{t('businessHub.staffScheduler.labor.minorsHelp')}</p>
        <form onSubmit={save} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(12rem, 1fr))', gap: '0.75rem', alignItems: 'end' }} data-track="ui.352c7b6cea.1">
          <div>
            <label htmlFor={ids.staff}>{t('businessHub.staffScheduler.fields.staff')}</label>
            <select id={ids.staff} value={userId} disabled={saving} onChange={(e) => setUserId(e.target.value)} style={field} data-track="business.staff.labor.staff">
              <option value="">{t('businessHub.staffScheduler.fields.staffPlaceholder')}</option>
              {staffMembers.map((m) => <option key={m.user_id} value={m.user_id}>{staffName(m)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={ids.band}>{t('businessHub.staffScheduler.labor.band')}</label>
            <select id={ids.band} value={ready ? profile.minor_band : ''} disabled={!ready || saving} onChange={(e) => setProfile((p) => ({ ...p, minor_band: e.target.value }))} style={field} data-track="business.staff.labor.band">
              <option value="">{t('businessHub.staffScheduler.labor.adult')}</option>
              <option value="under_16">{t('businessHub.staffScheduler.labor.under16')}</option>
              <option value="age_16_17">{t('businessHub.staffScheduler.labor.age1617')}</option>
            </select>
          </div>
          {ready && profile.minor_band && (
            <div>
              <label htmlFor={ids.until}>{t('businessHub.staffScheduler.labor.until')}</label>
              <input id={ids.until} type="date" required disabled={saving} value={profile.minor_until} onChange={(e) => setProfile((p) => ({ ...p, minor_until: e.target.value }))} style={field} data-track="business.staff.labor.until" />
            </div>
          )}
          <button type="submit" disabled={!ready || saving} style={{ padding: '0.6rem 1rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: 600 }} data-track="business.staff.labor.save">
            {t('businessHub.staffScheduler.labor.save')}
          </button>
        </form>
        {userId && !ready && (profileRead.key!==selectionKey || profileRead.status==='loading' ? <p role="status">{t('common.loading')}</p> : <p role="alert">{t('common.failed')} <button type="button" onClick={()=>setRetryProfile(n=>n+1)} data-track-private>{t('food.common.retry')}</button></p>)}
      </section>

      <section aria-labelledby={`${ids.until}-changes`}>
        <h4 id={`${ids.until}-changes`} style={{ margin: '0 0 0.5rem' }}>{t('businessHub.staffScheduler.labor.changesTitle')}</h4>
        <p style={{ margin: '0 0 1rem', color: 'var(--muted-text)', fontSize: '0.875rem' }}>{t('businessHub.staffScheduler.labor.changesHelp')}</p>
        {changes === null ? <p role="alert">{t('common.failed')} <button type="button" onClick={loadChanges} data-track-private>{t('food.common.retry')}</button></p> : changes.length === 0 ? (
          <p style={{ color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.labor.noChanges')}</p>
        ) : (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.5rem' }}>
            {changes.map((c) => (
              <li key={c.id} style={{ border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.75rem', borderInlineStart: c.premium_due ? '4px solid #b45309' : '1px solid var(--border-color)' }}>
                <strong>{nameFor(c.user_id)}</strong> · {t(`businessHub.staffScheduler.labor.change.${c.change_type}`)} · {c.before_state?.shift_date} {c.before_state?.start_time}–{c.before_state?.end_time}
                {c.after_state && <> → {c.after_state.shift_date} {c.after_state.start_time}–{c.after_state.end_time}</>}
                <div style={{ fontSize: '0.8125rem', color: 'var(--muted-text)' }}>
                  {when(c.created_at)} · {c.premium_due
                    ? t('businessHub.staffScheduler.labor.premiumDue', { code: c.jurisdiction_code })
                    : c.employee_requested ? t('businessHub.staffScheduler.labor.employeeRequested') : t('businessHub.staffScheduler.labor.noPremium')}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby={`${ids.until}-rollout`}>
        <h4 id={`${ids.until}-rollout`} style={{ margin: '0 0 0.5rem' }}>{t('businessHub.staffScheduler.labor.rolloutTitle')}</h4>
        <p style={{ margin: '0 0 1rem', color: 'var(--muted-text)', fontSize: '0.875rem' }}>{t('businessHub.staffScheduler.labor.rolloutHelp')}</p>
        {rollout.status === 'loading' && (
          <p style={{ color: 'var(--muted-text)' }} role="status">{t('businessHub.staffScheduler.labor.rolloutLoading')}</p>
        )}
        {rollout.status === 'error' && (
          <p style={{ color: 'var(--muted-text)' }}>
            {t('businessHub.staffScheduler.labor.rolloutError')}{' '}
            <button type="button" onClick={loadRollout} data-track="business.staff.labor.rolloutRetry" style={{ padding: '0.35rem 0.75rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--app-text)', cursor: 'pointer' }}>
              {t('businessHub.staffScheduler.labor.rolloutRetry')}
            </button>
          </p>
        )}
        {rollout.status === 'ok' && rollout.data && (
          <>
            <p style={{ margin: '0 0 0.75rem', fontSize: '0.875rem' }}>
              {t('businessHub.staffScheduler.labor.rolloutSummary', {
                total: rollout.data.summary.total_stores,
                configured: rollout.data.summary.configured,
                unconfigured: rollout.data.summary.unconfigured_default,
              })}
              {rollout.data.truncated ? ` ${t('businessHub.staffScheduler.labor.rolloutTruncated')}` : ''}
            </p>
            {rollout.data.stores.length === 0 ? (
              <p style={{ color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.labor.rolloutEmpty')}</p>
            ) : (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: '0.5rem' }}>
                {rollout.data.stores.map((s) => (
                  <li key={`${s.restaurant_id}-${s.location_id}`} style={{ border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.75rem' }}>
                    <strong>{s.location_name}</strong>
                    {s.restaurant_name ? <> · {s.restaurant_name}</> : null}
                    {' · '}{s.pack_version == null
                      ? s.jurisdiction_code
                      : t('businessHub.staffScheduler.labor.rolloutPack', { code: s.jurisdiction_code, version: s.pack_version })}
                    <div style={{ fontSize: '0.8125rem', color: 'var(--muted-text)' }}>
                      {[
                        s.exceptions.includes('unconfigured_default') ? t('businessHub.staffScheduler.labor.rolloutUnconfigured') : null,
                        s.exceptions.includes('custom_rules') ? t('businessHub.staffScheduler.labor.rolloutCustom') : null,
                        s.exceptions.includes('unverified_pack') ? t('businessHub.staffScheduler.labor.rolloutUnverified') : null,
                        s.exceptions.includes('unknown_code') ? t('businessHub.staffScheduler.labor.rolloutUnknown') : null,
                        s.override_count > 0 ? t('businessHub.staffScheduler.labor.rolloutOverrides', { count: s.override_count }) : null,
                      ].filter(Boolean).join(' · ')}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" onClick={exportRollout} data-track="business.staff.labor.rolloutExport" style={{ marginTop: '0.75rem', padding: '0.5rem 1rem', borderRadius: '0.5rem', border: '1px solid var(--border-color)', background: 'var(--card-bg)', color: 'var(--app-text)', cursor: 'pointer', fontWeight: 600 }}>
              {t('businessHub.staffScheduler.labor.rolloutExport')}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
