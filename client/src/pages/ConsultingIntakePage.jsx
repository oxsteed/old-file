import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { moneyMinor } from '../lib/moneyExact';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import {
  ALL_COUNTRIES,
  COUNTRIES_WITH_REGIONS,
  COUNTRY_CODES_SORTED,
} from '../lib/countries';
import '../styles/ConsultingExperience.css';
import './ConsultingIntakePage.css';
import SectionLoadError from '../components/SectionLoadError';
import { QuickTextBox } from '../components/quick/QuickCompose';
import { deriveQuickFields } from '../shared/quickFields';

// Phase data structure (names will be translated at runtime)
const BUSINESS_PHASES = Array.from({ length: 25 }, (_, i) => ({
  id: i + 1,
  nameKey: `phase${i + 1}`,
}));

// Setup items grouped by category (labels will be translated at runtime)
// 100 services across 18 categories from CONSULTING_SERVICES_COMPLETE.md
const SETUP_ITEMS_GROUPED_KEYS = {
  // ── Original Services ──────────────────────────────────────────────────────
  groupBusinessFormation: [
    { id: 'llc_filing',          labelKey: 'llcFiling' },
    { id: 'ein_registration',    labelKey: 'einRegistration' },
    { id: 'business_address',    labelKey: 'businessAddress' },
    { id: 'operating_docs',      labelKey: 'operatingDocs' },
  ],
  groupDigitalIdentity: [
    { id: 'domain_registration', labelKey: 'domainRegistration' },
    { id: 'business_email',      labelKey: 'businessEmail' },
    { id: 'business_phone',      labelKey: 'businessPhone' },
    { id: 'logo_branding',       labelKey: 'logoBranding' },
  ],
  groupOnlinePresence: [
    { id: 'website_build',       labelKey: 'websiteBuild' },
    { id: 'contact_form',        labelKey: 'contactForm' },
    { id: 'google_business',     labelKey: 'googleBusiness' },
    { id: 'social_media',        labelKey: 'socialMedia' },
  ],
  groupBusinessOperations: [
    { id: 'payment_processor',   labelKey: 'paymentProcessor' },
    { id: 'scheduling_system',   labelKey: 'schedulingSystem' },
    { id: 'client_intake',       labelKey: 'clientIntake' },
    { id: 'invoice_templates',   labelKey: 'invoiceTemplates' },
    { id: 'bookkeeping_system',  labelKey: 'bookkeepingSystem' },
  ],
  groupLaunchSupport: [
    { id: 'outreach_templates',  labelKey: 'outreachTemplates' },
    { id: 'referral_system',     labelKey: 'referralSystem' },
    { id: 'online_listings',     labelKey: 'onlineListings' },
    { id: 'launch_support',      labelKey: 'launchSupport' },
  ],
  // ── Business & AI Services ─────────────────────────────────────────────────
  groupAiResearchTools: [
    { id: 'ai_market_research',    labelKey: 'aiMarketResearch' },
    { id: 'ai_competitor_analysis',labelKey: 'aiCompetitorAnalysis' },
    { id: 'ai_content_creation',   labelKey: 'aiContentCreation' },
    { id: 'ai_business_plan',      labelKey: 'aiBusinessPlan' },
    { id: 'ai_pricing_strategy',   labelKey: 'aiPricingStrategy' },
  ],
  groupStrategyPlanning: [
    { id: 'business_strategy',     labelKey: 'businessStrategy' },
    { id: 'market_positioning',    labelKey: 'marketPositioning' },
    { id: 'niche_definition',      labelKey: 'nicheDefinition' },
    { id: 'service_package_design',labelKey: 'servicePackageDesign' },
    { id: 'growth_roadmap',        labelKey: 'growthRoadmap' },
  ],
  groupMarketingContent: [
    { id: 'email_marketing_setup', labelKey: 'emailMarketingSetup' },
    { id: 'social_content_plan',   labelKey: 'socialContentPlan' },
    { id: 'sales_pitch_dev',       labelKey: 'salesPitchDev' },
    { id: 'website_copy',          labelKey: 'websiteCopy' },
    { id: 'marketing_materials',   labelKey: 'marketingMaterials' },
  ],
  groupOperationsAutomation: [
    { id: 'workflow_automation',   labelKey: 'workflowAutomation' },
    { id: 'client_followup',       labelKey: 'clientFollowup' },
    { id: 'lead_qualification',    labelKey: 'leadQualification' },
    { id: 'database_organization', labelKey: 'databaseOrganization' },
    { id: 'document_template_lib', labelKey: 'documentTemplateLib' },
  ],
  groupFinancialBusiness: [
    { id: 'pricing_calculator',    labelKey: 'pricingCalculator' },
    { id: 'expense_tracking',      labelKey: 'expenseTracking' },
    { id: 'financial_dashboard',   labelKey: 'financialDashboard' },
    { id: 'tax_planning_guide',    labelKey: 'taxPlanningGuide' },
    { id: 'profit_margin_analysis',labelKey: 'profitMarginAnalysis' },
  ],
  groupCustomerSuccess: [
    { id: 'customer_onboarding',   labelKey: 'customerOnboarding' },
    { id: 'customer_retention',    labelKey: 'customerRetention' },
    { id: 'feedback_system',       labelKey: 'feedbackSystem' },
    { id: 'case_study_dev',        labelKey: 'caseStudyDev' },
  ],
  // ── Technical Services ─────────────────────────────────────────────────────
  groupInfrastructureHosting: [
    { id: 'cloud_server_setup',    labelKey: 'cloudServerSetup' },
    { id: 'coolify_deployment',    labelKey: 'coolifyDeployment' },
    { id: 'cloudflare_config',     labelKey: 'cloudflareConfig' },
    { id: 'ssl_tls_setup',         labelKey: 'sslTlsSetup' },
    { id: 'server_monitoring',     labelKey: 'serverMonitoring' },
  ],
  groupDatabaseData: [
    { id: 'postgres_setup',        labelKey: 'postgresSetup' },
    { id: 'database_optimization', labelKey: 'databaseOptimization' },
    { id: 'data_backup_recovery',  labelKey: 'dataBackupRecovery' },
    { id: 'data_migration',        labelKey: 'dataMigration' },
  ],
  groupWebAppDev: [
    { id: 'frontend_framework',    labelKey: 'frontendFramework' },
    { id: 'backend_api_dev',       labelKey: 'backendApiDev' },
    { id: 'fullstack_app_build',   labelKey: 'fullstackAppBuild' },
    { id: 'api_integration',       labelKey: 'apiIntegration' },
    { id: 'perf_optimization',     labelKey: 'perfOptimization' },
  ],
  groupDevOps: [
    { id: 'cicd_pipeline',         labelKey: 'cicdPipeline' },
    { id: 'docker_containerization',labelKey: 'dockerContainerization' },
    { id: 'infrastructure_as_code',labelKey: 'infrastructureAsCode' },
    { id: 'automated_backups',     labelKey: 'automatedBackups' },
  ],
  groupSecurityCompliance: [
    { id: 'security_audit',        labelKey: 'securityAudit' },
    { id: 'user_auth_setup',       labelKey: 'userAuthSetup' },
    { id: 'gdpr_compliance',       labelKey: 'gdprCompliance' },
  ],
  groupIntegrationsAutomation: [
    { id: 'webhook_api_automation',labelKey: 'webhookApiAutomation' },
    { id: 'email_sms_integration', labelKey: 'emailSmsIntegration' },
  ],
  groupCustomSolutions: [
    { id: 'custom_saas_dev',       labelKey: 'customSaasDev' },
    { id: 'legacy_modernization',  labelKey: 'legacyModernization' },
  ],
};

