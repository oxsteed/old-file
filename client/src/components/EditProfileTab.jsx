import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { useUndo } from '../hooks/useUndo';
import UndoToast from './UndoToast';
import api from '../api/axios';
import toast from 'react-hot-toast';
import { Btn, Input, Textarea, Select } from './dashboardUI';
import CoverImageUpload from './profile/CoverImageUpload';
import ProfileSlugField from './profile/ProfileSlugField';
import TrustChecksCard from './profileStudio/TrustChecksCard';
import SkillChipList from './profileStudio/SkillChipList';
import { helperProfilePath } from '../utils/profileUrls';
import ProfileStudioShell from './profileStudio/ProfileStudioShell';
import ProfileMediaSection from './profileStudio/ProfileMediaSection';
import PriceGuidance from './PriceGuidance';
import QuickProfileDrafter from './quick/QuickProfileDrafter';
import WritingAssistant from './writing/WritingAssistant';
import ProfilePreviewCard from './profileStudio/ProfilePreviewCard';
import HelperAvailabilityEditor from './HelperAvailabilityEditor';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import {
  applySectionCompleteness,
  buildCompletenessStrip,
  buildHelperCompletenessChecks,
  buildHelperSectionCompleteness,
  formatHelperPlace,
  formatHelperPreviewMeta,
  formatHelperRateBits,
  isHelperCoreDirty,
  perItemSaveKeyForSection,
  resolveHelperSaveBar,
  resolveTrustCheckStates,
  serializeHelperCore,
  shouldPromptLeaveStickySection,
} from '../utils/profileStudio';


// Slice C: the mockup's "Per-item save" callout, at the top of each
// auto-save CRUD section. Same orange callout styling as the Slice B
// PriceGuidance callout. Sections without a callout key render nothing.
function PerItemSaveCallout({ section }) {
  const { t } = useTranslation();
  const key = perItemSaveKeyForSection(section);
  if (!key) return null;
  return (
    <div className="rounded-xl border border-line-orange-500/65 bg-orange-500/10 p-3 text-sm text-fg-gray mb-4" role="note">
      <span className="font-bold text-fg-white">{t('profileStudio.perItemSaveLabel')}</span>{' '}
      {t(key)}
    </div>
  );
}


