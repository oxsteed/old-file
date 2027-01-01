import './MerchantToolPanels.css';
import './MerchantHubAcceptance.css';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  clearRestaurantLocationAccess,
  getRestaurantLocationAccess,
  replaceRestaurantLocationAccess,
} from '../../api/restaurants';
import ConfirmDialog from '../../admin/lib/ConfirmDialog';
import { apiErrorMessage } from './foodShared';
import { permits } from './restaurantOperationsContext';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

const ROLE_OPTIONS = ['', 'manager', 'employee', 'representative', 'support_agent'];

function memberLabel(member) {
  return [member.first_name, member.last_name].filter(Boolean).join(' ') || member.email || member.member_id;
}

export default function RestaurantLocationAccessPanel(props) {
  const {restaurant} = props;
  return <LocationAccessWorkspace key={`${restaurant.id}:${restaurant.effective_role}:${permits(restaurant,'settings.view')}:${permits(restaurant,'settings.manage')}:${currentAuthEpoch()}`} {...props} />;
}

function LocationAccessWorkspace({ restaurant, t }) {
  const epoch = currentAuthEpoch();
  const mounted = useRef(true);
  const read = useRef(0);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const canManage = permits(restaurant,'settings.manage');
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;read.current++;};},[]);
  const [data, setData] = useState(null);
  const [memberId, setMemberId] = useState('');
  const [locationIds, setLocationIds] = useState([]);
  const [roleOverride, setRoleOverride] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [grantAll,setGrantAll] = useState(null);

  const load = useCallback(async () => {
    if (!current()) return;
    const token = ++read.current;
    setLoading(true); setError(''); setDenied(false); setData(null); setGrantAll(null);
    try {
      const next = await getRestaurantLocationAccess(restaurant.id);
      if (!current() || token !== read.current) return;
      if (![next?.members,next?.locations,next?.assignments].every(Array.isArray)) throw new Error('Invalid location access response');
      setData(next);
      setMemberId((previous) => next.members.some(m=>String(m.membership_id)===previous) ? previous : String(next.members[0]?.membership_id || ''));
    } catch (error) {
      if (!current() || token !== read.current) return;
      if (error?.response?.status===403) setDenied(true);
      else setError(t('food.merchant.locationAccessLoadError'));
    } finally {
      if (current() && token===read.current) setLoading(false);
    }
  }, [restaurant.id, t]);

  useEffect(() => { load(); return ()=>{ read.current++; }; }, [load]);

  const selectedMember = useMemo(
    () => data?.members?.find((member) => String(member.membership_id) === String(memberId)) || null,
    [data, memberId]
  );
  const assignments = useMemo(
    () => data?.assignments?.filter((assignment) => String(assignment.membership_id) === String(memberId) && assignment.status === 'active') || [],
    [data, memberId]
  );

  useEffect(() => {
    setLocationIds(assignments.map((assignment) => Number(assignment.location_id)));
    const roles = new Set(assignments.map(a=>a.role_override || ''));
    setRoleOverride(roles.size > 1 ? '__mixed__' : (assignments[0]?.role_override || ''));
  }, [assignments]);

  if (denied) return null;

  const toggleLocation = (id) => {
    setLocationIds((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  };

  const save = async () => {
    if (!canManage || !current() || loading || error || lock.current || !selectedMember || !locationIds.length || roleOverride==='__mixed__' || !locationIds.every(id=>data.locations.some(l=>Number(l.id)===id))) return;
    lock.current=true; setSaving(true);
    try {
      await replaceRestaurantLocationAccess(restaurant.id, memberId, { locationIds, roleOverride: roleOverride || null });
      if (!current()) return;
      toast.success(t('food.merchant.locationAccessSaved'));
      await load();
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchant.locationAccessError')));
    } finally {
      lock.current=false; if (current()) setSaving(false);
    }
  };

  const beginGrantAll = () => {
    if (!canManage || !current() || loading || error || lock.current || !selectedMember || assignments.length===0) return;
    setGrantAll({memberId:String(memberId),name:memberLabel(selectedMember),locationIds:assignments.map(a=>Number(a.location_id)),read:read.current,epoch});
  };

  const clear = async () => {
    if (!grantAll || !canManage || !current() || loading || error || lock.current || !selectedMember || assignments.length===0 || grantAll.memberId!==String(memberId) || grantAll.read!==read.current || !isCurrentAuthEpoch(grantAll.epoch)) return;
    lock.current=true; setSaving(true);
    try {
      await clearRestaurantLocationAccess(restaurant.id,grantAll.memberId,{scope:'all',confirm:true,expectedLocationIds:grantAll.locationIds},grantAll.epoch);
      if (!current()) return;
      toast.success(t('food.merchant.locationAccessCleared'));
      await load();
    } catch (error) {
      if(current()){toast.error(t('food.merchant.locationAccessError'));await load();}
    } finally {
      lock.current=false; if (current()) setSaving(false);
    }
  };

  return (
    <section className="fd-settings-note merchant-tool merchant-tool--location-access" aria-labelledby="fd-location-access-title">
      <h4 id="fd-location-access-title" className="fd-settings-subhead fd-settings-subhead--flush">
        {t('food.merchant.locationAccessTitle')}
      </h4>
      <p className="fd-card-meta">{t('food.merchant.locationAccessHint')}</p>
      {loading ? <p role="status" className="fd-card-meta">{t('food.common.loading')}</p> : error ? <div role="alert" className="merchant-hub-error">{error}<button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.e91989fbe0.1">{t('common.retry')}</button></div> : !data?.members.length || !data?.locations.length ? <p className="fd-card-meta">{t('food.merchant.locationAccessEmpty')}</p> : (
        <>
          <div className="fd-row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
            <div className="fd-field" style={{ flex: '1 1 220px' }}>
              <label htmlFor="fd-location-access-member">{t('food.merchant.locationAccessMember')}</label>
              <select id="fd-location-access-member" disabled={saving} value={memberId} onChange={(event) => setMemberId(event.target.value)} data-track="ui.4f2a8c91e4.1">
                {data.members.map((member) => <option key={member.membership_id} value={member.membership_id}>{memberLabel(member)} · {t(`food.merchantHome.shell.roles.${member.role}`,member.role)}</option>)}
              </select>
            </div>
            <div className="fd-field" style={{ flex: '0 1 190px' }}>
              <label htmlFor="fd-location-access-role">{t('food.merchant.locationAccessRole')}</label>
              <select id="fd-location-access-role" disabled={saving || !canManage} value={roleOverride} onChange={(event) => setRoleOverride(event.target.value)} data-track="ui.4f2a8c91e4.2">
                {roleOverride==='__mixed__' && <option value="__mixed__" disabled>{t('food.merchant.locationAccessMixedRoles')}</option>}
                {ROLE_OPTIONS.map((role) => <option key={role} value={role}>{role ? t(`food.merchantHome.shell.roles.${role}`,role) : t('food.merchant.locationAccessInherit')}</option>)}
              </select>
            </div>
          </div>
          <fieldset className="merchant-tool__store-scope" style={{ border: 'none', padding: 0, margin: '0.75rem 0' }}>
            <legend className="fd-card-meta">{t('food.merchant.locationAccessStores')}</legend>
            <div className="fd-row" style={{ flexWrap: 'wrap', gap: '0.5rem 1rem' }}>
              {data.locations.map((location) => (
                <label key={location.id}>
                  <input
                    type="checkbox"
                    disabled={saving || !canManage}
                    checked={locationIds.includes(Number(location.id))}
                    onChange={() => toggleLocation(Number(location.id))}
                    data-track="ui.4f2a8c91e4.3"
                  />{' '}{location.name}
                </label>
              ))}
            </div>
          </fieldset>
          {canManage && <div className="fd-row" style={{ gap: '0.5rem' }}>
            <button type="button" className="fd-btn fd-btn-sm" disabled={saving || !selectedMember || locationIds.length === 0 || roleOverride==='__mixed__'} onClick={save} data-track="ui.4f2a8c91e4.4">
              {saving ? t('food.common.saving') : t('food.merchant.locationAccessSave')}
            </button>
            <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" disabled={saving || !selectedMember || assignments.length === 0} onClick={beginGrantAll} data-track="ui.4f2a8c91e4.5">
              {t('food.merchant.locationAccessAllStores')}
            </button>
          </div>}
        </>
      )}
      <ConfirmDialog open={Boolean(grantAll)} danger title={t('food.merchant.locationAccessAllStores')} message={grantAll?<><strong>{grantAll.name}</strong><p>{t('food.merchant.locationAccessHint')}</p><p>{t('food.merchant.locationAccessAllStores')}</p></>:null} confirmLabel={t('food.merchant.locationAccessAllStores')} onConfirm={clear} onClose={()=>setGrantAll(null)} confirmDisabled={!canManage||loading||!current()||grantAll?.read!==read.current}/>
    </section>
  );
}