// Skill dropdown options for Step 2 (drawn from trades + consulting domains)
const SKILL_OPTIONS = [
  // Trades
  'Landscaping', 'Lawn Mowing', 'Tree Trimming', 'Snow Removal',
  'Cleaning', 'Deep Cleaning', 'Pressure Washing', 'Window Cleaning', 'Carpet Cleaning',
  'Painting', 'Interior Painting', 'Exterior Painting', 'Cabinet Painting', 'Deck Staining',
  'Home Repair', 'Drywall Repair', 'Tile & Grout', 'Fixture Installation', 'Handyman',
  'Electrical', 'Panel Upgrades', 'EV Charger Install', 'Lighting Installation',
  'Plumbing', 'Leak Repair', 'Drain Cleaning', 'Water Heater',
  'HVAC', 'AC Repair', 'Furnace Service', 'Duct Cleaning',
  'Carpentry', 'Custom Cabinetry', 'Deck Building', 'Trim & Molding',
  'Roofing', 'Roof Repair', 'Roof Replacement', 'Gutter Install',
  'Flooring', 'Hardwood Installation', 'Tile Installation', 'Carpet Install',
  'Concrete', 'Driveway Pour', 'Patio Slab', 'Stamped Concrete',
  'Welding', 'MIG Welding', 'Metal Fabrication', 'Custom Metalwork',
  'Moving', 'Packing & Unpacking', 'Junk Removal', 'Furniture Assembly',
  'Pest Control', 'Rodent Control', 'Termite Treatment',
  'Auto', 'Mobile Mechanic', 'Mobile Detailing', 'Oil Change',
  'Appliance Repair', 'Washer & Dryer Repair', 'Refrigerator Repair',
  'Security', 'Security Camera Install', 'Smart Lock Install',
  'Pet Care', 'Pet Sitting', 'Dog Walking',
  'Tutoring', 'Elder Care Assistance', 'Home Organization',
  // Business & Professional
  'Bookkeeping', 'Accounting', 'Tax Preparation',
  'Graphic Design', 'Logo Design', 'Brand Identity',
  'Web Design', 'Web Development', 'App Development',
  'Digital Marketing', 'Social Media Management', 'SEO',
  'Photography', 'Videography', 'Video Editing',
  'Copywriting', 'Content Writing', 'Ghostwriting',
  'Virtual Assistant', 'Data Entry', 'Customer Service',
  'Event Planning', 'Catering', 'Personal Chef',
  'Fitness Training', 'Life Coaching', 'Business Coaching',
  'Real Estate', 'Property Management', 'Interior Design',
  'IT Support', 'Network Setup', 'Cybersecurity',
];

// Countries with states/provinces
// Country / region metadata is now sourced from `client/src/lib/countries.js`
// (single source of truth across the app). The exported names here are kept
// stable so that the rest of this file does not need to be touched.

export default function ConsultingIntakePage() {
  const { user } = useAuth();
  const { state } = useLocation();
  return <ConsultingIntakeForm key={JSON.stringify([user?.id ?? 'guest', currentAuthEpoch(), state?.accessRequestId ?? null])} />;
}