// ── Main component ────────────────────────────────────────────────────────────
export default function EditProfileTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [skillsError, setSkillsError] = useState(false);
  const [savedCore, setSavedCore] = useState(null);
  const [saving,  setSaving]  = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [section, setSection] = useState('cover');

  // Delayed-execution undo for the destructive item deletes below (services,
  // FAQs, policies, gallery photos are hard deletes with no server undelete).
  // The item disappears immediately; the DELETE only fires after a 5s undo
  // window. Replaces the old window.confirm dialogs.
  const notifyUndo = useCallback(
    ({ message, undoLabel, onUndo, durationMs }) => {
      const toastId = toast.custom(
        <UndoToast message={message} undoLabel={undoLabel} onUndo={onUndo} />,
        { duration: durationMs },
      );
      return () => toast.dismiss(toastId);
    },
    [],
  );
  const { scheduleUndo } = useUndo({ notify: notifyUndo });

  const [visibility, setVisibility] = useState({
    show_services: true,
    show_faqs: true,
    show_policies: true,
    show_gallery: true,
    show_hours: true,
    show_reviews: true,
  });

  // PS-7: draft/publish listing flag. GET /helper-profile/me returns
  // is_listed (column is NOT NULL DEFAULT TRUE); default to listed until the
  // profile loads.
  const [isListed, setIsListed] = useState(true);
  const [listingSaving, setListingSaving] = useState(false);

  const [core, setCore] = useState({
    profile_headline: '', bio_long: '', hourly_rate_min: '', hourly_rate_max: '',
    service_radius_miles: '', service_city: '', service_state: '', service_country: '', currency_code: '',
    contact_for_pricing: false, flat_rate_available: false, rate_preference: '',
    is_available_now: false,
    // Item 159: qualifications ride the core save.
    is_licensed: false,
    is_insured: false,
    license_details: [],
    insurance_details: [],
  });
  // True weekly schedule lives in the ONE availability system (helper_availability
  // + availability_blocks); the editor below owns it and reports back here.
  const [hasSchedule, setHasSchedule] = useState(false);
  const [hoursDirty, setHoursDirty] = useState(false);
  const [services,  setServices]  = useState([]);
  const [faqs,      setFaqs]      = useState([]);
  const [policies,  setPolicies]  = useState([]);
  const [gallery,   setGallery]   = useState([]);
  // Item 156: skills the helper offers (writes helper_skills).
  const [skills, setSkills] = useState([]);
  const [skillCategories, setSkillCategories] = useState([]);
  const [newSkill, setNewSkill] = useState({ category_id: '', skill_name: '', years_exp: '' });
  const [failedImages, setFailedImages] = useState({});

  const [newSvc, setNewSvc] = useState({ name:'', description:'', price:'', price_unit:'flat', duration:'', category:'General', popular:false });
  const [editingServiceId, setEditingServiceId] = useState(null);
  const [editSvc, setEditSvc] = useState({ name:'', description:'', price:'', price_unit:'flat', duration:'', category:'General', popular:false });
  const [newFaq, setNewFaq] = useState({ question:'', answer:'' });
  const [editingFaqId, setEditingFaqId] = useState(null);
  const [editFaq, setEditFaq] = useState({ question:'', answer:'' });
  const [newPol, setNewPol] = useState({ title:'', content:'', icon:'calendar-x' });
  const [editingPolicyId, setEditingPolicyId] = useState(null);
  const [editPol, setEditPol] = useState({ title:'', content:'', icon:'calendar-x' });
  const [newImg, setNewImg] = useState({ url:'', caption:'' });
  const [coverImageUrl, setCoverImageUrl] = useState(null);
  const [profileSlug, setProfileSlug] = useState(null);
  const [profileSlugUpdatedAt, setProfileSlugUpdatedAt] = useState(null);
  // Slice B: real verification flags from GET /helper-profile/me (D-1210).
  // They drive the Qualifications verified callout and the Visibility
  // trust card; they are never inferred from anything else.
  const [verification, setVerification] = useState({ idVerified: false, bgChecked: false });

  const coreBaselineRef = useRef('');
  const coreSnapRef = useRef(null);
  // PS-6: the hours availability editor registers its save function here so
  // the sticky Save bar can call the SAME path as the editor's own
  // "Save Schedule" button (PUT /helper-profile/availability/template).
  const hoursSaveRef = useRef(null);

  const loadProfile = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    api.get('/helper-profile/me')
      .then(r => {
        const d = r.data;
        const nextCore = {
          profile_headline:     d.profile_headline     || '',
          bio_long:             d.bio_long              || '',
          hourly_rate_min:      d.hourly_rate_min       || '',
          hourly_rate_max:      d.hourly_rate_max       || '',
          service_radius_miles: d.service_radius_miles ?? '',
          service_country:      d.service_country       || '',
          currency_code:        d.currency_code         || '',
          contact_for_pricing:  !!d.contact_for_pricing,
          flat_rate_available:  !!d.flat_rate_available,
          rate_preference:      d.rate_preference       || '',
          service_city:         d.service_city          || '',
          service_state:        d.service_state         || '',
          is_available_now:     !!d.is_available_now,
          // Item 159: /me now returns the stored qualification fields.
          is_licensed:          !!d.is_licensed,
          is_insured:           !!d.is_insured,
          license_details:      Array.isArray(d.license_details) ? d.license_details : [],
          insurance_details:    Array.isArray(d.insurance_details) ? d.insurance_details : [],
        };
        setCore(nextCore);
        setSavedCore(nextCore);
        setHasSchedule(!!d.has_availability_template);
        coreBaselineRef.current = serializeHelperCore(nextCore);
        coreSnapRef.current = { ...nextCore };
        setVisibility({
          show_services: d.show_services !== false,
          show_faqs: d.show_faqs !== false,
          show_policies: d.show_policies !== false,
          show_gallery: d.show_gallery !== false,
          show_hours: d.show_hours !== false,
          show_reviews: d.show_reviews !== false,
        });
        setIsListed(d.is_listed !== false);
        setServices(d.services  || []);
        setFaqs(d.faqs          || []);
        setPolicies(d.policies  || []);
        setGallery(d.gallery    || []);
        setCoverImageUrl(d.cover_image_url || d.cover_photo_url || null);
        setProfileSlug(d.profile_slug || null);
        setProfileSlugUpdatedAt(d.profile_slug_updated_at || null);
        setVerification({
          idVerified: !!d.is_identity_verified,
          bgChecked: !!d.is_background_checked,
        });
      })
      .catch(() => { setLoadError(true); toast.error(t('helperDashboard.failedLoadProfile')); })
      .finally(() => setLoading(false));
    // Item 156: skills and their categories load alongside the profile.
    api.get('/helper-profile/skills')
      .then(r => setSkills(Array.isArray(r.data) ? r.data : []))
      .catch(() => setSkillsError(true));
    api.get('/helper-profile/skills/categories')
      .then(r => setSkillCategories(Array.isArray(r.data) ? r.data : []))
      .catch(() => {});
  }, [t]);
  useEffect(() => { loadProfile(); }, [loadProfile]);

  const coreDirty = isHelperCoreDirty(core, coreBaselineRef.current);

  // Leave-guard: warn on tab close / refresh when Basics/Hours core is dirty
  useEffect(() => {
    if (!coreDirty) return undefined;
    const onBefore = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [coreDirty]);

  const handleSectionChange = (next) => {
    if (shouldPromptLeaveStickySection(section, next, coreDirty)) {
      const ok = window.confirm(
        t('profileStudio.unsavedLeave'),
      );
      if (!ok) return;
    }
    setSection(next);
  };

  // ── Core save ───────────────────────────────────────────────────────────────
  const markSaved = () => {
    setLastSavedAt(Date.now());
    setSaveError(null);
  };

  const saveCore = async (e) => {
    e?.preventDefault();
    setSaving(true);
    setSaveError(null);
    try {
      await api.put('/helper-profile/core', core);
      coreBaselineRef.current = serializeHelperCore(core);
      coreSnapRef.current = { ...core };
      setSavedCore({ ...core });
      markSaved();
      toast.success(t('helperDashboard.profileSaved'));
    } catch (err) {
      const msg = err.response?.data?.error || t('helperDashboard.failedSave');
      setSaveError(msg);
      toast.error(msg);
    }
    setSaving(false);
  };

  const discardCore = () => {
    const snap = coreSnapRef.current;
    if (!snap) return;
    setCore({ ...snap });
  };

  // PS-6: the sticky Save bar uses one save path per section. In the hours
  // section that is the availability editor's own save function (the same one
  // its "Save Schedule" button calls); every other section uses saveCore.
  const handleStickySave = () => {
    if (section === 'hours') {
      const saveHours = hoursSaveRef.current;
      if (saveHours) {
        saveHours();
        return;
      }
    }
    saveCore();
  };

  // ── Services ────────────────────────────────────────────────────────────────
  const addService = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/helper-profile/services', newSvc);
      setServices(p => [...p, r.data]);
      setNewSvc({ name:'', description:'', price:'', price_unit:'flat', duration:'', category:'General', popular:false });
      markSaved();
      toast.success(t('helperDashboard.serviceAdded'));
    } catch { toast.error(t('helperDashboard.failedAddService')); }
  };
  const deleteService = (id) => {
    const snapshot = services;
    scheduleUndo({
      key: `helper-service-${id}`,
      message: t('undoToast.serviceRemoved', { defaultValue: 'Service removed' }),
      undoLabel: t('undoToast.undo', { defaultValue: 'Undo' }),
      onOptimistic: () => setServices((p) => p.filter((s) => s.id !== id)),
      onRestore: () => setServices(snapshot),
      onFinalize: () => api.delete(`/helper-profile/services/${id}`),
      onFinalized: () => markSaved(),
      onError: () => toast.error(t('helperDashboard.failedDelete')),
    });
  };
  const beginEditService = (s) => {
    setEditingServiceId(s.id);
    setEditSvc({
      name: s.name || '',
      description: s.description || '',
      price: s.price != null ? String(s.price) : '',
      price_unit: s.price_unit || 'flat',
      duration: s.duration || '',
      category: s.category || 'General',
      popular: !!s.popular,
    });
  };
  const cancelEditService = () => {
    setEditingServiceId(null);
    setEditSvc({ name:'', description:'', price:'', price_unit:'flat', duration:'', category:'General', popular:false });
  };
  const saveEditService = async (e) => {
    e?.preventDefault();
    if (!editingServiceId) return;
    try {
      const r = await api.put(`/helper-profile/services/${editingServiceId}`, {
        name: editSvc.name,
        description: editSvc.description || null,
        price: editSvc.price === '' ? null : parseFloat(editSvc.price),
        price_unit: editSvc.price_unit,
        duration: editSvc.duration || null,
        category: editSvc.category || 'General',
        popular: !!editSvc.popular,
      });
      setServices(p => p.map(s => (s.id === editingServiceId ? r.data : s)));
      cancelEditService();
      markSaved();
      toast.success(t('helperDashboard.serviceUpdated'));
    } catch {
      toast.error(t('helperDashboard.failedUpdateService'));
    }
  };

  // ── Skills (item 156) ─────────────────────────────────────────────────────
  const addSkill = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/helper-profile/skills', {
        category_id: newSkill.category_id,
        skill_name: newSkill.skill_name,
        years_exp: newSkill.years_exp === '' ? null : Number(newSkill.years_exp),
      });
      setSkills(p => [...p, r.data]);
      setNewSkill({ category_id: '', skill_name: '', years_exp: '' });
      markSaved();
      toast.success(t('helperDashboard.skillAdded'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('helperDashboard.skillAddFailed'));
    }
  };
  const deleteSkill = (id) => {
    const snapshot = skills;
    scheduleUndo({
      key: `helper-skill-${id}`,
      message: t('undoToast.skillRemoved'),
      undoLabel: t('undoToast.undo', { defaultValue: 'Undo' }),
      onOptimistic: () => setSkills((p) => p.filter((s) => s.id !== id)),
      onRestore: () => setSkills(snapshot),
      onFinalize: () => api.delete(`/helper-profile/skills/${id}`),
      onFinalized: () => markSaved(),
      onError: () => toast.error(t('helperDashboard.failedDelete')),
    });
  };

  // ── FAQs ────────────────────────────────────────────────────────────────────
  const addFaq = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/helper-profile/faqs', newFaq);
      setFaqs(p => [...p, r.data]);
      setNewFaq({ question:'', answer:'' });
      markSaved();
      toast.success(t('helperDashboard.faqAdded'));
    } catch { toast.error(t('helperDashboard.failedAddFaq')); }
  };
  const deleteFaq = (id) => {
    const snapshot = faqs;
    scheduleUndo({
      key: `helper-faq-${id}`,
      message: t('undoToast.faqRemoved', { defaultValue: 'FAQ removed' }),
      undoLabel: t('undoToast.undo', { defaultValue: 'Undo' }),
      onOptimistic: () => setFaqs((p) => p.filter((f) => f.id !== id)),
      onRestore: () => setFaqs(snapshot),
      onFinalize: () => api.delete(`/helper-profile/faqs/${id}`),
      onFinalized: () => markSaved(),
      onError: () => toast.error(t('helperDashboard.failedDelete')),
    });
  };
  const beginEditFaq = (f) => {
    setEditingFaqId(f.id);
    setEditFaq({ question: f.question || '', answer: f.answer || '' });
  };
  const cancelEditFaq = () => {
    setEditingFaqId(null);
    setEditFaq({ question:'', answer:'' });
  };
  const saveEditFaq = async (e) => {
    e?.preventDefault();
    if (!editingFaqId) return;
    try {
      const r = await api.put(`/helper-profile/faqs/${editingFaqId}`, {
        question: editFaq.question,
        answer: editFaq.answer,
      });
      setFaqs(p => p.map(f => (f.id === editingFaqId ? r.data : f)));
      cancelEditFaq();
      markSaved();
      toast.success(t('helperDashboard.faqUpdated'));
    } catch {
      toast.error(t('helperDashboard.failedUpdateFaq'));
    }
  };

  // ── Policies ────────────────────────────────────────────────────────────────
  const addPolicy = async (e) => {
    e.preventDefault();
    try {
      const r = await api.post('/helper-profile/policies', newPol);
      setPolicies(p => [...p, r.data]);
      setNewPol({ title:'', content:'', icon:'calendar-x' });
      markSaved();
      toast.success(t('helperDashboard.policyAdded'));
    } catch { toast.error(t('helperDashboard.failedAddPolicy')); }
  };
  const deletePolicy = (id) => {
    const snapshot = policies;
    scheduleUndo({
      key: `helper-policy-${id}`,
      message: t('undoToast.policyRemoved', { defaultValue: 'Policy removed' }),
      undoLabel: t('undoToast.undo', { defaultValue: 'Undo' }),
      onOptimistic: () => setPolicies((p) => p.filter((pol) => pol.id !== id)),
      onRestore: () => setPolicies(snapshot),
      onFinalize: () => api.delete(`/helper-profile/policies/${id}`),
      onFinalized: () => markSaved(),
      onError: () => toast.error(t('helperDashboard.failedDelete')),
    });
  };
  const beginEditPolicy = (pol) => {
    setEditingPolicyId(pol.id);
    setEditPol({
      title: pol.title || '',
      content: pol.content || '',
      icon: pol.icon || 'calendar-x',
    });
  };
  const cancelEditPolicy = () => {
    setEditingPolicyId(null);
    setEditPol({ title:'', content:'', icon:'calendar-x' });
  };
  const saveEditPolicy = async (e) => {
    e?.preventDefault();
    if (!editingPolicyId) return;
    try {
      const r = await api.put(`/helper-profile/policies/${editingPolicyId}`, {
        title: editPol.title,
        content: editPol.content,
        icon: editPol.icon,
      });
      setPolicies(p => p.map(pol => (pol.id === editingPolicyId ? r.data : pol)));
      cancelEditPolicy();
      markSaved();
      toast.success(t('helperDashboard.policyUpdated'));
    } catch {
      toast.error(t('helperDashboard.failedUpdatePolicy'));
    }
  };

  // ── Gallery ─────────────────────────────────────────────────────────────────
  const addImage = async (e) => {
    e.preventDefault();
    setUploadingImage(true);
    try {
      const r = await api.post('/helper-profile/gallery', newImg);
      setGallery(p => [...p, r.data]);
      setNewImg({ url:'', caption:'' });
      markSaved();
      toast.success(t('helperDashboard.photoAdded'));
    } catch (err) { toast.error(err.response?.data?.error || t('helperDashboard.failedAddPhoto')); }
    finally { setUploadingImage(false); }
  };
  const deleteImage = (id) => {
    const snapshot = gallery;
    scheduleUndo({
      key: `helper-photo-${id}`,
      message: t('undoToast.photoRemoved', { defaultValue: 'Photo removed' }),
      undoLabel: t('undoToast.undo', { defaultValue: 'Undo' }),
      onOptimistic: () => setGallery((p) => p.filter((g) => g.id !== id)),
      onRestore: () => setGallery(snapshot),
      onFinalize: () => api.delete(`/helper-profile/gallery/${id}`),
      onFinalized: () => markSaved(),
      onError: () => toast.error(t('helperDashboard.failedDelete')),
    });
  };

  // ── Visibility save ───────────────────────────────────────────────────────────
  const saveVisibility = async (updates) => {
    try {
      const payload = { ...visibility, ...updates };
      await api.put('/helper-profile/visibility', payload);
      setVisibility(payload);
      markSaved();
      toast.success(t('helperDashboard.visibilitySaved'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('helperDashboard.failedSave'));
    }
  };

  const toggleVisibility = (key) => {
    saveVisibility({ [key]: !visibility[key] });
  };

  // ── Listing status (PS-7) ─────────────────────────────────────────────────────
  // Draft/publish toggle. Server contract: PATCH /helper-profile/listing,
  // body { is_listed: boolean }, response { ok: true, is_listed }.
  const toggleListing = async () => {
    if (listingSaving) return;
    const next = !isListed;
    setListingSaving(true);
    try {
      const r = await api.patch('/helper-profile/listing', { is_listed: next });
      setIsListed(r.data?.is_listed ?? next);
      markSaved();
      toast.success(t('helperDashboard.listingSaved'));
    } catch (err) {
      if (err.response?.data?.code === 'listing_requires_identity_verification') {
        toast.error((toastObj) => (
          <span>
            {t('helperDashboard.listingRequiresIdentity')}{' '}
            <Link to="/verify-identity" onClick={() => toast.dismiss(toastObj.id)} className="font-semibold text-fg-orange-muted underline hover:text-fg-orange">
              {t('helperDashboard.verifyId')}
            </Link>
          </span>
        ));
      } else {
        toast.error(err.response?.data?.error || t('helperDashboard.failedSave'));
      }
    } finally {
      setListingSaving(false);
    }
  };

  // Slice B (mockup Cover panel): copy the public profile link. The URL
  // uses the current host, exactly like the link ProfileSlugField displays,
  // rather than a hardcoded oxsteed.com (see D-1211).
  const copyProfileLink = async () => {
    if (!profileSlug) return;
    const url = `${window.location.origin}/${profileSlug}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success(t('profileStudio.linkCopied'));
    } catch {
      toast.error(t('profileStudio.linkCopyFailed'));
    }
  };

  // ── Profile completeness (item 7: saved, visible, non-whitespace) ──
  const completenessChecks = buildHelperCompletenessChecks({
    savedCore: savedCore || {}, services, faqs, policies, gallery, hasSchedule, visibility,
  });
  const checks = completenessChecks.map((c) => c.done);
  const pct = Math.round((checks.filter(Boolean).length / checks.length) * 100);

  const sectionFlags = useMemo(() => buildHelperSectionCompleteness({
    coverImageUrl,
    core,
    servicesCount: services.length,
    skillsCount: skills.length,
    qualifications: core.is_licensed || core.is_insured || (core.license_details || []).length > 0 || (core.insurance_details || []).length > 0,
    faqsCount: faqs.length,
    policiesCount: policies.length,
    galleryCount: gallery.length,
    hasSchedule,
  }), [coverImageUrl, core, services.length, skills.length, faqs.length, policies.length, gallery.length, hasSchedule]);

  const SECTIONS = useMemo(() => applySectionCompleteness([
    { id: 'cover',      label: t('profileStudio.sectionCover'), group: t('profileStudio.groupYourProfile') },
    { id: 'basics',     label: t('helperDashboard.sectionBasicInfo'), group: t('profileStudio.groupYourProfile') },
    { id: 'qualifications', label: t('profileStudio.sectionQualifications'), group: t('profileStudio.groupYourProfile') },
    { id: 'hours',      label: t('helperDashboard.sectionAvailability'), group: t('profileStudio.groupWhatYouOffer') },
    { id: 'services',   label: t('helperDashboard.sectionServices'), group: t('profileStudio.groupWhatYouOffer'), count: services.length },
    { id: 'skills',     label: t('profileStudio.sectionSkills'), group: t('profileStudio.groupWhatYouOffer'), count: skills.length },
    { id: 'faqs',       label: t('helperDashboard.sectionFaqs'), group: t('profileStudio.groupTrustDetails') },
    { id: 'policies',   label: t('helperDashboard.sectionPolicies'), group: t('profileStudio.groupTrustDetails') },
    { id: 'gallery',    label: t('helperDashboard.sectionPhotos'), group: t('profileStudio.groupTrustDetails') },
    ...(LAUNCH_VISIBILITY.oxsteedMedia ? [{ id: 'media', label: t('profileStudio.sectionMedia'), group: t('profileStudio.groupTrustDetails') }] : []),
    { id: 'visibility', label: t('helperDashboard.sectionVisibility'), group: t('profileStudio.groupTrustDetails') },
  ], sectionFlags), [t, sectionFlags, services.length, skills.length]);

  // Completeness strip: the same 8 checks as the readiness pill, labeled
  // with their jump targets. Next jumps via handleSectionChange.
  const completenessStrip = useMemo(() => buildCompletenessStrip(
    completenessChecks.map((c) => ({ label: { bio: t('profileStudio.checkBio'), headline: t('profileStudio.checkHeadline'), rate: t('profileStudio.checkMinRate'), service: t('profileStudio.checkService'), faq: t('profileStudio.checkFaq'), policy: t('profileStudio.checkPolicy'), photo: t('profileStudio.checkPhoto'), schedule: t('profileStudio.checkSchedule') }[c.key], done: c.done, target: c.target })),
  ), [t, completenessChecks]);

  const panelHints = {
    cover: t('helperDashboard.profileCoverHint'),
    basics: t('profileStudio.hintBasics'),
    qualifications: t('profileStudio.hintQualifications'),
    hours: t('helperDashboard.hoursHint'),
    services: t('profileStudio.hintServices'),
    skills: t('profileStudio.hintSkills'),
    faqs: t('profileStudio.hintFaqs'),
    policies: t('profileStudio.hintPolicies'),
    gallery: t('helperDashboard.photosHint'),
    visibility: t('helperDashboard.visibilityHint'),
  };

  const saveBar = resolveHelperSaveBar({
    section,
    coreDirty: coreDirty || (section === 'hours' && hoursDirty),
    saving,
    error: saveError,
    lastSavedAt,
  });
  const dirty = saveBar.dirty;
  const showSaveActions = saveBar.showActions;
  const saveLabel = section === 'hours'
    ? (saving ? t('helperDashboard.saving') : t('helperDashboard.saveHours'))
    : (saving ? t('helperDashboard.saving') : t('helperDashboard.saveBasicInfo'));

  let statusMessage = t(saveBar.statusKey);
  if (saveBar.mode === 'error' && saveBar.error) {
    statusMessage = saveBar.error;
  } else if (saveBar.mode === 'auto' && lastSavedAt) {
    const time = new Date(lastSavedAt).toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    });
    statusMessage = t('profileStudio.savedAutomaticallyWithTime', { time });
  }
  const statusHint = saveBar.showShortcutHint
    ? t('profileStudio.saveShortcut')
    : (lastSavedAt && saveBar.mode === 'auto'
      ? t('profileStudio.autoSaveHint')
      : null);

  const place = formatHelperPlace(core);
  const rateBits = formatHelperRateBits(core);
  const rateLine = rateBits.length
    ? t('profileStudio.ratesMeta', { rates: rateBits.join(' – ') })
    : '';
  const radiusLine = core.service_radius_miles
    ? t('profileStudio.radiusMeta', { miles: core.service_radius_miles })
    : '';
  const meta = formatHelperPreviewMeta({ place, ratesLine: rateLine, radiusLine }) + (coreDirty ? ` · ${t('profileStudio.previewUnsaved')}` : '') + (!isListed ? ` · ${t('profileStudio.previewUnlisted')}` : '');

  const publicHref = user?.id ? helperProfilePath({ id: user.id, profileSlug }) : '';

  const preview = (
    <ProfilePreviewCard
      variant="helper"
      cover={coverImageUrl}
      avatar={user?.avatar_url || user?.profile_photo_url || null}
      name={user?.name || user?.full_name || ''}
      tagline={core.profile_headline || ''}
      meta={meta}
      about={core.bio_long || ''}
      availableNow={!!core.is_available_now}
      publicHref={publicHref}
      publicLabel={t('helperDashboard.viewPublicProfile')}
    />
  );

  const headerExtra = publicHref ? (
    <a
      href={publicHref}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-orange-500/10 text-fg-orange-muted hover:bg-orange-500/20 transition border border-line-orange-500/65 text-sm font-semibold whitespace-nowrap" data-track="ui.c78adb519b.1"
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><polyline points="15 3 21 3 21 9"/>
        <line x1="10" y1="14" x2="21" y2="3"/>
      </svg>
      {t('helperDashboard.viewPublicProfile')}
    </a>
  ) : null;

  if (loading) return <div className="py-16 text-center text-fg-gray-muted text-sm">{t('helperDashboard.loadingProfile')}</div>;
  if (loadError) return (
    <div className="py-16 text-center space-y-3" role="alert">
      <p className="text-gray-700 dark:text-gray-400 text-sm">{t('helperDashboard.failedLoadProfile')}</p>
      <Btn type="button" onClick={loadProfile}>{t('profileStudio.retryLoad')}</Btn>
    </div>
  );

  let sectionBody = null;

  // Item 159: license/insurance list editors. The lists ride `core` and
  // save through the same PUT /helper-profile/core as the basics section.
  const updateDetailItem = (field, index, patch) => setCore((c) => {
    const list = [...(c[field] || [])];
    list[index] = { ...(list[index] || {}), ...patch };
    return { ...c, [field]: list };
  });
  const addDetailItem = (field) => setCore((c) => ({ ...c, [field]: [...(c[field] || []), { name: '' }] }));
  const removeDetailItem = (field, index) => setCore((c) => ({ ...c, [field]: (c[field] || []).filter((_, i) => i !== index) }));

  if (section === 'cover') {
    // Slice B (mockup): the profile link lives here now, below the cover
    // upload, not in Visibility. Same ProfileSlugField, same save behavior.
    sectionBody = (
      <>
        <CoverImageUpload
          embedded
          currentCoverUrl={coverImageUrl}
          onUploadSuccess={(url) => { setCoverImageUrl(url || null); markSaved(); }}
          onError={(msg) => {
            const s = typeof msg === 'string' ? msg : String(msg ?? '');
            if (s) toast.error(s);
          }}
        />
        <div className="mt-5 rounded-xl border border-line-gray-800 bg-surf-gray-900/60 p-4">
          <ProfileSlugField
            type="helper"
            initialSlug={profileSlug}
            slugUpdatedAt={profileSlugUpdatedAt}
            onChanged={(s) => { setProfileSlug(s); setProfileSlugUpdatedAt(new Date().toISOString()); toast.success(t('profileSlug.saved', { defaultValue: 'Profile link saved!' })); }}
          />
          {profileSlug && (
            <button
              type="button"
              onClick={copyProfileLink}
              className="mt-3 text-xs font-semibold px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray transition"
              data-track="ui.c78adb519b.16"
            >
              {t('profileStudio.copyLink')}
            </button>
          )}
        </div>
      </>
    );
  } else if (section === 'basics') {
    sectionBody = (
      <form
        id="ps-helper-basics"
        onSubmit={saveCore}
        className="space-y-4"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (!saving && coreDirty) saveCore();
          }
        }} data-track="ui.c78adb519b.2"
      >
        <QuickProfileDrafter
          hasExisting={Boolean(core.profile_headline || core.bio_long)}
          onDraft={(draft) => setCore((c) => ({ ...c, ...draft }))}
          onPickSkill={(name) => { setNewSkill((s) => ({ ...s, skill_name: name.slice(0, 100) })); setSection('skills'); }}
        />
        <Input label={t('helperDashboard.tagline')} value={core.profile_headline}
          onChange={e => setCore({ ...core, profile_headline: e.target.value })}
          placeholder={t('helperDashboard.taglinePlaceholder')} maxLength={280} />
        <p className="text-right text-xs text-fg-gray-muted -mt-2">
          {t('profileStudio.charCount', { count: (core.profile_headline || '').length, max: 280 })}
        </p>
        <Textarea label={t('helperDashboard.bio')} rows={5} value={core.bio_long}
          onChange={e => setCore({ ...core, bio_long: e.target.value })}
          placeholder={t('helperDashboard.bioPlaceholder')} maxLength={1500} />
        <WritingAssistant value={core.bio_long} onChange={(bio_long) => setCore((c) => ({ ...c, bio_long }))} surface="profiles" />
        <p className="text-right text-xs text-fg-gray-muted -mt-2">
          {t('profileStudio.charCount', { count: (core.bio_long || '').length, max: 1500 })}
        </p>
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('helperDashboard.minRate')} type="number" min="0" value={core.hourly_rate_min}
            onChange={e => setCore({ ...core, hourly_rate_min: e.target.value })} placeholder="45" />
          <Input label={t('helperDashboard.maxRate')} type="number" min="0" value={core.hourly_rate_max}
            onChange={e => setCore({ ...core, hourly_rate_max: e.target.value })} placeholder="85" />
        </div>
        <PriceGuidance
          source="helpers"
          category={services && services[0] ? services[0].category : ''}
          state={core.service_state}
          callout
        />
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('helperDashboard.city')} value={core.service_city}
            onChange={e => setCore({ ...core, service_city: e.target.value })} placeholder="Austin" />
          <Input label={t('helperDashboard.state')} value={core.service_state}
            onChange={e => setCore({ ...core, service_state: e.target.value })} placeholder="TX" maxLength={2} />
        </div>
        <div>
          <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">
            {t('helperDashboard.serviceRadius')}
            {' · '}
            {core.service_radius_miles === '' || core.service_radius_miles == null ? t('profileStudio.radiusNotSet') : t('profileStudio.radiusMiles', { miles: Number(core.service_radius_miles) })}
          </label>
          <input
            type="range"
            min="1"
            max="100"
            value={Number(core.service_radius_miles) || 1}
            onChange={e => setCore({ ...core, service_radius_miles: Number(e.target.value) })}
            className="w-full accent-orange-500"
            aria-label={t('helperDashboard.serviceRadius')}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('profileStudio.countryLabel')} value={core.service_country}
            onChange={e => setCore({ ...core, service_country: e.target.value.toUpperCase().slice(0, 2) })}
            placeholder="HT" maxLength={2} />
          <Input label={t('profileStudio.currencyLabel')} value={core.currency_code}
            onChange={e => setCore({ ...core, currency_code: e.target.value.toUpperCase().slice(0, 3) })}
            placeholder="HTG" maxLength={3} />
        </div>
        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={!!core.contact_for_pricing}
              onChange={e => setCore({ ...core, contact_for_pricing: e.target.checked })} className="accent-orange-500" data-track="ui.c78adb519b.17" />
            {t('profileStudio.contactForPricing')}
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input type="checkbox" checked={!!core.flat_rate_available}
              onChange={e => setCore({ ...core, flat_rate_available: e.target.checked })} className="accent-orange-500" data-track="ui.c78adb519b.18" />
            {t('profileStudio.flatRateAvailable')}
          </label>
        </div>
        <div className="flex items-center gap-2">
          <input type="checkbox" id="avail-now" checked={!!core.is_available_now}
            onChange={e => setCore({ ...core, is_available_now: e.target.checked })}
            className="accent-orange-500" data-track="ui.c78adb519b.3" />
          <label htmlFor="avail-now" className="text-sm text-fg-gray">{t('helperDashboard.availableNow')}</label>
        </div>
      </form>
    );
  } else if (section === 'qualifications') {
    // Item 159: licenses and insurance. The toggles say whether the helper
    // holds them; the lists carry the detail customers see on the profile.
    // Everything here saves through saveCore (PUT /helper-profile/core).
    const renderDetailList = (field, titleKey, emptyKey, addKey) => (
      <div>
        <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-2">{t(titleKey)}</p>
        {(core[field] || []).length === 0 && <p className="text-fg-gray text-sm mb-2">{t(emptyKey)}</p>}
        <div className="space-y-2 mb-3">
          {(core[field] || []).map((item, i) => (
            <div key={i} className="p-3 bg-surf-gray-800 rounded-xl border border-line-gray-700 space-y-3">
              <Input label={t('helperDashboard.licenseName')} value={item.name || ''}
                onChange={e => updateDetailItem(field, i, { name: e.target.value })}
                maxLength={100} required />
              <div className="grid grid-cols-2 gap-3">
                <Input label={t('helperDashboard.licenseNumber')} value={item.number || ''}
                  onChange={e => updateDetailItem(field, i, { number: e.target.value })} maxLength={200} />
                <Input label={t('helperDashboard.licenseIssuer')} value={item.issuer || ''}
                  onChange={e => updateDetailItem(field, i, { issuer: e.target.value })} maxLength={200} />
              </div>
              <div className="flex items-end justify-between gap-3">
                <Input label={t('helperDashboard.licenseExpires')} type="date" value={item.expires_at || ''}
                  onChange={e => updateDetailItem(field, i, { expires_at: e.target.value })} />
                <Btn variant="danger" type="button" onClick={() => removeDetailItem(field, i)}>{t('helperDashboard.delete')}</Btn>
              </div>
            </div>
          ))}
        </div>
        <Btn type="button" variant="secondary" onClick={() => addDetailItem(field)}>{t(addKey)}</Btn>
      </div>
    );
    sectionBody = (
      <form
        id="ps-helper-qualifications"
        onSubmit={saveCore}
        className="space-y-5"
        data-track="ui.c78adb519b.8" data-track-private
      >
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input type="checkbox" id="qual-licensed" checked={!!core.is_licensed}
              onChange={e => setCore({ ...core, is_licensed: e.target.checked })}
              className="accent-orange-500" data-track="ui.c78adb519b.9" />
            <label htmlFor="qual-licensed" className="text-sm text-fg-gray">{t('helperDashboard.licensedLabel')}</label>
          </div>
          <div className="flex items-center gap-2">
            <input type="checkbox" id="qual-insured" checked={!!core.is_insured}
              onChange={e => setCore({ ...core, is_insured: e.target.checked })}
              className="accent-orange-500" data-track="ui.c78adb519b.10" />
            <label htmlFor="qual-insured" className="text-sm text-fg-gray">{t('helperDashboard.insuredLabel')}</label>
          </div>
        </div>
        {renderDetailList('license_details', 'helperDashboard.licensesTitle', 'helperDashboard.noLicenses', 'helperDashboard.addLicenseBtn')}
        {renderDetailList('insurance_details', 'helperDashboard.insuranceTitle', 'helperDashboard.noInsurance', 'helperDashboard.addInsuranceBtn')}
        {(() => {
          // Slice B (mockup): Verified callout from the real /me flags.
          const checks = resolveTrustCheckStates({
            isIdentityVerified: verification.idVerified,
            isBackgroundChecked: verification.bgChecked,
          });
          const verified = checks.id === 'verified';
          return (
            <div
              className={`rounded-xl border p-3 text-sm ${
                verified
                  ? 'border-emerald-700/50 bg-emerald-500/12 text-fg-gray'
                  : 'border-amber-700/50 bg-amber-500/12 text-fg-gray'
              }`}
              role="note"
            >
              {verified ? (
                <p>
                  <span className="font-bold text-fg-white">{t('profileStudio.verifiedIdLine')}</span>{' '}
                  {checks.background === 'verified'
                    ? t('profileStudio.bgCheckedLine')
                    : t('profileStudio.bgPendingLine')}
                </p>
              ) : (
                <p>
                  {t('profileStudio.idNotVerifiedLine')}{' '}
                  <Link to="/verify-identity" className="font-semibold text-fg-orange-muted underline hover:text-fg-orange">
                    {t('helperDashboard.verifyId')}
                  </Link>
                </p>
              )}
            </div>
          );
        })()}
      </form>
    );
  } else if (section === 'hours') {
    // Single availability editor: weekly template + dated exceptions, all in
    // the one system. It saves itself; nothing here writes availability_json.
    // The sticky Save bar calls the editor's own save function (same path).
    sectionBody = (
      <HelperAvailabilityEditor
        onTemplateLoaded={(tpl) => setHasSchedule((tpl || []).length > 0)}
        saveRef={hoursSaveRef}
        onDirtyChange={setHoursDirty}
      />
    );
  } else if (section === 'services') {
    sectionBody = (
      <>
        <PerItemSaveCallout section="services" />
        {services.length === 0 && <p className="text-fg-gray text-sm mb-4">{t('helperDashboard.noServices')}</p>}
        <div className="space-y-2 mb-5">
          {services.map(s => (
            <div key={s.id} className="p-3 bg-surf-gray-800 rounded-xl border border-line-gray-700">
              {editingServiceId === s.id ? (
                <form onSubmit={saveEditService} className="space-y-3" data-track="ui.c78adb519b.4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-fg-orange-muted uppercase tracking-wider">{t('helperDashboard.editServiceHeader')}</p>
                    <div className="flex gap-2">
                      <Btn type="button" variant="secondary" onClick={cancelEditService}>{t('common.cancel')}</Btn>
                      <Btn type="submit">{t('common.save')}</Btn>
                    </div>
                  </div>
                  <Input label={t('helperDashboard.serviceName')} value={editSvc.name}
                    onChange={e => setEditSvc({ ...editSvc, name: e.target.value })}
                    placeholder={t('helperDashboard.serviceNamePlaceholder')} required />
                  <Textarea label={t('helperDashboard.serviceDesc')} rows={2} value={editSvc.description}
                    onChange={e => setEditSvc({ ...editSvc, description: e.target.value })}
                    placeholder={t('helperDashboard.serviceDescPlaceholder')} />
                  <div className="grid grid-cols-3 gap-3">
                    <Input label={t('helperDashboard.priceLabel')} type="number" min="0" value={editSvc.price}
                      onChange={e => setEditSvc({ ...editSvc, price: e.target.value })} />
                    <Select label={t('helperDashboard.priceUnit')} value={editSvc.price_unit}
                      onChange={e => setEditSvc({ ...editSvc, price_unit: e.target.value })}>
                      <option value="flat">{t('helperDashboard.unitFlat')}</option>
                      <option value="hour">{t('helperDashboard.unitHour')}</option>
                      <option value="starting_at">{t('helperDashboard.unitStartingAt')}</option>
                      <option value="quote">{t('helperDashboard.unitQuote')}</option>
                    </Select>
                    <Input label={t('helperDashboard.duration')} value={editSvc.duration}
                      onChange={e => setEditSvc({ ...editSvc, duration: e.target.value })} placeholder={t('helperDashboard.durationPlaceholder')} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <Input label={t('helperDashboard.category')} value={editSvc.category}
                      onChange={e => setEditSvc({ ...editSvc, category: e.target.value })} placeholder={t('helperDashboard.categoryPlaceholder')} />
                    <div className="flex items-center gap-2 pt-5">
                      <input type="checkbox" id={`popular-edit-${s.id}`} checked={editSvc.popular}
                        onChange={e => setEditSvc({ ...editSvc, popular: e.target.checked })} className="accent-orange-500" data-track="ui.c78adb519b.5" />
                      <label htmlFor={`popular-edit-${s.id}`} className="text-sm text-fg-gray">{t('helperDashboard.markPopular')}</label>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-fg-white">{s.name}</p>
                    <p className="text-xs text-fg-gray-muted">{s.category} · ${s.price} / {s.price_unit}</p>
                    {s.description && <p className="text-xs text-fg-gray-muted mt-1">{s.description}</p>}
                  </div>
                  <div className="flex flex-shrink-0 gap-2">
                    <Btn variant="secondary" type="button" onClick={() => beginEditService(s)}>{t('common.edit')}</Btn>
                    <Btn variant="danger" type="button" onClick={() => deleteService(s.id)}>{t('helperDashboard.delete')}</Btn>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        <form onSubmit={addService} className="space-y-3 border-t border-line-gray-800 pt-4" data-track="ui.c78adb519b.6">
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider">{t('helperDashboard.addServiceHeader')}</p>
          <Input label={t('helperDashboard.serviceName')} value={newSvc.name}
            onChange={e => setNewSvc({ ...newSvc, name: e.target.value })}
            placeholder={t('helperDashboard.serviceNamePlaceholder')} required />
          <Textarea label={t('helperDashboard.serviceDesc')} rows={2} value={newSvc.description}
            onChange={e => setNewSvc({ ...newSvc, description: e.target.value })}
            placeholder={t('helperDashboard.serviceDescPlaceholder')} />
          <div className="grid grid-cols-3 gap-3">
            <Input label={t('helperDashboard.priceLabel')} type="number" min="0" value={newSvc.price}
              onChange={e => setNewSvc({ ...newSvc, price: e.target.value })} />
            <Select label={t('helperDashboard.priceUnit')} value={newSvc.price_unit}
              onChange={e => setNewSvc({ ...newSvc, price_unit: e.target.value })}>
              <option value="flat">{t('helperDashboard.unitFlat')}</option>
              <option value="hour">{t('helperDashboard.unitHour')}</option>
              <option value="starting_at">{t('helperDashboard.unitStartingAt')}</option>
              <option value="quote">{t('helperDashboard.unitQuote')}</option>
            </Select>
            <Input label={t('helperDashboard.duration')} value={newSvc.duration}
              onChange={e => setNewSvc({ ...newSvc, duration: e.target.value })} placeholder={t('helperDashboard.durationPlaceholder')} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('helperDashboard.category')} value={newSvc.category}
              onChange={e => setNewSvc({ ...newSvc, category: e.target.value })} placeholder={t('helperDashboard.categoryPlaceholder')} />
            <div className="flex items-center gap-2 pt-5">
              <input type="checkbox" id="popular" checked={newSvc.popular}
                onChange={e => setNewSvc({ ...newSvc, popular: e.target.checked })} className="accent-orange-500" data-track="ui.c78adb519b.7" />
              <label htmlFor="popular" className="text-sm text-fg-gray">{t('helperDashboard.markPopular')}</label>
            </div>
          </div>
          <Btn type="submit">{t('helperDashboard.addServiceBtn')}</Btn>
        </form>
      </>
    );
  } else if (section === 'skills') {
    // Item 156: the skill builder, as chips (mockup). The category select
    // and years field stay in the add form; delete keeps the 5s undo toast.
    // Chips show name + years only: GET /helper-profile/skills returns no
    // endorsement count, and none is fabricated (D-1212).
    sectionBody = (
      <>
        <PerItemSaveCallout section="skills" />
        {skills.length === 0 && <p className="text-fg-gray text-sm mb-4">{t('helperDashboard.noSkills')}</p>}
        <SkillChipList skills={skills} onRemove={deleteSkill} />
        {skills.length > 0 && (
          <p className="text-xs text-fg-gray-muted mb-4">{t('profileStudio.endorsementsNote')}</p>
        )}
        <form onSubmit={addSkill} className="space-y-3 border-t border-line-gray-800 pt-4" data-track="ui.c78adb519b.11">
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider">{t('helperDashboard.addSkillHeader')}</p>
          <Select label={t('helperDashboard.skillCategory')} value={newSkill.category_id}
            onChange={e => setNewSkill({ ...newSkill, category_id: e.target.value })} required>
            <option value="">{t('helperDashboard.skillCategoryPlaceholder')}</option>
            {skillCategories.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Input label={t('helperDashboard.skillName')} value={newSkill.skill_name}
            onChange={e => setNewSkill({ ...newSkill, skill_name: e.target.value })}
            placeholder={t('helperDashboard.skillNamePlaceholder')} maxLength={100} required />
          <Input label={t('helperDashboard.skillYears')} type="number" min="0" max="60" value={newSkill.years_exp}
            onChange={e => setNewSkill({ ...newSkill, years_exp: e.target.value })} placeholder="5" />
          <Btn type="submit">{t('helperDashboard.addSkillBtn')}</Btn>
        </form>
      </>
    );
  } else if (section === 'faqs') {
    sectionBody = (
      <>
        <PerItemSaveCallout section="faqs" />
        {faqs.length === 0 && <p className="text-fg-gray text-sm mb-4">{t('helperDashboard.noFaqs')}</p>}
        <div className="space-y-2 mb-5">
          {faqs.map(f => (
            <div key={f.id} className="p-3 bg-surf-gray-800 rounded-xl border border-line-gray-700">
              {editingFaqId === f.id ? (
                <form onSubmit={saveEditFaq} className="space-y-3" data-track="ui.c78adb519b.8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-fg-orange-muted uppercase tracking-wider">{t('helperDashboard.editFaqHeader')}</p>
                    <div className="flex gap-2">
                      <Btn type="button" variant="secondary" onClick={cancelEditFaq}>{t('common.cancel')}</Btn>
                      <Btn type="submit">{t('common.save')}</Btn>
                    </div>
                  </div>
                  <Input label={t('helperDashboard.questionLabel')} value={editFaq.question}
                    onChange={e => setEditFaq({ ...editFaq, question: e.target.value })}
                    placeholder={t('helperDashboard.questionPlaceholder')} required />
                  <Textarea label={t('helperDashboard.answerLabel')} rows={3} value={editFaq.answer}
                    onChange={e => setEditFaq({ ...editFaq, answer: e.target.value })} required />
                </form>
              ) : (
                <>
                  <div className="flex justify-between items-start gap-2">
                    <p className="text-sm font-semibold text-fg-white">{f.question}</p>
                    <div className="flex flex-shrink-0 gap-2">
                      <Btn variant="secondary" type="button" onClick={() => beginEditFaq(f)}>{t('common.edit')}</Btn>
                      <Btn variant="danger" type="button" onClick={() => deleteFaq(f.id)}>{t('helperDashboard.delete')}</Btn>
                    </div>
                  </div>
                  <p className="text-xs text-fg-gray-muted mt-1 leading-relaxed">{f.answer}</p>
                </>
              )}
            </div>
          ))}
        </div>
        <form onSubmit={addFaq} className="space-y-3 border-t border-line-gray-800 pt-4" data-track="ui.c78adb519b.9">
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider">{t('helperDashboard.addFaqHeader')}</p>
          <Input label={t('helperDashboard.questionLabel')} value={newFaq.question}
            onChange={e => setNewFaq({ ...newFaq, question: e.target.value })}
            placeholder={t('helperDashboard.questionPlaceholder')} required />
          <Textarea label={t('helperDashboard.answerLabel')} rows={3} value={newFaq.answer}
            onChange={e => setNewFaq({ ...newFaq, answer: e.target.value })} required />
          <Btn type="submit">{t('helperDashboard.addFaqBtn')}</Btn>
        </form>
      </>
    );
  } else if (section === 'policies') {
    sectionBody = (
      <>
        <PerItemSaveCallout section="policies" />
        {policies.length === 0 && <p className="text-fg-gray text-sm mb-4">{t('helperDashboard.noPolicies')}</p>}
        <div className="space-y-2 mb-5">
          {policies.map(p => (
            <div key={p.id} className="p-3 bg-surf-gray-800 rounded-xl border border-line-gray-700">
              {editingPolicyId === p.id ? (
                <form onSubmit={saveEditPolicy} className="space-y-3" data-track="ui.c78adb519b.10" data-track-private>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-fg-orange-muted uppercase tracking-wider">{t('helperDashboard.editPolicyHeader')}</p>
                    <div className="flex gap-2">
                      <Btn type="button" variant="secondary" onClick={cancelEditPolicy}>{t('common.cancel')}</Btn>
                      <Btn type="submit">{t('common.save')}</Btn>
                    </div>
                  </div>
                  <Input label={t('helperDashboard.policyTitle')} value={editPol.title}
                    onChange={e => setEditPol({ ...editPol, title: e.target.value })}
                    placeholder={t('helperDashboard.policyTitlePlaceholder')} required />
                  <Textarea label={t('helperDashboard.policyDetails')} rows={3} value={editPol.content}
                    onChange={e => setEditPol({ ...editPol, content: e.target.value })} required />
                  <Select label={t('helperDashboard.iconLabel')} value={editPol.icon}
                    onChange={e => setEditPol({ ...editPol, icon: e.target.value })}>
                    <option value="calendar-x">{t('helperDashboard.iconCancellation')}</option>
                    <option value="credit-card">{t('helperDashboard.iconPayment')}</option>
                    <option value="shield-check">{t('helperDashboard.iconSafetyGuarantee')}</option>
                    <option value="shield">{t('helperDashboard.iconGeneral')}</option>
                  </Select>
                </form>
              ) : (
                <>
                  <div className="flex justify-between items-start gap-2">
                    <p className="text-sm font-semibold text-fg-white">{p.title}</p>
                    <div className="flex flex-shrink-0 gap-2">
                      <Btn variant="secondary" type="button" onClick={() => beginEditPolicy(p)}>{t('common.edit')}</Btn>
                      <Btn variant="danger" type="button" onClick={() => deletePolicy(p.id)}>{t('helperDashboard.delete')}</Btn>
                    </div>
                  </div>
                  <p className="text-xs text-fg-gray-muted mt-1 leading-relaxed">{p.content}</p>
                </>
              )}
            </div>
          ))}
        </div>
        <form onSubmit={addPolicy} className="space-y-3 border-t border-line-gray-800 pt-4" data-track="ui.c78adb519b.11" data-track-private>
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider">{t('helperDashboard.addPolicyHeader')}</p>
          <Input label={t('helperDashboard.policyTitle')} value={newPol.title}
            onChange={e => setNewPol({ ...newPol, title: e.target.value })}
            placeholder={t('helperDashboard.policyTitlePlaceholder')} required />
          <Textarea label={t('helperDashboard.policyDetails')} rows={3} value={newPol.content}
            onChange={e => setNewPol({ ...newPol, content: e.target.value })} required />
          <Select label={t('helperDashboard.iconLabel')} value={newPol.icon}
            onChange={e => setNewPol({ ...newPol, icon: e.target.value })}>
            <option value="calendar-x">{t('helperDashboard.iconCancellation')}</option>
            <option value="credit-card">{t('helperDashboard.iconPayment')}</option>
            <option value="shield-check">{t('helperDashboard.iconSafetyGuarantee')}</option>
            <option value="shield">{t('helperDashboard.iconGeneral')}</option>
          </Select>
          <Btn type="submit">{t('helperDashboard.addPolicyBtn')}</Btn>
        </form>
      </>
    );
  } else if (section === 'media') {
    sectionBody = <ProfileMediaSection userId={user?.id} />;
  } else if (section === 'gallery') {
    sectionBody = (
      <>
        <PerItemSaveCallout section="gallery" />
        {gallery.length === 0 && <p className="text-fg-gray text-sm mb-4">{t('helperDashboard.noPhotos')}</p>}
        <p className="text-xs text-gray-700 dark:text-gray-400 mb-3">{t('helperDashboard.galleryCount', { count: gallery.length, max: 30 })}</p>
        {gallery.length >= 30 && <p className="text-xs text-amber-700 dark:text-amber-400 mb-3" role="note">{t('helperDashboard.galleryFull')}</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-5">
          {gallery.map(g => (
            <div key={g.id} className="relative group rounded-xl overflow-hidden bg-surf-gray-800 border border-line-gray-700 aspect-square flex items-center justify-center">
              {!failedImages[g.id] ? (
                <img src={g.url} alt={g.caption || t('helperDashboard.workPhoto')} className="w-full h-full object-cover"
                  onError={() => setFailedImages(p => ({ ...p, [g.id]: true }))} />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-surf-gray-700 text-fg-gray-muted text-xs text-center p-2">
                  <span>{t('helperDashboard.imageLoadError') || 'Image failed to load'}</span>
                </div>
              )}
              <button type="button" onClick={() => deleteImage(g.id)}
                aria-label={t('helperDashboard.removePhoto')}
                className="absolute top-1.5 end-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition w-6 h-6 bg-solid-red rounded-full flex items-center justify-center text-on-solid text-xs font-bold z-10" data-track="ui.c78adb519b.12">
                ×
              </button>
              {g.caption && (
                <p className="absolute bottom-0 inset-x-0 bg-black/50 text-fg-white text-[10px] px-2 py-1 truncate">{g.caption}</p>
              )}
            </div>
          ))}
        </div>
        <div className="border-t border-line-gray-800 pt-4 mb-4">
          <label className="block text-xs font-semibold text-gray-700 dark:text-gray-400 uppercase tracking-wider mb-2">{t('profileStudio.uploadPhoto')}</label>
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploadingImage || gallery.length >= 30}
            aria-label={t('profileStudio.uploadPhoto')}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              setUploadingImage(true);
              try {
                const fd = new FormData();
                fd.append('image', file);
                if (newImg.caption) fd.append('caption', newImg.caption);
                const r = await api.post('/helper-profile/gallery/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
                setGallery((g) => [...g, r.data]);
                markSaved();
                toast.success(t('helperDashboard.photoAdded'));
              } catch (err) {
                toast.error(err.response?.data?.error || t('helperDashboard.failedAddPhoto'));
              } finally { setUploadingImage(false); e.target.value = ''; }
            }} />
        </div>
        <form onSubmit={addImage} className="space-y-3 border-t border-line-gray-800 pt-4" data-track="ui.c78adb519b.13">
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider">{t('helperDashboard.addPhotoHeader')}</p>
          <Input label={t('helperDashboard.imageUrl')} type="url" value={newImg.url}
            onChange={e => setNewImg({ ...newImg, url: e.target.value })}
            placeholder={t('helperDashboard.imageUrlPlaceholder')} required disabled={uploadingImage} />
          <Input label={t('helperDashboard.captionLabel')} value={newImg.caption} maxLength={200}
            onChange={e => setNewImg({ ...newImg, caption: e.target.value })}
            placeholder={t('helperDashboard.captionPlaceholder')} disabled={uploadingImage} />
          <Btn type="submit" disabled={uploadingImage || gallery.length >= 30}>{uploadingImage ? t('helperDashboard.uploading') : t('helperDashboard.addPhotoBtn')}</Btn>
        </form>
      </>
    );
  } else if (section === 'visibility') {
    sectionBody = (
      <>
        {/* PS-7: draft/publish listing toggle */}
        <div className={`mb-5 rounded-xl border p-4 ${isListed ? 'border-emerald-700/50 bg-emerald-500/12' : 'border-line-gray-800 bg-surf-gray-900/60'}`}>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-fg-white">{t('helperDashboard.listProfilePublicly')}</p>
              <p className="text-xs text-fg-gray-muted mt-0.5">
                {isListed ? t('helperDashboard.listingStatePublished') : t('helperDashboard.listingStateDraft')}
              </p>
            </div>
            <button
              type="button"
              onClick={toggleListing}
              disabled={listingSaving}
              aria-pressed={isListed}
              aria-label={t('helperDashboard.listProfilePublicly')}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                isListed ? 'bg-emerald-600' : 'bg-surf-gray-700'
              } ${listingSaving ? 'opacity-50 cursor-wait' : ''}`} data-track="ui.c78adb519b.14"
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  isListed ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
        <TrustChecksCard idVerified={verification.idVerified} bgChecked={verification.bgChecked} />
        <div className="space-y-2">
          {[
            { key: 'show_services', label: t('helperDashboard.sectionServices') },
            { key: 'show_faqs', label: t('helperDashboard.sectionFaqs') },
            { key: 'show_policies', label: t('helperDashboard.sectionPolicies') },
            { key: 'show_gallery', label: t('helperDashboard.sectionPhotos') },
            { key: 'show_hours', label: t('helperDashboard.sectionAvailability') },
            { key: 'show_reviews', label: t('profileStudio.showReviews') },
          ].map(({ key, label }) => (
            <div key={key} className="flex items-center justify-between p-3 bg-surf-gray-800/40 rounded-lg border border-line-gray-700/70">
              <label className="text-sm font-medium text-fg-gray">{label}</label>
              <button
                type="button"
                onClick={() => toggleVisibility(key)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  visibility[key] ? 'bg-emerald-600' : 'bg-surf-gray-700'
                }`} data-track="ui.c78adb519b.15"
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    visibility[key] ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          ))}
        </div>
      </>
    );
  }

  return (
    <ProfileStudioShell
      title={t('helperDashboard.editProfile')}
      subtitle={t('helperDashboard.editProfileDesc')}
      sections={SECTIONS}
      activeSection={section}
      onSectionChange={handleSectionChange}
      dirty={dirty}
      saving={saving}
      onSave={handleStickySave}
      onDiscard={discardCore}
      saveLabel={saveLabel}
      hideSave={false}
      showSaveActions={showSaveActions}
      statusMessage={statusMessage}
      statusHint={statusHint}
      preview={preview}
      headerExtra={headerExtra}
      readinessPill={{
        label: t('helperDashboard.profileCompleteness') + ` · ${pct}%`,
        ready: pct === 100,
      }}
      completenessStrip={{ ...completenessStrip, onNext: handleSectionChange }}
      panelHint={panelHints[section]}
    >
      {sectionBody}
    </ProfileStudioShell>
  );
}
