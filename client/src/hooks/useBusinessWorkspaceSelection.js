import { useCallback, useEffect, useRef, useState } from 'react';
import { listBusinesses, listManagedBusinesses, getBusiness } from '../api/businesses';
import { isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { ACCESS_CHANGED_EVENT } from './useAccessProjection';
import { accountWorkspaceStorageKey, businessFromEditorResponse, mergeBusinessList, resolveBusinessHubSeedId, tagOwnedBusiness } from '../utils/businessProfileForm';

// Selection owns tenant identity, list generation, scoped recovery, and storage.
// Route/tab policy and room-specific state remain at the caller boundary.
export default function useBusinessWorkspaceSelection({
  userId, epoch, routeBusinessId, searchParams, createdBusiness, reloadKey, onEmpty,
}) {
  const storageKey = accountWorkspaceStorageKey(userId);
  const requestedWorkspaceId = routeBusinessId || searchParams.get('biz') || null;
  const createdFromNav = createdBusiness?.user_id != null && String(createdBusiness.user_id) === String(userId)
    ? tagOwnedBusiness(createdBusiness) : null;
  const listGeneration = useRef(0);
  const onEmptyRef = useRef(onEmpty);
  onEmptyRef.current = onEmpty;
  const [businesses, setBusinesses] = useState([]);
  const [bizId, setBizId] = useState(() => requestedWorkspaceId || (createdFromNav ? String(createdFromNav.id) : '') || localStorage.getItem(storageKey) || '');
  const [loadingBiz, setLoadingBiz] = useState(true);
  const [ownedListError, setOwnedListError] = useState(false);
  const [managedListError, setManagedListError] = useState(false);

  const seedBusinessFromId = useCallback(async (id) => {
    if (!id) return null;
    try {
      const result=await getBusiness(id);
      const row=result?.business||result;
      if(String(row?.id)!==String(id)||row?.user_id==null||String(row.user_id)!==String(userId))return null;
      return businessFromEditorResponse(result);
    } catch {
      return null;
    }
  }, [userId]);

  // ── load businesses (owned + managed) ───────────────────────────────────
  // /business-hub has no route id — seed from oxs:bh:lastBusinessId the same
  // way /business/:id/workspace seeds from routeBusinessId, so a list 500
  // (e.g. food_restaurants join lag) does not dead-end the hub.
  const loadBusinesses = useCallback(async () => {
    const request=++listGeneration.current;
    const current=()=>request===listGeneration.current&&isCurrentAuthEpoch(epoch);
    setLoadingBiz(true);setOwnedListError(false);setManagedListError(false);
    try {
      const [ownedResult,managedResult]=await Promise.allSettled([listBusinesses(),listManagedBusinesses()]);
      if(!current())return;
      const listFailed=ownedResult.status!=='fulfilled'||!Array.isArray(ownedResult.value);
      const managedFailed=managedResult.status!=='fulfilled'||!Array.isArray(managedResult.value);
      const owned=listFailed?[]:ownedResult.value,managed=managedFailed?[]:managedResult.value;
      setOwnedListError(listFailed);setManagedListError(managedFailed);
      const ownedTagged=owned.map(row=>({...row,_role:'owner'}));
      const seen=new Set(ownedTagged.map(row=>String(row.id)));
      let merged=mergeBusinessList([], [...ownedTagged,...managed.filter(row=>!seen.has(String(row.id))).map(row=>({...row,_role:row.role}))]);
      const savedLs=localStorage.getItem(storageKey);
      const seedId=resolveBusinessHubSeedId({routeBusinessId:requestedWorkspaceId,lastBusinessId:savedLs});
      if(seedId&&!merged.some(row=>String(row.id)===String(seedId))){
        const fetched=await seedBusinessFromId(seedId);
        if(!current())return;
        if(fetched)merged=mergeBusinessList(merged,[fetched]);
      }
      if(!current())return;
      setBusinesses(merged);
      if(requestedWorkspaceId&&!merged.some(row=>String(row.id)===String(requestedWorkspaceId))){
        setBizId(''); // explicit URL never silently switches to a different tenant
      }else if(!merged.length){
        setBizId('');if(!listFailed&&!managedFailed)localStorage.removeItem(storageKey);
        onEmptyRef.current?.();
      }else{
        const fromLs=savedLs&&merged.some(row=>String(row.id)===String(savedLs))?String(savedLs):null;
        const chosen=requestedWorkspaceId||fromLs||String(merged[0].id);
        setBizId(chosen);localStorage.setItem(storageKey,chosen);
      }
    }catch{
      if(current()){setOwnedListError(true);setBusinesses([]);setBizId('');}
    }finally{if(current())setLoadingBiz(false);}
  }, [reloadKey,requestedWorkspaceId,seedBusinessFromId,storageKey,epoch]);

  useEffect(() => {loadBusinesses();return()=>{listGeneration.current++;};},[loadBusinesses]);

  // G5-31 (299): the member's access can change while the hub is open
  // (removed elsewhere, role changed, re-added). Refetch on focus and
  // on the access-changed event so the list never keeps showing a
  // business the member can no longer open.
  useEffect(() => {
    const refetch = () => { loadBusinesses(); };
    window.addEventListener('focus', refetch);
    window.addEventListener(ACCESS_CHANGED_EVENT, refetch);
    return () => {
      window.removeEventListener('focus', refetch);
      window.removeEventListener(ACCESS_CHANGED_EVENT, refetch);
    };
  }, [loadBusinesses]);

  useEffect(() => {
    const b = searchParams.get('biz');
    if (routeBusinessId||!b||!businesses.length||loadingBiz) return;
    if (!businesses.some(x => String(x.id) === String(b))) return;
    if (String(bizId) === String(b)) return;
    setBizId(String(b));
    localStorage.setItem(storageKey, String(b));
  }, [searchParams,businesses,bizId,storageKey,routeBusinessId,loadingBiz]);

  const currentBiz = businesses.find(b => String(b.id) === String(bizId));
  const workspaceMissing = Boolean(requestedWorkspaceId && !loadingBiz &&
    !businesses.some(b => String(b.id) === requestedWorkspaceId));
  return {
    businesses, setBusinesses, bizId, setBizId, currentBiz, workspaceMissing,
    loadingBiz, ownedListError, managedListError, storageKey, loadBusinesses,
  };
}