function ConsultingIntakeForm() {
  const navigate = useNavigate();
  const location = useLocation();
  const { state } = location;
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(false);
  const submitLock = useRef(false);
  const mounted = useRef(true);
  const titleRef = useRef(null);
  const fieldsRef = useRef(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [step, setStep] = useState(1);
  // Group 10 audit cycle, slice D (G10-40, item 22): the intake page is
  // the consulting discovery surface. Approved consultants are listed
  // here with links to their public profiles; picking one addresses the
  // intake to them through the existing ?consultant= flow.
  const [directory, setDirectory] = useState([]);
  const [directoryLoaded, setDirectoryLoaded] = useState(false);
  const [directoryError, setDirectoryError] = useState(false);
  const [directoryRetry, setDirectoryRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setDirectoryLoaded(false);
    setDirectoryError(false);
    api.get('/consulting/contractor/public')
      .then(({ data }) => {
        if (!cancelled) {
          if (!Array.isArray(data?.consultants)) throw new Error('Malformed consultant list');
          setDirectory(data.consultants);
          setDirectoryLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) { setDirectoryLoaded(true); setDirectoryError(true); }
      });
    return () => { cancelled = true; };
  }, [directoryRetry]);
  // Group 10 Slice B (511): an intake addressed to a consultant from their
  // public profile (?consultant=<userId>). The profile must be approved and
  // active; anything else leaves the intake unaddressed rather than
  // mis-addressing it.
  const consultantId = new URLSearchParams(location.search).get('consultant');
  const [addressed, setAddressed] = useState(null);
  const [consultantRetry, setConsultantRetry] = useState(0);
  const resolvedConsultant = addressed?.id === consultantId ? addressed : null;
  const addressedConsultant = resolvedConsultant?.profile || null;
  const addressedConsultantUnavailable = resolvedConsultant?.unavailable === true;
  const addressedLoading = Boolean(consultantId && !resolvedConsultant);

  useEffect(() => {
    setAddressed(null);
    if (!consultantId) return;
    let cancelled = false;
    const epoch = currentAuthEpoch();
    api.get(`/consulting/contractor/public/${encodeURIComponent(consultantId)}`)
      .then(({ data }) => {
        if (cancelled || !isCurrentAuthEpoch(epoch)) return;
        if (!data?.profile || String(data.profile.user_id) !== consultantId) throw new Error('Unverified consultant');
        setAddressed({ id: consultantId, profile: data.profile });
      })
      .catch(() => {
        if (!cancelled && isCurrentAuthEpoch(epoch)) setAddressed({ id: consultantId, unavailable: true });
      });
    return () => { cancelled = true; };
  }, [consultantId, consultantRetry]);

  // Build localized business phases
  const businessPhases = BUSINESS_PHASES.map(phase => ({
    id: phase.id,
    name: t(`consulting.intake.businessPhases.${phase.nameKey}`),
  }));

  // Build localized setup items grouped
  const setupItemsGrouped = Object.entries(SETUP_ITEMS_GROUPED_KEYS).reduce((acc, [groupKey, items]) => {
    const groupName = t(`consulting.intake.setupItems.${groupKey}`);
    acc[groupName] = items.map(item => ({
      ...item,
      label: t(`consulting.intake.setupItems.${item.labelKey}`),
    }));
    return acc;
  }, {});

  // Build localized packages
  const packages = {
    initial: {
      name: t('consulting.intake.packageDetails.initial.name'),
      price: 100,
      timeline: t('consulting.intake.packageDetails.initial.timeline'),
      forWho: t('consulting.intake.packageDetails.initial.forWho'),
      features: [
        t('consulting.intake.packageDetails.initial.features.0'),
        t('consulting.intake.packageDetails.initial.features.1'),
        t('consulting.intake.packageDetails.initial.features.2'),
        t('consulting.intake.packageDetails.initial.features.3'),
        t('consulting.intake.packageDetails.initial.features.4'),
      ],
    },
    foundation: {
      name: t('consulting.intake.packageDetails.foundation.name'),
      price: 750,
      timeline: t('consulting.intake.packageDetails.foundation.timeline'),
      forWho: t('consulting.intake.packageDetails.foundation.forWho'),
      features: [
        t('consulting.intake.packageDetails.foundation.features.0'),
        t('consulting.intake.packageDetails.foundation.features.1'),
        t('consulting.intake.packageDetails.foundation.features.2'),
        t('consulting.intake.packageDetails.foundation.features.3'),
        t('consulting.intake.packageDetails.foundation.features.4'),
        t('consulting.intake.packageDetails.foundation.features.5'),
        t('consulting.intake.packageDetails.foundation.features.6'),
      ],
    },
    launch: {
      name: t('consulting.intake.packageDetails.launch.name'),
      price: 1500,
      timeline: t('consulting.intake.packageDetails.launch.timeline'),
      forWho: t('consulting.intake.packageDetails.launch.forWho'),
      features: [
        t('consulting.intake.packageDetails.launch.features.0'),
        t('consulting.intake.packageDetails.launch.features.1'),
        t('consulting.intake.packageDetails.launch.features.2'),
        t('consulting.intake.packageDetails.launch.features.3'),
        t('consulting.intake.packageDetails.launch.features.4'),
        t('consulting.intake.packageDetails.launch.features.5'),
        t('consulting.intake.packageDetails.launch.features.6'),
        t('consulting.intake.packageDetails.launch.features.7'),
      ],
      popular: true,
    },
    accelerator: {
      name: t('consulting.intake.packageDetails.accelerator.name'),
      price: 3000,
      timeline: t('consulting.intake.packageDetails.accelerator.timeline'),
      forWho: t('consulting.intake.packageDetails.accelerator.forWho'),
      features: [
        t('consulting.intake.packageDetails.accelerator.features.0'),
        t('consulting.intake.packageDetails.accelerator.features.1'),
        t('consulting.intake.packageDetails.accelerator.features.2'),
        t('consulting.intake.packageDetails.accelerator.features.3'),
        t('consulting.intake.packageDetails.accelerator.features.4'),
        t('consulting.intake.packageDetails.accelerator.features.5'),
        t('consulting.intake.packageDetails.accelerator.features.6'),
        t('consulting.intake.packageDetails.accelerator.features.7'),
        t('consulting.intake.packageDetails.accelerator.features.8'),
      ],
    },
  };

  const [form, setForm] = useState({
    // Step 1
    email: user?.email || '',
    first_name: user?.first_name || '',
    last_name: user?.last_name || '',
    phone: user?.phone || '',
    referral_source: '',

    // Step 2
    skill_description: '',
    target_market: '',
    has_revenue: '',
    business_name_decided: '',
    business_name: '',
    operating_country: user?.country || '',
    operating_state: user?.state || '',

    // Step 3
    setup_items_selected: [],
    select_all_chosen: false,
    current_phase: '',
    additional_notes: '',
    urgency: '',

    // Step 4
    package_selected: '',
  });

  // Quick create Q9: one sentence about the business pre-selects the skill,
  // the setup items and a suggested package. The package choice and the
  // payment step stay explicit (nothing is chosen for the customer).
  const [quickDescribe, setQuickDescribe] = useState('');
  const [suggestedPackage, setSuggestedPackage] = useState('');
  const [quickApplied, setQuickApplied] = useState(false);
  const applyQuickDescribe = () => {
    const allIds = new Set(Object.values(SETUP_ITEMS_GROUPED_KEYS).flat().map((item) => item.id));
    const derived = deriveQuickFields('consulting', quickDescribe, { skills: SKILL_OPTIONS });
    setForm((prev) => ({
      ...prev,
      skill_description: prev.skill_description || derived.skill_description || '',
      setup_items_selected: prev.setup_items_selected.length ? prev.setup_items_selected : (derived.setup_items_selected || []).filter((id) => allIds.has(id)),
      additional_notes: prev.additional_notes || quickDescribe.trim().slice(0, 2000),
    }));
    setSuggestedPackage(derived.suggested_package || '');
    setQuickApplied(true);
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value, ...(name === 'operating_country' && value !== prev.operating_country ? { operating_state: '' } : {}) }));
  };

  const handleCheckbox = (itemId) => {
    setForm(prev => {
      const items = prev.setup_items_selected.includes(itemId)
        ? prev.setup_items_selected.filter(id => id !== itemId)
        : [...prev.setup_items_selected, itemId];
      return { ...prev, setup_items_selected: items,
        select_all_chosen: items.length === Object.values(SETUP_ITEMS_GROUPED_KEYS).flat().length };
    });
  };

  const handleSelectAll = () => {
    if (form.select_all_chosen) {
      setForm(prev => ({
        ...prev,
        select_all_chosen: false,
        setup_items_selected: [],
      }));
    } else {
      const allItems = Object.values(SETUP_ITEMS_GROUPED_KEYS)
        .flatMap(group => group.map(item => item.id));
      setForm(prev => ({
        ...prev,
        select_all_chosen: true,
        setup_items_selected: allItems,
      }));
    }
  };

  const validateStep = () => {
    const invalid = [...(fieldsRef.current?.querySelectorAll('input,select,textarea') || [])].find(field => !field.checkValidity());
    if (invalid) { invalid.reportValidity(); return false; }
    if (step === 1) {
      if (!form.email || !form.first_name || !form.last_name || !form.phone) {
        toast.error(t('consulting.intake.formErrors.fillContactInfo'));
        return false;
      }
      return true;
    } else if (step === 2) {
      if (!form.skill_description || !form.target_market || !form.has_revenue || !form.business_name_decided || !form.operating_country || !form.operating_state) {
        toast.error(t('consulting.intake.formErrors.fillSkillInfo'));
        return false;
      }
      if (form.business_name_decided === 'yes' && !form.business_name) {
        toast.error(t('consulting.intake.formErrors.enterBusinessName'));
        return false;
      }
      return true;
    } else if (step === 3) {
      if (!form.urgency || form.setup_items_selected.length === 0) {
        toast.error(t('consulting.intake.formErrors.selectSetupItems'));
        return false;
      }
      return true;
    } else if (step === 4) {
      if (!form.package_selected) {
        toast.error(t('consulting.intake.formErrors.selectPackage'));
        return false;
      }
      return true;
    }
    return true;
  };

  const handleNext = () => {
    if (validateStep()) {
      setStep(step + 1);
      requestAnimationFrame(() => { titleRef.current?.focus(); titleRef.current?.scrollIntoView({ block: 'start' }); });
    }
  };

  const handleSubmit = async () => {
    if (!validateStep() || submitLock.current || addressedLoading || !packages[form.package_selected]) return;
    const accessRequestId = state?.accessRequestId;
    if (accessRequestId && String(user?.id) !== state.accessAccountId) {
      toast.error(t('consulting.intake.formErrors.failedSubmit'));
      return;
    }

    const epoch = currentAuthEpoch();
    submitLock.current = true;
    setLoading(true);
    try {
      const packagePrice = packages[form.package_selected].price;

      await api.post('/consulting/business-launch/submit', {
        email: form.email,
        first_name: form.first_name,
        last_name: form.last_name,
        phone: form.phone,
        referral_source: form.referral_source,
        skill_description: form.skill_description,
        target_market: form.target_market,
        has_revenue: form.has_revenue,
        business_name_decided: form.business_name_decided === 'yes',
        business_name: form.business_name || null,
        operating_country: form.operating_country,
        operating_state: form.operating_state,
        setup_items_selected: form.setup_items_selected,
        select_all_chosen: form.select_all_chosen,
        current_phase: form.current_phase ? parseInt(form.current_phase) : null,
        additional_notes: form.additional_notes,
        urgency: form.urgency,
        package_selected: form.package_selected,
        package_price: packagePrice,
        ...(accessRequestId && { access_request_id: accessRequestId }),
        ...(addressedConsultant?.user_id && { consultant_id: addressedConsultant.user_id }),
      });

      if (!mounted.current || !isCurrentAuthEpoch(epoch)) return;
      toast.success(t('consulting.intake.formSuccess'));
      if (accessRequestId) navigate('/settings/applications', { replace: true });
      else navigate('/');
    } catch (err) {
      if (mounted.current && isCurrentAuthEpoch(epoch)) toast.error(t('consulting.intake.formErrors.failedSubmit'));
    } finally {
      submitLock.current = false;
      if (mounted.current && isCurrentAuthEpoch(epoch)) setLoading(false);
    }
  };

  // Get all setup items as flat array
  const allSetupItems = Object.values(setupItemsGrouped).flatMap(group => group);

  return (
    <PageShell>
      <PageMeta
        title="OxSteed Founder Development Program"
        description="Turn your skill into a real business. Setup, branding, website, and launch support included."
        url={`${window.location.origin}/consulting-intake`}
      />


      <div className="consulting-experience co-intake" style={{ minHeight: '100vh', background: 'var(--color-bg)' }}>
        {/* ── Split-screen wrapper ────────────────────────────────────────── */}
        <div className="co-intake-layout">

          {/* ── Left panel: services list (sticky) ─────────────────────── */}
          <ServicesPanel setupItemsGrouped={setupItemsGrouped} t={t} />

          {/* ── Right panel: multi-step form ───────────────────────────── */}
          <div className="consulting-form-panel" style={{ flex: 1, minWidth: 0, padding: '2rem 2rem 2rem 1.5rem' }}>
            <div style={{ maxWidth: '800px', margin: '0 auto' }}>
          {/* Progress Bar */}
          <div className="co-intake-progress co-card">
            <p className="co-intake-step" role="status">{t('consulting.intake.redesign.stepOf', { step, total: 5 })}<span className="co-intake-mobile-stage"> · {[
              t('consulting.intake.progressContact'), t('consulting.intake.progressSkillOffer'),
              t('consulting.intake.progressSetupNeeds'), t('consulting.intake.progressPackage'),
              t('consulting.intake.progressConfirm'),
            ][step - 1]}</span></p>
            <ol className="co-intake-steps">
              <li aria-current={step === 1 ? 'step' : undefined} data-complete={step > 1}><span className="co-intake-step-number">1</span><span className="co-intake-step-label">{t('consulting.intake.progressContact')}</span></li>
              <li aria-current={step === 2 ? 'step' : undefined} data-complete={step > 2}><span className="co-intake-step-number">2</span><span className="co-intake-step-label">{t('consulting.intake.progressSkillOffer')}</span></li>
              <li aria-current={step === 3 ? 'step' : undefined} data-complete={step > 3}><span className="co-intake-step-number">3</span><span className="co-intake-step-label">{t('consulting.intake.progressSetupNeeds')}</span></li>
              <li aria-current={step === 4 ? 'step' : undefined} data-complete={step > 4}><span className="co-intake-step-number">4</span><span className="co-intake-step-label">{t('consulting.intake.progressPackage')}</span></li>
              <li aria-current={step === 5 ? 'step' : undefined} data-complete={step > 5}><span className="co-intake-step-number">5</span><span className="co-intake-step-label">{t('consulting.intake.progressConfirm')}</span></li>
            </ol>
            <div role="progressbar" aria-label={t('consulting.intake.redesign.stepOf', { step, total: 5 })} aria-valuemin={0} aria-valuemax={5} aria-valuenow={step} style={{ width: '100%', height: '4px', background: 'var(--color-border)', borderRadius: '2px', overflow: 'hidden' }}>
              <div style={{
                height: '100%',
                background: 'var(--color-primary)',
                width: `${(step / 5) * 100}%`,
                transition: 'width 0.3s ease',
              }} />
            </div>
          </div>

          {/* Card */}
          <div className="co-card co-intake-form" style={{
            background: 'var(--color-surface)',
            border: '1px solid var(--color-border)',
            borderRadius: '16px',
            padding: '2.5rem',
            boxShadow: 'var(--shadow-md)',
          }}>
            {/* Title & Subtitle */}
            <h1 ref={titleRef} tabIndex={-1} style={{ margin: '0 0 1rem', fontSize: '1.75rem', fontWeight: 700 }}>
              {step === 1 && t('consulting.intake.step1Title')}
              {step === 2 && t('consulting.intake.step2Title')}
              {step === 3 && t('consulting.intake.step3Title')}
              {step === 4 && t('consulting.intake.step4Title')}
              {step === 5 && t('consulting.intake.step5Title')}
            </h1>

            <p style={{ margin: '0 0 2rem', fontSize: '1rem', color: 'var(--color-text-muted)', lineHeight: 1.6 }}>
              {step === 1 && t('consulting.intake.step1Subtitle')}
              {step === 2 && t('consulting.intake.step2Subtitle')}
              {step === 3 && t('consulting.intake.step3Subtitle')}
              {step === 4 && t('consulting.intake.step4Subtitle')}
              {step === 5 && t('consulting.intake.step5Subtitle')}
            </p>

            {/* Group 10 Slice B (511): addressed-consultant banner */}
            {addressedConsultant && (
              <div role="status" style={{
                margin: '0 0 2rem', padding: '0.9rem 1.1rem', borderRadius: '12px',
                background: 'var(--color-success-bg, #ecfdf5)', border: '1px solid var(--color-success-border, #a7f3d0)',
                color: 'var(--color-text)', fontSize: '0.95rem', lineHeight: 1.5,
              }}>
                {t('consulting.intake.addressedTo', {
                  name: `${addressedConsultant.first_name || ''} ${addressedConsultant.last_name || ''}`.trim(),
                })}
              </div>
            )}
            {addressedLoading && <p role="status" className="co-intake-note">{t('consulting.intake.redesign.loadingConsultant')}</p>}
            {addressedConsultantUnavailable && (
              <div role="status" style={{
                margin: '0 0 2rem', padding: '0.9rem 1.1rem', borderRadius: '12px',
                background: 'var(--color-warning-bg, #fffbeb)', border: '1px solid var(--color-warning-border, #fde68a)',
                color: 'var(--color-text)', fontSize: '0.95rem', lineHeight: 1.5,
              }}>
                {t('consulting.intake.addressedUnavailable')} <button className="co-secondary" type="button" onClick={() => { setAddressed(null); setConsultantRetry(n => n + 1); }} data-track="ui.b0ba1057d1.13">{t('consulting.intake.redesign.retry')}</button>
              </div>
            )}

            <fieldset ref={fieldsRef} disabled={loading} className="co-intake-fields">
            {/* STEP 1: CONTACT */}
            {step === 1 && (
              <div className="qc-composer qc-consulting-quick">
                <QuickTextBox id="consulting-quick-describe" label={t('quickConsulting.label')} value={quickDescribe} onChange={setQuickDescribe} placeholder={t('quickConsulting.placeholder')} maxLength={2000} />
                <div className="qc-compose-actions">
                  <span className="qc-hint-line">{quickApplied ? t('quickConsulting.applied') : t('quickConsulting.hint')}</span>
                  <button type="button" className="qc-btn qc-btn-ghost" disabled={quickDescribe.trim().length < 10} onClick={applyQuickDescribe} data-track="ui.b0ba1057d1.12">{t('quickConsulting.apply')}</button>
                </div>
              </div>
            )}
            {step === 1 && <Step1Contact form={form} handleInputChange={handleInputChange} t={t} />}

            {/* Group 10 audit cycle, slice D (G10-40, item 22): approved
                consultants, linked to their public profiles. Shown on the
                first step only, and hidden once the intake is addressed to
                one consultant. */}
            {step === 1 && !addressedConsultant && !addressedLoading && (
              <section aria-label={t('consulting.intake.browseConsultants.title')} className="g10d-dir">
                <h2 className="g10d-dir-title">{t('consulting.intake.browseConsultants.title')}</h2>
                <p className="g10d-dir-sub">
                  {t('consulting.intake.browseConsultants.subtitle')}
                </p>
                {!directoryLoaded ? <p role="status" className="co-muted">{t('consulting.intake.redesign.loadingConsultants')}</p> : directoryError ? <SectionLoadError compact onRetry={() => setDirectoryRetry(n => n + 1)} /> : directory.length === 0 ? <p className="co-muted">{t('consulting.intake.redesign.noConsultants')}</p> : null}
                <ul className="g10d-dir-list">
                  {(directoryLoaded && !directoryError ? directory : []).map((consultant) => {
                    const name = `${consultant.first_name || ''} ${consultant.last_name || ''}`.trim();
                    const pricing = consultant.pricingSummary || {};
                    return (
                      <li key={consultant.user_id} className="g10d-dir-card">
                        <div className="g10d-dir-head">
                          <Link
                            to={`/consultants/${encodeURIComponent(consultant.user_id)}`}
                            className="g10d-dir-name"
                            data-track="ui.b0ba1057d1.9"
                          >
                            {name}
                          </Link>
                          {pricing.minimum_package_price_cents != null && pricing.currency && <span className="g10d-dir-price">
                            {t('consulting.intake.browseConsultants.minimumPrice', {
                              amount: moneyMinor(pricing.minimum_package_price_cents, pricing.currency, i18n.language || 'en'),
                            })}
                          </span>}
                        </div>
                        {consultant.headline && (
                          <p className="g10d-dir-headline">{consultant.headline}</p>
                        )}
                        {(consultant.specialties || []).length > 0 && (
                          <p className="g10d-dir-specs">
                            {(consultant.specialties || []).slice(0, 3).join(' • ')}
                          </p>
                        )}
                        <div className="g10d-dir-actions">
                          <Link to={`/consultants/${encodeURIComponent(consultant.user_id)}`} className="g10d-dir-link" data-track="ui.b0ba1057d1.10">
                            {t('consulting.intake.browseConsultants.viewProfile')}
                          </Link>
                          {consultant.accepts_new_referrals ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/consulting-intake?consultant=${encodeURIComponent(consultant.user_id)}`)}
                              className="g10d-dir-start"
                              data-track="ui.b0ba1057d1.11"
                            >
                              {t('consulting.intake.browseConsultants.startWith', { name })}
                            </button>
                          ) : (
                            <span className="g10d-dir-specs">
                              {t('consulting.intake.browseConsultants.notAccepting')}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}



            {/* STEP 2: SKILL & OFFER */}
            {step === 2 && <Step2SkillOffer form={form} handleInputChange={handleInputChange} t={t} />}

            {/* STEP 3: SETUP NEEDS */}
            {step === 3 && (
              <Step3SetupNeeds
                form={form}
                handleInputChange={handleInputChange}
                handleCheckbox={handleCheckbox}
                handleSelectAll={handleSelectAll}
                allSetupItems={allSetupItems}
                businessPhases={businessPhases}
                setupItemsGrouped={setupItemsGrouped}
                t={t}
              />
            )}

            {/* STEP 4: PACKAGE SELECTION */}
            {step === 4 && suggestedPackage && <p className="qc-hint-line ok" role="status">{t('quickConsulting.suggestedPackage', { name: packages[suggestedPackage]?.name || suggestedPackage })}</p>}
            {step === 4 && <Step4PackageSelection form={form} setForm={setForm} packages={packages} locale={i18n.language} t={t} />}

            {/* STEP 5: CONFIRMATION */}
            {step === 5 && <Step5Confirmation form={form} packages={packages} businessPhases={businessPhases} setupItemsGrouped={setupItemsGrouped} locale={i18n.language} t={t} />}

            </fieldset>
            {/* Buttons */}
            <div className="co-intake-actions">
              {step > 1 && (
                <button
                  className="co-secondary"
                  onClick={() => { setStep(step - 1); requestAnimationFrame(() => { titleRef.current?.focus(); titleRef.current?.scrollIntoView({ block: 'start' }); }); }}
                  style={{
                    padding: '0.75rem 1.5rem',
                    borderRadius: '8px',
                    border: '1px solid var(--color-border)',
                    background: 'transparent',
                    color: 'var(--color-text)',
                    fontSize: '0.95rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                  disabled={loading} data-track="ui.b0ba1057d1.1"
                >
                  {t('consulting.intake.buttons.back')}
                </button>
              )}
              <button
                className="co-secondary"
                onClick={() => navigate('/')}
                style={{
                  padding: '0.75rem 1.5rem',
                  borderRadius: '8px',
                  border: '1px solid var(--color-border)',
                  background: 'transparent',
                  color: 'var(--color-text)',
                  fontSize: '0.95rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
                disabled={loading} data-track="ui.b0ba1057d1.2"
              >
                {t('consulting.intake.buttons.cancel')}
              </button>
              <button
                className="co-primary"
                onClick={step === 5 ? handleSubmit : handleNext}
                style={{
                  padding: '0.75rem 1.5rem',
                  borderRadius: '8px',
                  border: 'none',
                  background: 'var(--color-primary)',
                  color: 'white',
                  fontSize: '0.95rem',
                  fontWeight: 600,
                  cursor: loading ? 'not-allowed' : 'pointer',
                  opacity: loading ? 0.7 : 1,
                  transition: 'all 0.2s',
                }}
                disabled={loading || addressedLoading} data-track="ui.b0ba1057d1.3"
              >
                {loading ? t('consulting.intake.buttons.submitting') : step === 5 ? t('consulting.intake.buttons.submit') : t('consulting.intake.buttons.next')}
              </button>
            </div>
            </div>{/* end card */}
            </div>{/* end maxWidth */}
          </div>{/* end right panel */}
        </div>{/* end split-screen wrapper */}
      </div>{/* end page bg */}
    </PageShell>
  );
}

// ── Services Panel (left sticky column) ────────────────────────────────────
function ServicesPanel({ setupItemsGrouped, t }) {
  return (
    <aside className="consulting-services-panel" style={{
      width: '260px',
      flexShrink: 0,
      position: 'sticky',
      top: 0,
      height: '100vh',
      overflowY: 'auto',
      background: 'var(--color-surface)',
      borderRight: '1px solid var(--color-border)',
      padding: '2rem 1.25rem',
      scrollbarWidth: 'thin',
    }}>
      {/* Heading */}
      <p style={{
        fontSize: '0.7rem',
        fontWeight: 700,
        textTransform: 'uppercase',
        letterSpacing: '0.08em',
        color: 'var(--color-primary)',
        marginBottom: '0.4rem',
      }}>
        {t('consulting.intake.servicesPanelHeading')}
      </p>
      <div style={{
        width: '28px',
        height: '2px',
        background: 'var(--color-primary)',
        borderRadius: '1px',
        marginBottom: '1.5rem',
      }} />

      {/* Categories + items */}
      {Object.entries(setupItemsGrouped).map(([groupName, items]) => (
        <div key={groupName} style={{ marginBottom: '1.25rem' }}>
          {/* Category header */}
          <p style={{
            fontSize: '0.7rem',
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.07em',
            color: 'var(--color-primary)',
            marginBottom: '0.5rem',
            paddingBottom: '0.25rem',
            borderBottom: '1px solid var(--color-border)',
          }}>
            {groupName}
          </p>

          {/* Service items */}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {items.map(item => (
              <li key={item.id} style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: '0.4rem',
                fontSize: '0.75rem',
                lineHeight: 1.4,
                color: 'var(--color-text-muted)',
                marginBottom: '0.3rem',
              }}>
                {/* Checkmark icon */}
                <svg
                  viewBox="0 0 12 12"
                  width="11"
                  height="11"
                  style={{ flexShrink: 0, marginTop: '0.15em' }}
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <circle cx="6" cy="6" r="5.5" stroke="var(--color-primary)" strokeWidth="1" />
                  <path d="M3.5 6l1.8 1.8 3.2-3.2" stroke="var(--color-primary)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </aside>
  );
}

// STEP 1: CONTACT
function Step1Contact({ form, handleInputChange, t }) {
  const referralOptions = [
    { value: 'marketplace', labelKey: 'consulting.intake.referralSource.marketplace' },
    { value: 'google', labelKey: 'consulting.intake.referralSource.google' },
    { value: 'referral', labelKey: 'consulting.intake.referralSource.referral' },
    { value: 'social', labelKey: 'consulting.intake.referralSource.social' },
    { value: 'other', labelKey: 'consulting.intake.referralSource.other' },
  ];

  return (
    <>
      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-email" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.emailLabel')}</label>
        <input
          id="co-intake-email" type="email"
          name="email"
          value={form.email}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          required
        />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <label htmlFor="co-intake-first_name" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.firstNameLabel')}</label>
          <input
            id="co-intake-first_name" type="text"
            name="first_name"
            value={form.first_name}
            onChange={handleInputChange}
            style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
            required
          />
        </div>
        <div>
          <label htmlFor="co-intake-last_name" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.lastNameLabel')}</label>
          <input
            id="co-intake-last_name" type="text"
            name="last_name"
            value={form.last_name}
            onChange={handleInputChange}
            style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
            required
          />
        </div>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-phone" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.phoneLabel')}</label>
        <input
          id="co-intake-phone" type="tel"
          name="phone"
          value={form.phone}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          placeholder={t('consulting.intake.phoneNumberPlaceholder')}
          required
        />
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-referral_source" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.howDidYouHear')}</label>
        <select
          id="co-intake-referral_source" name="referral_source"
          value={form.referral_source}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
        >
          <option value="">{t('consulting.intake.formFields.selectOption')}</option>
          {referralOptions.map(opt => (
            <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
          ))}
        </select>
      </div>
    </>
  );
}

// STEP 2: SKILL & OFFER
function Step2SkillOffer({ form, handleInputChange, t }) {
  const revenueOptions = [
    { value: 'no', labelKey: 'consulting.intake.revenueOptions.no' },
    { value: 'informal', labelKey: 'consulting.intake.revenueOptions.informal' },
    { value: 'formal', labelKey: 'consulting.intake.revenueOptions.formal' },
  ];

  const businessNameOptions = [
    { value: 'yes', labelKey: 'consulting.intake.businessNameOptions.yes' },
    { value: 'no', labelKey: 'consulting.intake.businessNameOptions.no' },
  ];

  const isOtherSkill = form.skill_description !== '' && !SKILL_OPTIONS.includes(form.skill_description);
  const [showCustom, setShowCustom] = useState(isOtherSkill);

  const handleSkillSelect = (e) => {
    const val = e.target.value;
    if (val === '__other__') {
      setShowCustom(true);
      // Clear so validation requires them to type something
      handleInputChange({ target: { name: 'skill_description', value: '' } });
    } else {
      setShowCustom(false);
      handleInputChange({ target: { name: 'skill_description', value: val } });
    }
  };

  const dropdownValue = showCustom ? '__other__' : (SKILL_OPTIONS.includes(form.skill_description) ? form.skill_description : '');

  return (
    <>
      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-skill" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.skillQuestion')}</label>
        <select id="co-intake-skill"
          value={dropdownValue}
          onChange={handleSkillSelect}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          required={!showCustom}
        >
          <option value="">{t('consulting.intake.formFields.skillSelectPlaceholder')}</option>
          {SKILL_OPTIONS.map(skill => (
            <option key={skill} value={skill}>{skill}</option>
          ))}
          <option value="__other__">{t('consulting.intake.formFields.skillOtherOption')}</option>
        </select>
        {showCustom && (
          <input
            type="text"
            aria-label={t('consulting.intake.formFields.skillCustomPlaceholder')} name="skill_description"
            value={form.skill_description}
            onChange={handleInputChange}
            style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem', marginTop: '0.75rem' }}
            placeholder={t('consulting.intake.formFields.skillCustomPlaceholder')}
            required
            autoFocus
          />
        )}
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-target_market" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.targetMarketQuestion')}</label>
        <input
          id="co-intake-target_market" type="text"
          name="target_market"
          value={form.target_market}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          placeholder={t('consulting.intake.formFields.targetMarketPlaceholder')}
          required
        />
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem' }}>{t('consulting.intake.formFields.revenueQuestion')}</label>
        <div style={{ display: 'flex', gap: '1rem' }}>
          {revenueOptions.map(opt => (
            <label key={opt.value} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="has_revenue"
                value={opt.value}
                checked={form.has_revenue === opt.value}
                onChange={handleInputChange} data-track="ui.b0ba1057d1.4"
              />
              <span style={{ fontSize: '0.95rem' }}>{t(opt.labelKey)}</span>
            </label>
          ))}
        </div>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem' }}>{t('consulting.intake.formFields.businessNameQuestion')}</label>
        <div style={{ display: 'flex', gap: '1rem' }}>
          {businessNameOptions.map(opt => (
            <label key={opt.value} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="business_name_decided"
                value={opt.value}
                checked={form.business_name_decided === opt.value}
                onChange={handleInputChange} data-track="ui.b0ba1057d1.5"
              />
              <span style={{ fontSize: '0.95rem' }}>{t(opt.labelKey)}</span>
            </label>
          ))}
        </div>
      </div>

      {form.business_name_decided === 'yes' && (
        <div style={{ marginBottom: '1.5rem' }}>
          <label htmlFor="co-intake-business_name" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.businessNameInputLabel')}</label>
          <input
            id="co-intake-business_name" type="text"
            name="business_name"
            value={form.business_name}
            onChange={handleInputChange}
            style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
            placeholder={t('consulting.intake.formFields.businessNamePlaceholder')}
            required
          />
        </div>
      )}

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-operating_country" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.countryQuestion')}</label>
        <select
          id="co-intake-operating_country" name="operating_country"
          value={form.operating_country}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
          required
        >
          <option value="">{t('consulting.intake.formFields.selectCountry')}</option>
          {COUNTRY_CODES_SORTED.map(code => (
            <option key={code} value={code}>{ALL_COUNTRIES[code]}</option>
          ))}
        </select>
      </div>

      {form.operating_country && (
        <div style={{ marginBottom: '1.5rem' }}>
          <label htmlFor="co-intake-operating_state" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>
            {COUNTRIES_WITH_REGIONS[form.operating_country]?.regionLabel || 'City'} *
          </label>

          {COUNTRIES_WITH_REGIONS[form.operating_country] ? (
            // Countries WITH predefined regions/states
            <select
              id="co-intake-operating_state" name="operating_state"
              value={form.operating_state}
              onChange={handleInputChange}
              style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
              required
            >
              <option value="">{t('consulting.intake.formFields.selectRegion')}</option>
              {COUNTRIES_WITH_REGIONS[form.operating_country].regions.map(region => (
                <option key={region} value={region}>{region}</option>
              ))}
            </select>
          ) : (
            // Countries WITHOUT predefined regions (show text input for city)
            <input
              type="text"
              id="co-intake-operating_state" name="operating_state"
              value={form.operating_state}
              onChange={handleInputChange}
              placeholder={t('consulting.intake.formFields.cityPlaceholder')}
              style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
              required
            />
          )}
        </div>
      )}
    </>
  );
}

// STEP 3: SETUP NEEDS
function Step3SetupNeeds({ form, handleInputChange, handleCheckbox, handleSelectAll, allSetupItems, businessPhases, setupItemsGrouped, t }) {
  const urgencyOptions = [
    { value: 'exploring', labelKey: 'consulting.intake.urgencyOptions.exploring' },
    { value: 'two_weeks', labelKey: 'consulting.intake.urgencyOptions.twoWeeks' },
    { value: 'asap', labelKey: 'consulting.intake.urgencyOptions.asap' },
  ];

  return (
    <>
      {/* Select All Toggle */}
      <div style={{ marginBottom: '2rem', padding: '1rem', background: 'var(--color-bg)', borderRadius: '8px', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
        <input
          type="checkbox"
          id="co-intake-select-all" checked={form.select_all_chosen}
          onChange={handleSelectAll}
          style={{ cursor: 'pointer', width: '18px', height: '18px' }} data-track="ui.b0ba1057d1.6"
        />
        <label htmlFor="co-intake-select-all" style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.95rem' }}>
          {t('consulting.intake.selectAll')} ({form.setup_items_selected.length} / {allSetupItems.length} items)
        </label>
      </div>

      {/* Grouped Checkboxes */}
      {Object.entries(setupItemsGrouped).map(([group, items]) => (
        <div key={group} style={{ marginBottom: '2rem' }}>
          <h4 style={{ margin: '0 0 1rem', fontSize: '0.95rem', fontWeight: 600, color: 'var(--color-text)' }}>{group}</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.75rem' }}>
            {items.map(item => (
              <label key={item.id} style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer', padding: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={form.setup_items_selected.includes(item.id)}
                  onChange={() => handleCheckbox(item.id)}
                  style={{ marginTop: '3px', cursor: 'pointer', width: '18px', height: '18px', minWidth: '18px' }} data-track="ui.b0ba1057d1.7"
                />
                <span style={{ fontSize: '0.95rem', lineHeight: 1.5 }}>{item.label}</span>
              </label>
            ))}
          </div>
        </div>
      ))}

      <div style={{ marginBottom: '1.5rem', marginTop: '2rem', borderTop: '1px solid var(--color-border)', paddingTop: '2rem' }}>
        <label htmlFor="co-intake-current_phase" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.businessPhaseQuestion')}</label>
        <select
          id="co-intake-current_phase" name="current_phase"
          value={form.current_phase}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem' }}
        >
          <option value="">{t('consulting.intake.formFields.selectPhase')}</option>
          {businessPhases.map(phase => (
            <option key={phase.id} value={phase.id}>
              {t('consulting.intake.businessPhases.phaseLabel', { id: phase.id, name: phase.name })}
            </option>
          ))}
        </select>
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label htmlFor="co-intake-additional_notes" style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem' }}>{t('consulting.intake.formFields.additionalNotes')}</label>
        <textarea
          id="co-intake-additional_notes" name="additional_notes"
          value={form.additional_notes}
          onChange={handleInputChange}
          style={{ width: '100%', padding: '0.75rem', border: '1px solid var(--color-border)', borderRadius: '8px', background: 'var(--color-bg)', color: 'var(--color-text)', fontSize: '0.95rem', resize: 'vertical', minHeight: '100px' }}
          placeholder={t('consulting.intake.formFields.additionalNotesPlaceholder')}
        />
      </div>

      <div style={{ marginBottom: '1.5rem' }}>
        <label style={{ display: 'block', fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.75rem' }}>{t('consulting.intake.formFields.urgencyLabel')}</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {urgencyOptions.map(opt => (
            <label key={opt.value} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
              <input
                type="radio"
                name="urgency"
                value={opt.value}
                checked={form.urgency === opt.value}
                onChange={handleInputChange} data-track="ui.b0ba1057d1.8"
              />
              <span style={{ fontSize: '0.95rem' }}>{t(opt.labelKey)}</span>
            </label>
          ))}
        </div>
      </div>
    </>
  );
}

// STEP 4: PACKAGE SELECTION
function Step4PackageSelection({ form, setForm, packages, locale, t }) {
  return (
    <>
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 250px), 1fr))',
        gap: '1.5rem',
        marginBottom: '2rem',
      }}>
        {Object.entries(packages).map(([key, pkg]) => (
          <label
            className="co-intake-package"
            key={key}
            style={{
              padding: '1.5rem',
              border: form.package_selected === key ? '2px solid var(--color-primary)' : '1px solid var(--color-border)',
              borderRadius: '12px',
              background: 'var(--color-bg)',
              cursor: 'pointer',
              transition: 'all 0.2s',
              position: 'relative',
              backgroundColor: form.package_selected === key ? 'rgba(249, 115, 22, 0.05)' : 'var(--color-bg)',
            }}
          >
            <input type="radio" name="package_selected" checked={form.package_selected === key} onChange={() => setForm(prev => ({ ...prev, package_selected: key }))} value={key} data-track="ui.b0ba1057d1.14" />
            {pkg.popular && (
              <div style={{ position: 'absolute', top: '-12px', left: '50%', transform: 'translateX(-50%)', background: 'var(--color-primary)', color: 'white', padding: '0.25rem 0.75rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: 600 }}>
                {t('consulting.intake.packageDetails.mostPopular')}
              </div>
            )}

            <h3 style={{ margin: '0 0 0.5rem', fontSize: '1.25rem', fontWeight: 700 }}>{pkg.name}</h3>
            <p style={{ margin: '0 0 1.5rem', fontSize: '1.5rem', fontWeight: 700, color: 'var(--color-primary)' }}>{moneyMinor(pkg.price * 100, 'USD', locale)}</p>
            <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: 'var(--color-text-muted)' }}>{t('consulting.intake.packageDetails.timeline')}: {pkg.timeline}</p>
            <p style={{ margin: '0 0 1rem', fontSize: '0.9rem', fontWeight: 500 }}>{t('consulting.intake.packageDetails.bestFor')}: {pkg.forWho}</p>

            <div style={{ fontSize: '0.9rem', lineHeight: 1.6, color: 'var(--color-text)' }}>
              {pkg.features.map((feature, idx) => (
                <div key={idx} style={{ marginBottom: '0.5rem' }}>
                  {feature.startsWith('Everything') ? (
                    <strong>{feature}</strong>
                  ) : (
                    <>✓ {feature}</>
                  )}
                </div>
              ))}
            </div>
          </label>
        ))}
      </div>

      <div style={{ background: 'rgba(249, 115, 22, 0.05)', padding: '1rem', borderRadius: '8px', fontSize: '0.9rem', color: 'var(--color-text-muted)' }}>
        {t('consulting.intake.packageHelper')}
      </div>
    </>
  );
}

// STEP 5: CONFIRMATION
function Step5Confirmation({ form, packages, businessPhases, setupItemsGrouped, locale, t }) {
  const pkgName = form.package_selected && packages[form.package_selected]?.name;
  const pkgPrice = form.package_selected && packages[form.package_selected]?.price;
  const selectedCount = form.setup_items_selected.length;
  const selectedLabels = Object.values(setupItemsGrouped)
    .flatMap(group => group)
    .filter(item => form.setup_items_selected.includes(item.id))
    .slice(0, 5);

  const urgencyLabel = {
    exploring: t('consulting.intake.urgencyOptions.exploring'),
    two_weeks: t('consulting.intake.urgencyOptions.twoWeeks'),
    asap: t('consulting.intake.urgencyOptions.asap'),
  }[form.urgency];

  return (
    <>
      <div style={{ background: 'var(--color-bg)', borderRadius: '8px', padding: '1.5rem', marginBottom: '1.5rem' }}>
        <h3 style={{ margin: '0 0 1rem', fontSize: '1.1rem', fontWeight: 600 }}>{t('consulting.intake.confirmation.yourInformation')}</h3>

        <div style={{ fontSize: '0.9rem', lineHeight: 1.8 }}>
          <p><strong>{t('consulting.intake.confirmation.name')}:</strong> {form.first_name} {form.last_name}</p>
          <p><strong>{t('consulting.intake.confirmation.email')}:</strong> {form.email}</p>
          <p><strong>{t('consulting.intake.confirmation.phone')}:</strong> {form.phone}</p>
          {form.referral_source && <p><strong>{t('consulting.intake.confirmation.howYouHeard')}:</strong> {t(`consulting.intake.referralSource.${form.referral_source}`)}</p>}

          <p style={{ marginTop: '1rem' }}><strong>{t('consulting.intake.confirmation.skill')}:</strong> {form.skill_description}</p>
          <p><strong>{t('consulting.intake.confirmation.targetMarket')}:</strong> {form.target_market}</p>
          <p><strong>{t('consulting.intake.confirmation.businessName')}:</strong> {form.business_name || t('consulting.intake.confirmation.notYetDecided')}</p>
          <p><strong>{t('consulting.intake.confirmation.country')}:</strong> {ALL_COUNTRIES[form.operating_country] || form.operating_country}</p>
          <p><strong>{COUNTRIES_WITH_REGIONS[form.operating_country]?.regionLabel || 'City'}:</strong> {form.operating_state}</p>

          <p style={{ marginTop: '1rem' }}><strong>{t('consulting.intake.confirmation.selectedPackage')}:</strong> {pkgName} ({moneyMinor(pkgPrice * 100, 'USD', locale)})</p>
          <p><strong>{t('consulting.intake.confirmation.urgency')}:</strong> {urgencyLabel}</p>
          <p><strong>{t('consulting.intake.confirmation.setupItems')}:</strong> {form.select_all_chosen ? t('consulting.intake.confirmation.allItems') : `${selectedCount > 5 ? `${selectedCount} ${t('consulting.intake.confirmation.items')} (${t('consulting.intake.confirmation.showingFirstFive')}):` : selectedCount + ' ' + t('consulting.intake.confirmation.items') + ':'}`}</p>
          {!form.select_all_chosen && selectedLabels.map((item, idx) => (
            <p key={item.id} style={{ margin: '0.25rem 0', marginLeft: '1rem' }}>✓ {item.label}</p>
          ))}
        </div>
      </div>

      <div style={{ background: 'rgba(249, 115, 22, 0.05)', padding: '1.5rem', borderRadius: '8px', marginBottom: '1.5rem', borderLeft: '4px solid var(--color-primary)' }}>
        <p style={{ margin: '0 0 1rem', fontSize: '0.9rem', fontWeight: 600 }}>{t('consulting.intake.confirmation.whatHappensNext')}</p>
        <ol style={{ margin: 0, paddingLeft: '1.5rem', fontSize: '0.9rem', lineHeight: 1.6 }}>
          <li>{t('consulting.intake.confirmation.step1')}</li>
          <li>{t('consulting.intake.confirmation.step2')}</li>
          <li>{t('consulting.intake.confirmation.step3')}</li>
          <li>{t('consulting.intake.confirmation.step4')}</li>
        </ol>
      </div>

      <div style={{ background: 'rgba(239, 68, 68, 0.05)', padding: '1rem', borderRadius: '8px', fontSize: '0.85rem', color: 'var(--color-text-muted)', lineHeight: 1.6 }}>
        <strong>{t('consulting.intake.confirmation.importantLabel')}:</strong> {t('consulting.intake.confirmation.disclaimer')}
      </div>
    </>
  );
}
