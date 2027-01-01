import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { getBusinessProfileForEditor, updateBusiness, uploadBusinessPhotos } from '../api/businesses';
import { profileFormFromBusiness } from '../utils/businessProfileForm';
import { normalizeWebsite, DESCRIPTION_MAX } from '../utils/businessProfileEditor';

// Authoritative editor snapshot and pending photo drafts belong to the exact
// workspace scope, never the public business listing or a prior role.
export default function useBusinessProfileWorkspace({ bizId, workspaceScopeKey, allowed, t }) {
  // profile tab
  const [profileForm, setProfileForm] = useState(null);   // null = not loaded
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving]   = useState(false);
  const [profileErr, setProfileErr]         = useState('');
  const [snapshotVersion, setSnapshotVersion] = useState(0);
  const [committedPhotos,setCommittedPhotos]=useState(null);
  const profileLifecycle = useRef({ mounted: true, request: null, generation: 0, scopeKey: workspaceScopeKey, allowed });
  const lifecycle = profileLifecycle.current;
  if (lifecycle.scopeKey !== workspaceScopeKey || lifecycle.allowed !== allowed) {
    lifecycle.scopeKey = workspaceScopeKey; lifecycle.allowed = allowed; lifecycle.request = null; lifecycle.generation += 1;
  }
  useEffect(() => {
    const lifecycle = profileLifecycle.current;
    lifecycle.mounted = true;
    return () => { lifecycle.mounted = false; lifecycle.request = null; lifecycle.generation += 1; };
  }, []);

  const [logoPreview, setLogoPreview]     = useState(null);
  const [coverPreview, setCoverPreview]   = useState(null);
  const [logoFile, setLogoFile]           = useState(null);
  const [coverFile, setCoverFile]         = useState(null);
  // Snapshot of helper-linked fields from last loadProfile - omit from PUT when unchanged
  // so the server skips helper_profiles UPSERT (see businessController updateBusiness).
  const profileFieldsBaselineRef = useRef(null);
  const serverVersion = useRef(null);
  const saveLock = useRef(false);
  const logoObject = useRef(null), coverObject = useRef(null);
  const revoke = ref=>{if(ref.current){URL.revokeObjectURL(ref.current);ref.current=null;}};
  const setPhotoFile=(file,kind)=>{
    const ref=kind==='logo'?logoObject:coverObject;
    revoke(ref);
    const url=file?URL.createObjectURL(file):null;ref.current=url;
    if(kind==='logo'){setLogoFile(file);setLogoPreview(url);}else{setCoverFile(file);setCoverPreview(url);}
  };
  useEffect(()=>()=>{revoke(logoObject);revoke(coverObject);},[workspaceScopeKey]);
  const handleLogoFile=file=>setPhotoFile(file,'logo');
  const handleCoverFile=file=>setPhotoFile(file,'cover');

  const loadProfile = useCallback(async ({ force = false } = {}) => {
    const lifecycle = profileLifecycle.current;
    if (!bizId || !lifecycle.mounted || !allowed || lifecycle.scopeKey !== workspaceScopeKey || !lifecycle.allowed) return;
    const previous = lifecycle.request;
    if (previous?.scopeKey === workspaceScopeKey
      && (previous.pending || (previous.loaded && !force))) return;
    const retained = previous?.scopeKey === workspaceScopeKey && previous.loaded;
    const request = { businessId: String(bizId), scopeKey: workspaceScopeKey, pending: true, loaded: Boolean(retained) };
    lifecycle.request = request;
    const current = () => lifecycle.mounted && lifecycle.request === request && lifecycle.scopeKey === workspaceScopeKey && lifecycle.allowed;
    if (!retained) setProfileSaving(false);
    setProfileLoading(true);
    setProfileErr('');
    try {
      const data = await getBusinessProfileForEditor(bizId);
      if (!current()) return;
      const biz = data?.business;
      if (!biz || String(biz.id) !== String(bizId)) throw new Error('Invalid profile editor snapshot');
      if (biz.profile_version == null) throw new Error('Missing profile version');
      serverVersion.current=String(biz.profile_version);
      revoke(logoObject);revoke(coverObject);
      const nextForm = profileFormFromBusiness(biz);
      setProfileForm(nextForm);
      profileFieldsBaselineRef.current = {
        profile_headline: nextForm.profile_headline,
        service_radius_miles: nextForm.service_radius_miles,
      };
      setCommittedPhotos(null);
      setLogoPreview(biz.logo_url || null);
      setCoverPreview(biz.cover_photo_url || null);
      setLogoFile(null);
      setCoverFile(null);
      request.loaded = true;
      setSnapshotVersion(version => version + 1);
    } catch {
      if (!current()) return;
      // A listing can omit editable fields. Do not treat it as a complete
      // profile after a failed editor read and then save those omissions.
      if (!retained) setProfileForm(null);
      setProfileErr(t('businessHub.errorProfileLoad'));
    }
    finally { if (current()) { request.pending = false; setProfileLoading(false); } }
  }, [bizId, t, workspaceScopeKey, allowed]);

  const handleSaveProfile = useCallback(async () => {
    const lifecycle = profileLifecycle.current;
    const request = lifecycle.request;
    const generation = lifecycle.generation;
    const current = () => lifecycle.mounted && lifecycle.request === request && lifecycle.scopeKey === workspaceScopeKey && lifecycle.allowed;
    if (!profileForm || !request?.loaded || !current() || saveLock.current || serverVersion.current==null) return false;
    saveLock.current=true;
    setProfileSaving(true);
    setProfileErr('');
    let photoSaved=false;
    try {
      if (logoFile || coverFile) {
        const uploaded=await uploadBusinessPhotos(bizId,logoFile||null,coverFile||null,serverVersion.current);
        if(!current())return false;
        if(String(uploaded?.business?.id)!==String(bizId)||uploaded.business.profile_version==null)throw Error('Unconfirmed upload result');
        serverVersion.current=String(uploaded.business.profile_version);
        photoSaved=true;
        setCommittedPhotos({revision:serverVersion.current,...(logoFile?{logo:uploaded.business.logo_url}:{}),...(coverFile?{cover:uploaded.business.cover_photo_url}:{})});
        // The separate upload has already committed. Reconcile it immediately,
        // keep the text draft and never upload the same files on retry.
        if(logoFile){revoke(logoObject);setLogoFile(null);setLogoPreview(uploaded.business.logo_url);setProfileForm(form=>({...form,logo_url:uploaded.business.logo_url}));}
        if(coverFile){revoke(coverObject);setCoverFile(null);setCoverPreview(uploaded.business.cover_photo_url);setProfileForm(form=>({...form,cover_photo_url:uploaded.business.cover_photo_url}));}
      }
      const photoPatch = {};
      if (!logoFile) {
        if (profileForm.logo_url)
          photoPatch.logo_url = profileForm.logo_url;
        else
          photoPatch.clear_logo_url = true;
      }
      if (!coverFile) {
        if (profileForm.cover_photo_url)
          photoPatch.cover_photo_url = profileForm.cover_photo_url;
        else
          photoPatch.clear_cover_photo_url = true;
      }
      const bl = profileFieldsBaselineRef.current;
      const body = {
        business_name:        profileForm.business_name       || undefined,
        business_type:        profileForm.business_type       || undefined,
        description:          String(profileForm.description ?? '').slice(0, DESCRIPTION_MAX),
        phone:                profileForm.phone ?? '',
        website:              normalizeWebsite(profileForm.website),
        address_street:       profileForm.address_street ?? '',
        address_city:         profileForm.address_city ?? '',
        address_state:        profileForm.address_state ?? '',
        address_zip:          profileForm.address_zip ?? '',
        address_country:      profileForm.address_country || 'US',
        show_services:        profileForm.show_services !== false,
        show_gallery:         profileForm.show_gallery !== false,
        show_hours:           profileForm.show_hours !== false,
        show_policies:        profileForm.show_policies !== false,
        show_faqs:            profileForm.show_faqs !== false,
        expected_profile_version: serverVersion.current,
        ...photoPatch,
      };
      if (bl) {
        const curHeadline = profileForm.profile_headline ?? '';
        if (String(curHeadline) !== String(bl.profile_headline))
          body.profile_headline = curHeadline;
        const curR = profileForm.service_radius_miles;
        const curRadiusStr = curR === '' || curR == null ? '' : String(curR);
        const blR = bl.service_radius_miles;
        const blRadiusStr = blR === '' || blR == null ? '' : String(blR);
        if (curRadiusStr !== blRadiusStr) {
          body.service_radius_miles =
            curR === '' || curR == null ? null : parseFloat(curR);
        }
      }
      if (!current()) return false;
      const saved=await updateBusiness(bizId, body);
      if(String(saved?.id)!==String(bizId)||saved.profile_version==null)throw Error('Unconfirmed profile save');
      if (!current()) return true;
      toast.success(t('businessHub.toastProfileSaved'));
      setLogoFile(null);
      setCoverFile(null);
      await loadProfile({ force: true });
      return true;
    } catch (e) {
      if(current()){
        const message=e?.response?.data?.error||t('businessHub.errorProfileSave');
        setProfileErr(photoSaved ? t('businessHub.profileEditor.photosSavedTextFailed')+' '+message : message);
      }
      return false;
    } finally {
      saveLock.current=false;
      if (lifecycle.mounted && lifecycle.generation === generation && lifecycle.scopeKey === workspaceScopeKey && lifecycle.allowed) setProfileSaving(false);
    }
  }, [bizId, profileForm, logoFile, coverFile, loadProfile, t, workspaceScopeKey]);

  return {
    profileForm, setProfileForm, profileLoading, profileSaving, profileErr,
    profileScopeCurrent: lifecycle.request?.scopeKey === workspaceScopeKey && lifecycle.allowed,
    snapshotVersion, committedPhotos, logoPreview, setLogoPreview, coverPreview, setCoverPreview,
    setLogoFile, setCoverFile, handleLogoFile, handleCoverFile, loadProfile, handleSaveProfile,
  };
}
