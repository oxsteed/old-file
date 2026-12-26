import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import PageLoadingState from '../components/PageLoadingState';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { actualTotal, formatMinorExact, formatMajorExact, formatDateExact } from '../lib/creditCustomerRead';
import { appLocale,lifeCurrencyForUser } from '../lib/lifeMoney';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import useSubscription from '../hooks/useSubscription';
import useLifeDashboard from '../hooks/useLifeDashboard';
import BadgeDisplay from '../components/BadgeDisplay';
import RecommendationFeed from '../components/RecommendationFeed';
import api from '../api/axios';
import { getLifeSnapshot, invalidateLifeSnapshots } from '../api/lifeSnapshot';
import { useNavigate, useLocation, useSearchParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import PageShell from '../components/PageShell';
import TrialBanner from '../components/TrialBanner';
import HelperWorkPanel from '../components/HelperWorkPanel';
import HelperReputationPanel from '../components/HelperReputationPanel';
import HelperRepeatCustomers from '../components/HelperRepeatCustomers';
import HelperBusinessTransition from '../components/HelperBusinessTransition';
import HelperOffersCard from '../components/HelperOffersCard';
import EditProfileTab from '../components/EditProfileTab';
import AIKnowledgeTab from '../components/AIKnowledgeTab';
import HelperAvailabilityEditor from '../components/HelperAvailabilityEditor';
import HelperJobEarnings from '../components/HelperJobEarnings';
import { useSocket } from '../hooks/useSocket';
import useNearbyJobs from '../hooks/useNearbyJobs';
import HelperDiscoverySettings from '../components/HelperDiscoverySettings';
import { useCapabilities } from '../hooks/useCapabilities';
import { ProgressBar, Card, CardHeader, Btn, Input, Select } from '../components/dashboardUI';
import ReviewsList from '../components/reviews/ReviewsList';
import { formatDate, formatMoney, formatNumber } from '../lib/format';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import SectionLoadError from '../components/SectionLoadError';
import HelperCapabilitiesCatalog from '../components/HelperCapabilitiesCatalog';
import QuoteHistoryPanel from '../components/messaging/QuoteHistoryPanel';
import { listAssignedMaintenanceRequests } from '../api/maintenanceRequests';
import { TOOL_CAPACITY_UNITS } from '../types/toolDirectory';
import { QuickModeToggle } from '../components/quick/QuickCompose';
import QuickReceiptSnap from '../components/quick/QuickReceiptSnap';
import { deriveQuickFields } from '../shared/quickFields';
import '../components/messaging/SharedMessengerShell.css';
import '../styles/HelperDashboard.css';
import { Ico, IcoBriefcase, IcoSearch, IcoDollar, IcoStar, IcoBell, IcoShield, IcoCheck, IcoZap, IcoTarget, IcoChat, IcoSettings, IcoTrash, IcoUsers, IcoX, IcoHome, IcoClock, IcoCar, IcoHeart, IcoCalendar, IcoWrench, IcoFileText, Tag, Modal } from '../components/helperDashboard/ui';

const SHOW_LEGACY_HELPER_RECOMMENDATIONS = LAUNCH_VISIBILITY.personalLifeDashboard;
const SHOW_LEGACY_HELPER_GROWTH_CENTER = LAUNCH_VISIBILITY.helperGrowthCenter;
const SHOW_LEGACY_HELPER_LIFE_TABS = LAUNCH_VISIBILITY.personalLifeDashboard;
const SHOW_LEGACY_HELPER_PRODUCTS_TAB = LAUNCH_VISIBILITY.productMarketplace;
const SHOW_HELPER_AI_KNOWLEDGE = LAUNCH_VISIBILITY.aiKnowledge;
const SHOW_HELPER_EARNINGS = LAUNCH_VISIBILITY.helperEarnings;
const SHOW_HELPER_INVOICES = LAUNCH_VISIBILITY.helperInvoices;
const SHOW_HELPER_SUBSCRIPTIONS = LAUNCH_VISIBILITY.subscriptions;
const SHOW_HELPER_COMMUNITY_PULSE = LAUNCH_VISIBILITY.personalLifeDashboard;
const SHOW_HELPER_BACKGROUND_CHECKS = LAUNCH_VISIBILITY.backgroundChecks;
const SHOW_HELPER_TOOL_RENTALS = LAUNCH_VISIBILITY.toolRentals;
// D-2368: the tab router allowlist derives from the same launch flags as
// the visible tab list below. Legacy tabs used to render as buttons while
// the router rejected them, so clicks and deep links bounced to pulse.
const FOCUSED_HELPER_DASHBOARD_TABS = new Set([
  'pulse',
  'work',
  'editprofile',
  'availability',
  'quotes',
  'skills',
  'bids',
  'reviews',
  ...(SHOW_HELPER_AI_KNOWLEDGE ? ['aiKnowledge'] : []),
  ...(SHOW_HELPER_EARNINGS ? ['earnings'] : []),
  ...(SHOW_HELPER_INVOICES ? ['invoices'] : []),
  ...(SHOW_LEGACY_HELPER_LIFE_TABS ? ['money', 'home', 'goals', 'personalcare', 'carcare'] : []),
  ...(SHOW_LEGACY_HELPER_PRODUCTS_TAB ? ['products'] : []),
]);

const focusedTab = (requested) => {
  const next = requested === 'jobs' ? 'quotes' : requested;
  return FOCUSED_HELPER_DASHBOARD_TABS.has(next) ? next : 'pulse';
};

const notificationActivityKey = (notification) => {
  const type = String(notification?.type || '').toLowerCase();
  const url = String(notification?.action_url || notification?.data?.action_url || '').toLowerCase();
  if (type.startsWith('dispute_') || url.startsWith('/disputes')) return 'disputes';
  if (type === 'booking' || type.startsWith('booking_') || type.startsWith('recurring_booking_')
    || type === 'appointment' || type.startsWith('appointment_') || url.startsWith('/calendar')) return 'calendar';
  if (type === 'bid' || (type.startsWith('bid_') && type !== 'bid_received') || url.startsWith('/my-bids')) return 'bids';
  return null;
};

const unreadConversationCount = (value,key) => {
  const conversations=Array.isArray(value?.[key])?value[key]:Array.isArray(value)?value:null;
  if(!conversations||conversations.some(row=>actualTotal(row.unread_count)==null))return null;
  return conversations.reduce((total,row)=>total+Number(row.unread_count),0);
};

// Format a Date as YYYY-MM-DD in local time (avoids UTC-shift from toISOString())
const localDateStr = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const monthYearLabel = () => formatDate(new Date(), { month: 'long', year: 'numeric', day: undefined });
const signedMoney = (value, type) => `${type === 'income' ? '+' : '-'}${formatMoney(Math.abs(Number(value || 0)))}`;

// ═══════════════════════════════════════════════════════════════════════════
export default function HelperDashboard() {
  const { t,i18n } = useTranslation();
  const epoch=currentAuthEpoch(),alive=useRef(false),primarySeq=useRef(0),messageSeq=useRef(0);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;primarySeq.current++;messageSeq.current++;};},[]);
  const current=()=>alive.current&&isCurrentAuthEpoch(epoch);
  const { user, initialized, isOnboardingComplete, refreshUser } = useAuth();
  const locale=appLocale(i18n.language),lifeAmount=value=>formatMajorExact(value,lifeCurrencyForUser(user),locale);
  const { capabilities } = useCapabilities();
  const backgroundChecksAvailable = SHOW_HELPER_BACKGROUND_CHECKS && capabilities.backgroundChecks?.available === true;
  // Item 13: AI knowledge tab exists only while AI is verified available.
  const aiAvailable = capabilities.aiSupport?.available === true;
  const { subscription, refresh: refreshSubscription } = useSubscription();
  const life = useLifeDashboard();
  const {
    fetchSummary,
    fetchFinancialPulse,
    fetchCommunity,
    fetchExpenses,
    fetchBudgets,
    fetchGoals,
    fetchChecklist,
    fetchSavedHelpers,
    fetchHomeTasks,
  } = life;
  const navigate = useNavigate();
  const location = useLocation();
  const initialDashboardLoadForUserRef = useRef(null);
  const [verification, setVerification] = useState({backgroundCheck:null,identity:null,identityVerified:false,identityLoaded:false,backgroundCheckLoaded:false});
  const [notifications, setNotifications] = useState([]);
  // Maintenance requests assigned to this helper (their discoverable work queue).
  const [assignedMaintenance, setAssignedMaintenance] = useState([]);
  const [assignedMaintenanceLoaded, setAssignedMaintenanceLoaded] = useState(false);
  const [maintenanceError,setMaintenanceError]=useState(false),[maintenanceAttempt,setMaintenanceAttempt]=useState(0);
  // G6-8 (slice E): the assigned queue pages, 100 at a time.
  const [assignedMaintenancePage, setAssignedMaintenancePage] = useState(0);
  const [assignedMaintenanceTotal, setAssignedMaintenanceTotal] = useState(0);
  const [myBids, setMyBids] = useState([]);
  const [bidsReady,setBidsReady]=useState(false),[bidsPartial,setBidsPartial]=useState(false),[notificationsReady,setNotificationsReady]=useState(false);
  const { jobs: nearbyJobs, status: nearbyStatus, locationSource: nearbyLocationSource, retry: retryNearbyJobs } = useNearbyJobs({
    enabled: initialized && !!user && isOnboardingComplete,
    city: user?.city,
    state: user?.state,
    accountId: user?.id,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  // Shared async honest state (D-2480, extended D-2971): secondary
  // section fetches record failure by name, render SectionLoadError
  // with retry, and keep stale rows instead of reading as empty.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = useCallback((section) => {
    setSectionErrors((prev) => (prev[section] ? prev : { ...prev, [section]: true }));
  }, []);
  const clearSectionError = useCallback((section) => {
    setSectionErrors((prev) => {
      if (!prev[section]) return prev;
      const next = { ...prev };
      delete next[section];
      return next;
    });
  }, []);
  const [welcomeMsg] = useState(location.state?.message||null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState(() => {
    const requestedTab = searchParams.get('tab') || 'pulse';
    return focusedTab(requestedTab);
  });
  useEffect(()=>{
    if(searchParams.get('subscribed')==='true'){
      toast.success(t('helperDashboard.proActivated'));
      refreshUser?.();
      refreshSubscription?.();
      setSearchParams({},{replace:true});
    }
    if(searchParams.get('onboarding')==='complete'){
      toast.success(`✅ ${t('helperDashboard.paymentDetailsSaved')}`);
      refreshUser?.();
      setSearchParams({},{replace:true});
    }
  },[]);

  useEffect(() => {
    const requestedTab = searchParams.get('tab') || 'pulse';
    const urlTab = focusedTab(requestedTab);
    if (urlTab === tab) return;
    const n = new URLSearchParams(searchParams);
    if (tab === 'pulse') n.delete('tab');
    else n.set('tab', tab);
    setSearchParams(n, { replace: true });
  }, [tab, searchParams, setSearchParams]);

  // Assigned maintenance queue: requests assigned to this helper. Loaded once;
  // the assignment notification is the real-time signal, this is the durable
  // surface (review P2-9-F06).
  useEffect(() => {
    if (!initialized || !user) return;
    let cancelled = false;
    setMaintenanceError(false);setAssignedMaintenanceLoaded(false);
    listAssignedMaintenanceRequests({ offset: assignedMaintenancePage * 100, limit: 100 })
      .then((data) => { if (!cancelled && isCurrentAuthEpoch(epoch)) {
        if(!Array.isArray(data?.requests)||actualTotal(data?.total)==null)throw new Error('Invalid maintenance queue');
        setAssignedMaintenance(data.requests);setAssignedMaintenanceTotal(actualTotal(data.total));setAssignedMaintenanceLoaded(true);
      } })
      .catch(() => { if (!cancelled && isCurrentAuthEpoch(epoch)) setMaintenanceError(true); });
    return () => { cancelled = true; };
  }, [initialized, user?.id, assignedMaintenancePage,maintenanceAttempt,epoch]);

  // Detect "selected Pro during registration but hasn't paid yet"
  const selectedProNoPay = !subscription?.status && user?.effective_tier==='pro' && !!user?.tier_selected;
  // ── Products state ────────────────────────────────────────────────────────
  const [myProducts, setMyProducts] = useState([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const emptyProduct = { name:'', description:'', price_cents:'', category:'food', image_url:'', is_available:true };
  const [productForm, setProductForm] = useState(emptyProduct);

  const PRODUCT_CATEGORIES = ['food', 'supply', 'gear', 'other'];

  const fetchMyProducts = useCallback(async () => {
    setProductsLoading(true);
    try {
      const res = await api.get('/helper-products/me');
      setMyProducts(res.data?.products || []);
      clearSectionError('products');
    } catch { markSectionError('products'); }
    finally { setProductsLoading(false); }
  }, []);

  const openAddProduct = () => {
    setEditingProduct(null);
    setProductForm(emptyProduct);
    setShowProductModal(true);
  };
  const openEditProduct = (p) => {
    setEditingProduct(p);
    setProductForm({ name:p.name, description:p.description||'', price_cents: p.price_cents ? String(Math.round(p.price_cents/100)) : '', category:p.category||'food', image_url:p.image_url||'', is_available:p.is_available });
    setShowProductModal(true);
  };
  const handleSaveProduct = async (e) => {
    e.preventDefault();
    const dollars = parseFloat(productForm.price_cents);
    if (!productForm.name.trim()) return toast.error(t('helperDashboard.products.nameRequired'));
    if (isNaN(dollars) || dollars <= 0) return toast.error(t('helperDashboard.products.invalidPrice'));
    const payload = { ...productForm, price_cents: Math.round(dollars * 100) };
    try {
      if (editingProduct) {
        await api.patch(`/helper-products/${editingProduct.id}`, payload);
        toast.success(t('helperDashboard.products.updated'));
      } else {
        await api.post('/helper-products', payload);
        toast.success(t('helperDashboard.products.listed'));
      }
      setShowProductModal(false);
      setEditingProduct(null);
      setProductForm(emptyProduct);
      fetchMyProducts();
    } catch (err) { toast.error(err.response?.data?.error || t('helperDashboard.products.saveFailed')); }
  };
  const handleDeleteProduct = async (id) => {
    if (!confirm(t('helperDashboard.products.removeConfirm'))) return;
    try {
      await api.delete(`/helper-products/${id}`);
      toast.success(t('helperDashboard.products.removed'));
      fetchMyProducts();
    } catch { toast.error(t('helperDashboard.products.removeFailed')); }
  };
  const handleToggleProductAvailability = async (product) => {
    try {
      await api.patch(`/helper-products/${product.id}`, { is_available: !product.is_available });
      fetchMyProducts();
    } catch { toast.error(t('helperDashboard.failedUpdate')); }
  };

  // ── Invoices state ────────────────────────────────────────────────────────
  const [myInvoices, setMyInvoices] = useState([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState(null);
  const [sendingInvoiceId, setSendingInvoiceId] = useState(null);
  const emptyInvoice = { invoice_number:'', client_email:'', client_name:'', line_items:[], subtotal_cents:0, tax_rate:0, tax_cents:0, total_cents:0, memo:'', due_date:'', status:'draft' };
  const [invoiceForm, setInvoiceForm] = useState(emptyInvoice);
  const [lineItemInput, setLineItemInput] = useState({ description:'', quantity:1, unit_price:'' });

  const fetchMyInvoices = useCallback(async () => {
    setInvoicesLoading(true);
    try {
      const res = await api.get('/helpers/invoices');
      setMyInvoices(res.data?.invoices || []);
      clearSectionError('invoices');
    } catch { markSectionError('invoices'); }
    finally { setInvoicesLoading(false); }
  }, []);

  const openAddInvoice = () => {
    setEditingInvoice(null);
    setInvoiceForm(emptyInvoice);
    setLineItemInput({ description:'', quantity:1, unit_price:'' });
    setShowInvoiceModal(true);
  };

  const openEditInvoice = (inv) => {
    setEditingInvoice(inv);
    setInvoiceForm({
      invoice_number: inv.invoice_number,
      client_email: inv.client_email || '',
      client_name: inv.client_name || '',
      line_items: inv.line_items || [],
      subtotal_cents: inv.subtotal_cents || 0,
      tax_rate: inv.tax_rate || 0,
      tax_cents: inv.tax_cents || 0,
      total_cents: inv.total_cents || 0,
      memo: inv.memo || '',
      due_date: inv.due_date ? inv.due_date.split('T')[0] : '',
      status: inv.status || 'draft'
    });
    setLineItemInput({ description:'', quantity:1, unit_price:'' });
    setShowInvoiceModal(true);
  };

  const addLineItem = () => {
    const qty = parseFloat(lineItemInput.quantity) || 1;
    const price = parseFloat(lineItemInput.unit_price) || 0;
    if (!lineItemInput.description.trim()) return toast.error(t('helperDashboard.invoices.descriptionRequired'));
    if (qty <= 0 || price < 0) return toast.error(t('helperDashboard.invoices.invalidQtyPrice'));
    const newItem = {
      description: lineItemInput.description,
      quantity: qty,
      unit_price: price,
      total: qty * price
    };
    setInvoiceForm(prev => {
      const items = [...prev.line_items, newItem];
      const subtotal = items.reduce((s, i) => s + i.total, 0);
      const taxRate = prev.tax_rate || 0;
      const tax = subtotal * (taxRate / 100);
      return {
        ...prev,
        line_items: items,
        subtotal_cents: Math.round(subtotal * 100),
        tax_rate: taxRate,
        tax_cents: Math.round(tax * 100),
        total_cents: Math.round((subtotal + tax) * 100)
      };
    });
    setLineItemInput({ description:'', quantity:1, unit_price:'' });
  };

  const removeLineItem = (idx) => {
    setInvoiceForm(prev => {
      const items = prev.line_items.filter((_, i) => i !== idx);
      const subtotal = items.reduce((s, i) => s + i.total, 0);
      const taxRate = prev.tax_rate || 0;
      const tax = subtotal * (taxRate / 100);
      return {
        ...prev,
        line_items: items,
        subtotal_cents: Math.round(subtotal * 100),
        tax_cents: Math.round(tax * 100),
        total_cents: Math.round((subtotal + tax) * 100)
      };
    });
  };

  const updateTaxRate = (newRate) => {
    const subtotal = (invoiceForm.subtotal_cents || 0) / 100;
    const tax = subtotal * (newRate / 100);
    setInvoiceForm(prev => ({
      ...prev,
      tax_rate: newRate,
      tax_cents: Math.round(tax * 100),
      total_cents: prev.subtotal_cents + Math.round(tax * 100)
    }));
  };

  const handleSaveInvoice = async (e) => {
    e.preventDefault();
    if (!invoiceForm.client_name.trim()) return toast.error(t('helperDashboard.invoices.clientNameRequired'));
    if (!invoiceForm.client_email.trim()) return toast.error(t('helperDashboard.invoices.clientEmailRequired'));
    if (invoiceForm.line_items.length === 0) return toast.error(t('helperDashboard.invoices.lineItemRequired'));

    const payload = {
      client_email: invoiceForm.client_email,
      client_name: invoiceForm.client_name,
      line_items: invoiceForm.line_items,
      tax_rate: invoiceForm.tax_rate || 0,
      memo: invoiceForm.memo || '',
      due_date: invoiceForm.due_date || null,
      status: invoiceForm.status || 'draft'
    };

    try {
      if (editingInvoice) {
        await api.put(`/helpers/invoices/${editingInvoice.id}`, payload);
        toast.success(t('helperDashboard.invoices.updated'));
      } else {
        await api.post('/helpers/invoices', payload);
        toast.success(t('helperDashboard.invoices.created'));
      }
      setShowInvoiceModal(false);
      setEditingInvoice(null);
      setInvoiceForm(emptyInvoice);
      fetchMyInvoices();
    } catch (err) {
      toast.error(err.response?.data?.error || t('helperDashboard.invoices.saveFailed'));
    }
  };

  const handleDeleteInvoice = async (id) => {
    if (!confirm(t('helperDashboard.invoices.deleteConfirm'))) return;
    try {
      await api.delete(`/helpers/invoices/${id}`);
      toast.success(t('helperDashboard.invoices.deleted'));
      fetchMyInvoices();
    } catch { toast.error(t('helperDashboard.invoices.deleteFailed')); }
  };

  const handleSendInvoice = async (id) => {
    setSendingInvoiceId(id);
    try {
      const res = await api.post(`/helpers/invoices/${id}/send`);
      if (res.data?.notification_sent) {
        toast.success(t('helperDashboard.invoices.sentToClient'));
      } else {
        const token = res.data?.publicToken; // shown once at send (D-2823)
        const url = `${window.location.origin}/invoice/p/${token}`;
        toast.success(t('helperDashboard.invoices.sentWithLink', { url }));
      }
      fetchMyInvoices();
    } catch (err) {
      toast.error(err.response?.data?.error || t('helperDashboard.invoices.saveFailed'));
    }
    setSendingInvoiceId(null);
  };

  // ── Skills & Tools state ──────────────────────────────────────────────────
  const [mySkills, setMySkills] = useState([]);
  const [myTools, setMyTools] = useState([]);
  const [toolsHasMore, setToolsHasMore] = useState(false);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [toolsLoading, setToolsLoading] = useState(false);
  const [showSkillModal, setShowSkillModal] = useState(false);
  const [showToolModal, setShowToolModal] = useState(false);
  const [editingSkill, setEditingSkill] = useState(null);
  const [editingTool, setEditingTool] = useState(null);
  const [skillLookup, setSkillLookup] = useState([]);
  const [skillSearch, setSkillSearch] = useState('');
  const [catLookup, setCatLookup] = useState([]);
  const [toolCatLookup, setToolCatLookup] = useState([]);
  const emptySkill = { skill_name:'', category:'', hourly_rate:'', years_exp:'', description:'', is_available:true };
  const emptyTool  = { name:'', category:'', description:'', currency:'', daily_rate:'', hourly_rate:'', deposit_amount:'', replacement_value:'', owner_rules:'', owner_custom_terms:'', owner_attestation_accepted:false, condition:'good', brand:'', model:'', is_available:true, requires_deposit:false, delivery_available:false, pickup_only:true, location_city:'', location_state:'', location_lat:'', location_lng:'', capacity_value:'', capacity_unit:'', weight_kg:'', size_length_cm:'', size_width_cm:'', size_height_cm:'', pickup_window_start:'', pickup_window_end:'', return_window_start:'', return_window_end:'', cleaning_instructions:'', timezone:'' };
  const [skillForm, setSkillForm] = useState(emptySkill);
  const [toolForm, setToolForm]   = useState(emptyTool);
  // Quick create Q8: new listings open in Quick (photo, name, daily price,
  // city from the profile, category from the name, owner attestation).
  const [toolQuickMode, setToolQuickMode] = useState('quick');
  // 559: gallery editor state. toolGalleryUrls holds the listing's stored
  // photos (editing); toolGalleryNewFiles holds pending files for a new
  // listing (uploaded right after create). The first photo is the cover.
  const [toolGalleryUrls, setToolGalleryUrls] = useState([]);
  const [toolGalleryNewFiles, setToolGalleryNewFiles] = useState([]);
  const toolGalleryItems = [
    ...toolGalleryUrls.map((url) => ({ key: `stored-${url}`, url, kind: 'stored' })),
    ...toolGalleryNewFiles.map((entry, index) => ({ key: `new-${index}-${entry.file.name}`, url: entry.preview, kind: 'pending' })),
  ];

  const fetchMySkills = useCallback(async () => {
    setSkillsLoading(true);
    try {
      const res = await api.get('/user-skills/me');
      setMySkills(res.data?.skills || []);
      clearSectionError('skills');
    } catch { markSectionError('skills'); }
    finally { setSkillsLoading(false); }
  }, []);

  const fetchMyTools = useCallback(async () => {
    setToolsLoading(true);
    try {
      // G11-A12 (D-624): the owner list is paged (30/page); load more
      // through the catalog's button below.
      const res = await api.get('/tool-rentals/me', { params: { limit: 30 } });
      setMyTools(res.data?.tools || []);
      setToolsHasMore(res.data?.hasMore === true);
      clearSectionError('tools');
    } catch { markSectionError('tools'); }
    finally { setToolsLoading(false); }
  }, []);

  const loadMoreTools = useCallback(async () => {
    try {
      const res = await api.get('/tool-rentals/me', { params: { limit: 30, offset: myTools.length } });
      setMyTools((prev) => [...prev, ...(res.data?.tools || [])]);
      setToolsHasMore(res.data?.hasMore === true);
      clearSectionError('tools');
    } catch { markSectionError('tools'); }
  }, [myTools.length]);

  const searchSkillLookup = useCallback(async (q) => {
    if (q.length < 2) { setSkillLookup([]); return; }
    try {
      const r = await api.get('/user-skills/lookup', { params: { q, limit: 15 } });
      setSkillLookup(r.data?.skills || r.data || []);
    } catch { setSkillLookup([]); }
  }, []);

  const searchCatLookup = useCallback(async (q) => {
    if (!q || q.length < 1) { setCatLookup([]); return; }
    try {
      const r = await api.get('/user-skills/categories', { params: { q, limit: 10 } });
      setCatLookup(r.data?.categories || []);
    } catch { setCatLookup([]); }
  }, []);

  const searchToolCatLookup = useCallback(async (q) => {
    if (!q || q.length < 1) { setToolCatLookup([]); return; }
    try {
      const r = await api.get('/tool-rentals/categories', { params: { q, limit: 10 } });
      setToolCatLookup(r.data?.categories || []);
    } catch { setToolCatLookup([]); }
  }, []);

  const openAddSkill = () => {
    setEditingSkill(null);
    setSkillSearch('');
    setSkillLookup([]);
    setCatLookup([]);
    setSkillForm(emptySkill);
    setShowSkillModal(true);
  };
  const openEditSkill = (s) => {
    setEditingSkill(s);
    setSkillSearch(s.skill_name);
    setSkillLookup([]);
    setSkillForm({ skill_name:s.skill_name, category:s.category||'', hourly_rate:s.hourly_rate||'', years_exp:s.years_exp||'', description:s.description||'', is_available:s.is_available });
    setShowSkillModal(true);
  };
  const handleSaveSkill = async (e) => {
    e.preventDefault();
    try {
      if (editingSkill) {
        await api.put(`/user-skills/${editingSkill.id}`, skillForm);
        toast.success(t('helperDashboard.skills.updated'));
      } else {
        await api.post('/user-skills', skillForm);
        toast.success(t('helperDashboard.skills.added'));
      }
      setShowSkillModal(false);
      setEditingSkill(null);
      setSkillForm(emptySkill);
      fetchMySkills();
    } catch (err) { toast.error(err.response?.data?.error || t('helperDashboard.skills.saveFailed')); }
  };
  const handleDeleteSkill = async (id) => {
    if (!confirm(t('helperDashboard.skills.removeConfirm'))) return;
    try {
      await api.delete(`/user-skills/${id}`);
      toast.success(t('helperDashboard.skills.removed'));
      fetchMySkills();
    } catch { toast.error(t('helperDashboard.skills.removeFailed')); }
  };

  const openAddTool = () => {
    setEditingTool(null);
    setToolCatLookup([]);
    setToolForm({ ...emptyTool, location_city: user?.city || '', location_state: user?.state || '' });
    setToolQuickMode('quick');
    setToolGalleryUrls([]);
    setToolGalleryNewFiles([]);
    setShowToolModal(true);
  };
  const openEditTool = (tool) => {
    setEditingTool(tool);
    setToolForm({ name:tool.name, category:tool.category||'', description:tool.description||'', currency:tool.currency||'', daily_rate:tool.daily_rate||'', hourly_rate:tool.hourly_rate||'', deposit_amount:tool.deposit_amount||'', replacement_value:tool.replacement_value||'', owner_rules:tool.owner_rules||'', owner_custom_terms:tool.owner_custom_terms||'', owner_attestation_accepted:false, condition:tool.condition||'good', brand:tool.brand||'', model:tool.model||'', is_available:tool.is_available, requires_deposit:tool.requires_deposit, delivery_available:tool.delivery_available, pickup_only:tool.pickup_only, location_city:tool.location_city||'', location_state:tool.location_state||'', location_lat:tool.location_lat??'', location_lng:tool.location_lng??'', capacity_value:tool.capacity_value??'', capacity_unit:tool.capacity_unit||'', weight_kg:tool.weight_kg??'', size_length_cm:tool.size_length_cm??'', size_width_cm:tool.size_width_cm??'', size_height_cm:tool.size_height_cm??'', pickup_window_start:tool.pickup_window_start?String(tool.pickup_window_start).slice(0,5):'', pickup_window_end:tool.pickup_window_end?String(tool.pickup_window_end).slice(0,5):'', return_window_start:tool.return_window_start?String(tool.return_window_start).slice(0,5):'', return_window_end:tool.return_window_end?String(tool.return_window_end).slice(0,5):'', cleaning_instructions:tool.cleaning_instructions||'', timezone:tool.timezone||'' });
    // 559: the editor works on the stored gallery (first photo = cover).
    setToolGalleryUrls(Array.isArray(tool.image_gallery) && tool.image_gallery.length > 0
      ? [...tool.image_gallery]
      : (tool.image_url ? [tool.image_url] : []));
    setToolGalleryNewFiles([]);
    setShowToolModal(true);
  };
  const buildToolPayload = () => {
    const dailyRate = Number(toolForm.daily_rate);
    const hourlyRate = toolForm.hourly_rate === '' ? null : Number(toolForm.hourly_rate);
    const depositAmount = toolForm.deposit_amount === '' ? null : Number(toolForm.deposit_amount);
    const replacementValue = toolForm.replacement_value === '' ? null : Number(toolForm.replacement_value);
    // 563: capacity is a value+unit pair; weight and dimensions are plain
    // non-negative measures. Blank means unset (null on create).
    const capacityValue = toolForm.capacity_value === '' ? null : Number(toolForm.capacity_value);
    const weightKg = toolForm.weight_kg === '' ? null : Number(toolForm.weight_kg);
    const sizeLength = toolForm.size_length_cm === '' ? null : Number(toolForm.size_length_cm);
    const sizeWidth = toolForm.size_width_cm === '' ? null : Number(toolForm.size_width_cm);
    const sizeHeight = toolForm.size_height_cm === '' ? null : Number(toolForm.size_height_cm);

    if (!toolForm.name.trim()) throw new Error(t('dashboard.skillsTools.toolNameRequired'));
    if (!toolForm.category.trim()) throw new Error(t('dashboard.skillsTools.toolCategoryRequired'));
    if (!toolForm.location_city.trim()) throw new Error(t('dashboard.skillsTools.toolCityRequired'));
    if (!Number.isFinite(dailyRate) || dailyRate <= 0) throw new Error(t('dashboard.skillsTools.dailyRateRequired'));
    // G11R-A2/B4: blank stamps from the owner's preferred currency on
    // create; a supplied code must be ISO 4217 shaped.
    const currency = String(toolForm.currency || '').trim().toUpperCase();
    if (currency && !/^[A-Z]{3}$/.test(currency)) throw new Error(t('dashboard.skillsTools.currencyInvalid'));
    if (toolForm.hourly_rate !== '' && (!Number.isFinite(hourlyRate) || hourlyRate <= 0)) throw new Error(t('dashboard.skillsTools.hourlyRateInvalid'));
    if (toolForm.deposit_amount !== '' && (!Number.isFinite(depositAmount) || depositAmount < 0)) throw new Error(t('dashboard.skillsTools.depositInvalid'));
    if (toolForm.replacement_value !== '' && (!Number.isFinite(replacementValue) || replacementValue < 0)) throw new Error(t('dashboard.skillsTools.replacementInvalid'));
    if (toolForm.requires_deposit && !(depositAmount > 0)) throw new Error(t('dashboard.skillsTools.depositRequired'));
    if (toolForm.capacity_value !== '' && (!Number.isFinite(capacityValue) || capacityValue < 0)) throw new Error(t('dashboard.skillsTools.capacityInvalid'));
    if ((toolForm.capacity_value !== '') !== (toolForm.capacity_unit !== '')) throw new Error(t('dashboard.skillsTools.capacityPairInvalid'));
    if (toolForm.capacity_unit !== '' && !TOOL_CAPACITY_UNITS.includes(toolForm.capacity_unit)) throw new Error(t('dashboard.skillsTools.capacityInvalid'));
    if (toolForm.weight_kg !== '' && (!Number.isFinite(weightKg) || weightKg < 0)) throw new Error(t('dashboard.skillsTools.weightInvalid'));
    if ((toolForm.size_length_cm !== '' && (!Number.isFinite(sizeLength) || sizeLength < 0))
      || (toolForm.size_width_cm !== '' && (!Number.isFinite(sizeWidth) || sizeWidth < 0))
      || (toolForm.size_height_cm !== '' && (!Number.isFinite(sizeHeight) || sizeHeight < 0))) throw new Error(t('dashboard.skillsTools.sizeInvalid'));
    // 564: pickup coordinates are a pair; blank means unset.
    const locationLat = toolForm.location_lat === '' ? null : Number(toolForm.location_lat);
    const locationLng = toolForm.location_lng === '' ? null : Number(toolForm.location_lng);
    if ((toolForm.location_lat !== '') !== (toolForm.location_lng !== '')) throw new Error(t('dashboard.skillsTools.locationPairInvalid'));
    if ((toolForm.location_lat !== '' && (!Number.isFinite(locationLat) || locationLat < -90 || locationLat > 90))
      || (toolForm.location_lng !== '' && (!Number.isFinite(locationLng) || locationLng < -180 || locationLng > 180))) throw new Error(t('dashboard.skillsTools.locationInvalid'));
    // 574: pickup window is a pair; blank means no window. End after start.
    if ((toolForm.pickup_window_start !== '') !== (toolForm.pickup_window_end !== '')) throw new Error(t('dashboard.skillsTools.pickupWindowPairInvalid'));
    if (toolForm.pickup_window_start !== '' && toolForm.pickup_window_end <= toolForm.pickup_window_start) throw new Error(t('dashboard.skillsTools.pickupWindowOrderInvalid'));
    // 576: return window is a pair; blank means no window. End after start.
    if ((toolForm.return_window_start !== '') !== (toolForm.return_window_end !== '')) throw new Error(t('dashboard.skillsTools.returnWindowPairInvalid'));
    if (toolForm.return_window_start !== '' && toolForm.return_window_end <= toolForm.return_window_start) throw new Error(t('dashboard.skillsTools.returnWindowOrderInvalid'));
    if (!toolForm.owner_attestation_accepted) throw new Error(t('dashboard.skillsTools.ownerAttestationRequired'));

    return {
      ...toolForm,
      name: toolForm.name.trim(),
      category: toolForm.category.trim(),
      description: toolForm.description.trim(),
      brand: toolForm.brand.trim(),
      model: toolForm.model.trim(),
      location_city: toolForm.location_city.trim(),
      location_state: toolForm.location_state.trim(),
      owner_rules: toolForm.owner_rules.trim(),
      owner_custom_terms: toolForm.owner_custom_terms.trim(),
      currency,
      timezone: toolForm.timezone.trim(),
      daily_rate: dailyRate,
      hourly_rate: hourlyRate,
      deposit_amount: depositAmount,
      replacement_value: replacementValue,
      location_lat: locationLat,
      location_lng: locationLng,
      capacity_value: capacityValue,
      capacity_unit: toolForm.capacity_unit || null,
      weight_kg: weightKg,
      size_length_cm: sizeLength,
      size_width_cm: sizeWidth,
      size_height_cm: sizeHeight,
      owner_attestation_accepted: toolForm.owner_attestation_accepted,
    };
  };
  const buildToolFormData = (payload) => {
    const formData = new FormData();
    Object.entries(payload).forEach(([key, value]) => {
      if (value === undefined) return;
      // G11-A9 (D-621): a null optional field rides as an empty string
      // on edit, so the server can clear it. (Omitting it used to mean
      // "keep the stored value", which made clearing impossible.) On
      // create the parsers treat '' as null, so nothing changes there;
      // required fields are never clearable server-side.
      formData.append(key, value === null ? '' : String(value));
    });
    // 559: on create, the first pending photo rides the existing single
    // image upload (it becomes the cover); the rest upload to the gallery
    // right after create in handleSaveTool. On edit the gallery editor
    // already saved every photo change, so no image fields are sent and
    // the gallery is left untouched.
    if (!editingTool && toolGalleryNewFiles.length > 0) {
      formData.append('image', toolGalleryNewFiles[0].file);
    }
    return formData;
  };
  // 559: gallery editor actions. On an existing listing every change
  // applies immediately through the gallery endpoints; on a new listing
  // the files stay pending until the listing exists.
  const handleGalleryFilesChange = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const valid = [];
    for (const file of files) {
      if (!file.type.startsWith('image/')) {
        toast.error(t('dashboard.skillsTools.toolImageInvalid'));
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        toast.error(t('dashboard.skillsTools.toolImageTooLarge'));
        continue;
      }
      valid.push(file);
    }
    if (!valid.length) return;
    if (toolGalleryUrls.length + toolGalleryNewFiles.length + valid.length > 8) {
      toast.error(t('dashboard.skillsTools.toolGalleryTooMany'));
      return;
    }
    if (editingTool) {
      try {
        const form = new FormData();
        valid.forEach((file) => form.append('images', file));
        const res = await api.post(`/tool-rentals/${editingTool.id}/gallery`, form);
        setToolGalleryUrls(res.data?.image_gallery || []);
        toast.success(t('dashboard.skillsTools.toolGallerySaved'));
      } catch { toast.error(t('dashboard.skillsTools.toolGallerySaveFailed')); }
    } else {
      setToolGalleryNewFiles((prev) => [...prev, ...valid.map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
    }
  };
  const handleGalleryRemove = async (index) => {
    if (index < toolGalleryUrls.length) {
      if (editingTool) {
        try {
          const res = await api.delete(`/tool-rentals/${editingTool.id}/gallery/${index}`);
          setToolGalleryUrls(res.data?.image_gallery || []);
          toast.success(t('dashboard.skillsTools.toolGallerySaved'));
        } catch { toast.error(t('dashboard.skillsTools.toolGallerySaveFailed')); }
      } else {
        setToolGalleryUrls((prev) => prev.filter((_, i) => i !== index));
      }
    } else {
      const fileIndex = index - toolGalleryUrls.length;
      setToolGalleryNewFiles((prev) => {
        const removed = prev[fileIndex];
        if (removed) URL.revokeObjectURL(removed.preview);
        return prev.filter((_, i) => i !== fileIndex);
      });
    }
  };
  const handleGalleryMove = async (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= toolGalleryItems.length) return;
    if (index < toolGalleryUrls.length && target < toolGalleryUrls.length) {
      const next = [...toolGalleryUrls];
      [next[index], next[target]] = [next[target], next[index]];
      if (editingTool) {
        try {
          const res = await api.put(`/tool-rentals/${editingTool.id}/gallery`, { image_gallery: next });
          setToolGalleryUrls(res.data?.image_gallery || []);
        } catch { toast.error(t('dashboard.skillsTools.toolGallerySaveFailed')); }
      } else {
        setToolGalleryUrls(next);
      }
    } else if (index >= toolGalleryUrls.length && target >= toolGalleryUrls.length) {
      const from = index - toolGalleryUrls.length;
      const to = target - toolGalleryUrls.length;
      setToolGalleryNewFiles((prev) => {
        const next = [...prev];
        [next[from], next[to]] = [next[to], next[from]];
        return next;
      });
    }
  };
  const handleGallerySetCover = async (index) => {
    if (index === 0) return;
    if (index < toolGalleryUrls.length) {
      const next = [toolGalleryUrls[index], ...toolGalleryUrls.filter((_, i) => i !== index)];
      if (editingTool) {
        try {
          const res = await api.put(`/tool-rentals/${editingTool.id}/gallery`, { image_gallery: next });
          setToolGalleryUrls(res.data?.image_gallery || []);
        } catch { toast.error(t('dashboard.skillsTools.toolGallerySaveFailed')); }
      } else {
        setToolGalleryUrls(next);
      }
    } else {
      const fileIndex = index - toolGalleryUrls.length;
      setToolGalleryNewFiles((prev) => {
        const item = prev[fileIndex];
        if (!item) return prev;
        return [item, ...prev.filter((_, i) => i !== fileIndex)];
      });
    }
  };
  const handleSaveTool = async (e) => {
    e.preventDefault();
    try {
      const payload = buildToolPayload();
      const formData = buildToolFormData(payload);
      if (editingTool) {
        await api.put(`/tool-rentals/${editingTool.id}`, formData);
        toast.success(t('helperDashboard.tools.updated'));
      } else {
        const created = await api.post('/tool-rentals', formData);
        const createdId = created.data?.tool?.id;
        if (createdId && toolGalleryNewFiles.length > 1) {
          try {
            const form = new FormData();
            toolGalleryNewFiles.slice(1).forEach(({ file }) => form.append('images', file));
            await api.post(`/tool-rentals/${createdId}/gallery`, form);
          } catch { toast.error(t('dashboard.skillsTools.toolGallerySaveFailed')); }
        }
        toast.success(t('helperDashboard.tools.listed'));
      }
      setShowToolModal(false);
      setEditingTool(null);
      setToolForm(emptyTool);
      toolGalleryNewFiles.forEach(({ preview }) => URL.revokeObjectURL(preview));
      setToolGalleryNewFiles([]);
      setToolGalleryUrls([]);
      fetchMyTools();
    } catch (err) { toast.error(err.response?.data?.error || t('helperDashboard.tools.saveFailed')); }
  };
  const handleDeleteTool = async (id) => {
    if (!confirm(t('helperDashboard.tools.removeConfirm'))) return;
    try {
      await api.delete(`/tool-rentals/${id}`);
      toast.success(t('helperDashboard.tools.removed'));
      fetchMyTools();
    } catch (err) {
      // G11-A2 (D-604): a 409 means live bookings block the delete;
      // surface the localized reason instead of the generic failure.
      if (err.response?.data?.code === 'active_bookings') {
        toast.error(t('helperDashboard.tools.removeActiveBookings'));
      } else {
        toast.error(err.response?.data?.error || t('helperDashboard.tools.removeFailed'));
      }
    }
  };

  // ── Personal Care state & handlers ──────────────────────────────────────
  const [personalCareTasks, setPersonalCareTasks] = useState([]);
  const [pcLoading, setPcLoading] = useState(false);
  const [showPcModal, setShowPcModal] = useState(false);
  const [pcForm, setPcForm] = useState({ title:'', category:'Medical', due_date:'', urgency:'medium', recurrence_days:'', frequency:'', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'' });

  const fetchPersonalCareTasks = useCallback(async () => {
    setPcLoading(true);
    try {
      const res = await api.get('/life/home-tasks', { params: { section: 'personal_care', completed: 'false' } });
      setPersonalCareTasks(res.data?.home_tasks || []);
      clearSectionError('personalCare');
    } catch { markSectionError('personalCare'); }
    finally { setPcLoading(false); }
  }, []);

  const addPcTask = async (e) => {
    e.preventDefault();
    try {
      await api.post('/life/home-tasks', {
        title: pcForm.title,
        description: pcForm.category,
        due_date: pcForm.due_date || null,
        urgency: pcForm.urgency,
        recurrence_days: pcForm.recurrence_days ? parseInt(pcForm.recurrence_days) : null,
        section: 'personal_care',
        frequency: pcForm.frequency || null,
        is_recurring: pcForm.is_recurring,
        estimated_cost: pcForm.estimated_cost ? parseFloat(pcForm.estimated_cost) : null,
        recurring_start_date: pcForm.is_recurring && pcForm.recurring_start_date ? pcForm.recurring_start_date : null,
        recurring_end_date: pcForm.is_recurring && pcForm.recurring_end_date ? pcForm.recurring_end_date : null,
      });
      toast.success(t('helperDashboard.personalCare.added'));
      setPcForm({ title:'', category:'Medical', due_date:'', urgency:'medium', recurrence_days:'', frequency:'', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'' });
      setShowPcModal(false);
      fetchPersonalCareTasks();
    } catch { toast.error(t('helperDashboard.failedSave')); }
  };
  const togglePcTask = async (task) => {
    try {
      await api.put(`/life/home-tasks/${task.id}`, { is_completed: !task.is_completed });
      fetchPersonalCareTasks();
    } catch { toast.error(t('helperDashboard.failedUpdate')); }
  };
  const deletePcTask = async (id) => {
    try {
      await api.delete(`/life/home-tasks/${id}`);
      setPersonalCareTasks(prev => prev.filter(item => item.id !== id));
      toast.success(t('helperDashboard.removed'));
    } catch { toast.error(t('helperDashboard.failedRemove')); }
  };
  const quickAddPcTask = async (template) => {
    try {
      const due = new Date();
      due.setDate(due.getDate() + (template.recurrence_days || 30));
      await api.post('/life/home-tasks', { title: template.title, description: template.category, urgency: template.urgency, recurrence_days: template.recurrence_days, due_date: localDateStr(due), section: 'personal_care' });
      toast.success(t('helperDashboard.taskAdded', { title: template.title }));
      fetchPersonalCareTasks();
    } catch { toast.error(t('helperDashboard.failedAdd')); }
  };

  // ── Car Care state & handlers ────────────────────────────────────────────
  const [carCareTasks, setCarCareTasks] = useState([]);
  const [ccLoading, setCcLoading] = useState(false);
  const [showCcModal, setShowCcModal] = useState(false);
  const [ccForm, setCcForm] = useState({ title:'', category:'Oil Change', due_date:'', urgency:'medium', recurrence_days:'', description:'', frequency:'', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'', vehicle_id:'' });

  // ── My Garage (NHTSA) ────────────────────────────────────────────────────
  const [garage,        setGarage]        = useState([]);
  const [garageLoading, setGarageLoading] = useState(false);
  const [garageFetched, setGarageFetched] = useState(false);
  const [allMakes,      setAllMakes]      = useState([]);
  const [makesFetched,  setMakesFetched]  = useState(false);
  const [garageModels,  setGarageModels]  = useState([]);
  const [garageModelsLoading, setGarageModelsLoading] = useState(false);
  const [garageForm,    setGarageForm]    = useState({ makeSearch:'', selectedMake:null, modelSearch:'', selectedModel:null, year:'', nickname:'' });
  const [showMakeDD,    setShowMakeDD]    = useState(false);
  const [showModelDD,   setShowModelDD]   = useState(false);
  const [garageAdding,  setGarageAdding]  = useState(false);
  const [garageDeleteTarget, setGarageDeleteTarget] = useState(null);
  const [garageMode,    setGarageMode]    = useState('search'); // 'search' | 'vin'
  const [vinInput,      setVinInput]      = useState('');
  const [vinDecoding,   setVinDecoding]   = useState(false);
  const [vinResult,     setVinResult]     = useState(null);
  const [vinError,      setVinError]      = useState('');

  const fetchGarage = useCallback(async () => {
    setGarageLoading(true);
    try {
      const res = await api.get('/vehicles/my');
      setGarage(res.data || []);
      setGarageFetched(true);
      clearSectionError('garage');
    } catch { markSectionError('garage'); }
    finally { setGarageLoading(false); }
  }, []);

  const loadMakesForGarage = useCallback(async () => {
    if (makesFetched) return;
    try {
      const res = await api.get('/vehicles/makes');
      setAllMakes(res.data || []);
      setMakesFetched(true);
      clearSectionError('lookup');
    } catch { markSectionError('lookup'); }
  }, [makesFetched]);

  const loadModelsForGarage = useCallback(async (makeName) => {
    if (!makeName) { setGarageModels([]); return; }
    setGarageModelsLoading(true);
    try {
      const res = await api.get('/vehicles/models', { params: { make: makeName } });
      setGarageModels(res.data || []);
    } catch { setGarageModels([]); }
    finally { setGarageModelsLoading(false); }
  }, []);

  const addToGarage = async () => {
    const { selectedMake, selectedModel, year, nickname } = garageForm;
    if (!selectedMake || !selectedModel) return;
    setGarageAdding(true);
    try {
      const res = await api.post('/vehicles/my', {
        make_id:    selectedMake.id,
        make_name:  selectedMake.name,
        model_id:   selectedModel.modelId,
        model_name: selectedModel.modelName,
        year:       year || undefined,
        nickname:   nickname.trim() || undefined,
      });
      setGarage(prev => [res.data, ...prev]);
      setGarageForm({ makeSearch:'', selectedMake:null, modelSearch:'', selectedModel:null, year:'', nickname:'' });
      setGarageModels([]);
      toast.success(t('dashboard.carCare.vehicleAdded'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('dashboard.carCare.failedAdd'));
    } finally { setGarageAdding(false); }
  };

  const deleteFromGarage = async (id) => {
    try {
      await api.delete(`/vehicles/my/${id}`);
      setGarage(prev => prev.filter(v => v.id !== id));
      setGarageDeleteTarget(null);
      toast.success(t('helperDashboard.removed'));
    } catch { toast.error(t('helperDashboard.failedRemove')); }
  };

  const decodeVin = async () => {
    const vin = vinInput.trim().toUpperCase();
    if (!vin) return;
    setVinDecoding(true);
    setVinResult(null);
    setVinError('');
    try {
      const res = await api.get(`/vehicles/vin/${vin}`);
      setVinResult(res.data);
    } catch (err) {
      setVinError(err.response?.data?.error || t('dashboard.carCare.vinDecodeFailed'));
    } finally { setVinDecoding(false); }
  };

  const addVinVehicle = async () => {
    if (!vinResult?.make) return;
    setGarageAdding(true);
    try {
      await loadMakesForGarage();
      const matchedMake = allMakes.find(m => m.name.toLowerCase() === vinResult.make.toLowerCase());
      const res = await api.post('/vehicles/my', {
        make_id:    matchedMake?.id || 0,
        make_name:  vinResult.make,
        model_id:   0,
        model_name: vinResult.model || t('dashboard.carCare.unknownModel'),
        year:       vinResult.year  || undefined,
        nickname:   garageForm.nickname.trim() || undefined,
        notes:      vinResult.vin,
      });
      setGarage(prev => [res.data, ...prev]);
      setVinInput('');
      setVinResult(null);
      setGarageForm(p => ({...p, nickname:''}));
      toast.success(t('dashboard.carCare.vehicleAddedVin'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('dashboard.carCare.failedAdd'));
    } finally { setGarageAdding(false); }
  };

  const fetchCarCareTasks = useCallback(async () => {
    setCcLoading(true);
    try {
      const res = await api.get('/life/home-tasks', { params: { section: 'car_care', completed: 'false' } });
      setCarCareTasks(res.data?.home_tasks || []);
      clearSectionError('carCare');
    } catch { markSectionError('carCare'); }
    finally { setCcLoading(false); }
  }, []);

  const addCcTask = async (e) => {
    e.preventDefault();
    try {
      const vehiclePayload = ccForm.vehicle_id ? (() => {
        const v = garage.find(g=>String(g.id)===String(ccForm.vehicle_id));
        return v ? { vehicle_id: v.id, vehicle_label: v.nickname || `${v.make_name} ${v.model_name}` } : {};
      })() : {};
      await api.post('/life/home-tasks', {
        title: ccForm.title,
        description: [ccForm.category, ccForm.description, vehiclePayload.vehicle_label].filter(Boolean).join(' · '),
        due_date: ccForm.due_date || null,
        urgency: ccForm.urgency,
        recurrence_days: ccForm.recurrence_days ? parseInt(ccForm.recurrence_days) : null,
        section: 'car_care',
        frequency: ccForm.frequency || null,
        is_recurring: ccForm.is_recurring,
        estimated_cost: ccForm.estimated_cost ? parseFloat(ccForm.estimated_cost) : null,
        recurring_start_date: ccForm.is_recurring && ccForm.recurring_start_date ? ccForm.recurring_start_date : null,
        recurring_end_date: ccForm.is_recurring && ccForm.recurring_end_date ? ccForm.recurring_end_date : null,
        vehicle_id: vehiclePayload.vehicle_id || null,
      });
      toast.success(t('helperDashboard.carCare.added'));
      setCcForm({ title:'', category:'Oil Change', due_date:'', urgency:'medium', recurrence_days:'', description:'', frequency:'', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'', vehicle_id:'' });
      setShowCcModal(false);
      fetchCarCareTasks();
    } catch { toast.error(t('helperDashboard.failedSave')); }
  };
  const toggleCcTask = async (task) => {
    try {
      await api.put(`/life/home-tasks/${task.id}`, { is_completed: !task.is_completed });
      fetchCarCareTasks();
    } catch { toast.error(t('helperDashboard.failedUpdate')); }
  };
  const deleteCcTask = async (id) => {
    try {
      await api.delete(`/life/home-tasks/${id}`);
      setCarCareTasks(prev => prev.filter(item => item.id !== id));
      toast.success(t('helperDashboard.removed'));
    } catch { toast.error(t('helperDashboard.failedRemove')); }
  };
  const quickAddCcTask = async (template) => {
    try {
      const due = new Date();
      due.setDate(due.getDate() + (template.recurrence_days || 90));
      await api.post('/life/home-tasks', { title: template.title, description: template.category, urgency: template.urgency, recurrence_days: template.recurrence_days, due_date: localDateStr(due), section: 'car_care' });
      toast.success(t('helperDashboard.taskAdded', { title: template.title }));
      fetchCarCareTasks();
    } catch { toast.error(t('helperDashboard.failedAdd')); }
  };

  // ── Modal state ────────────────────────────────────────────────────────
  const [showExpenseModal, setShowExpenseModal] = useState(false);
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [showChecklistModal, setShowChecklistModal] = useState(false);
  const [showHomeTaskModal, setShowHomeTaskModal] = useState(false);

  // Budget modal - replaces window.prompt
  const [showBudgetModal, setShowBudgetModal] = useState(false);
  const [budgetForm, setBudgetForm] = useState({ category:'', period_amount:'', period:'monthly' });

  // Goal update modal - replaces window.prompt
  const [showGoalUpdateModal, setShowGoalUpdateModal] = useState(false);
  const [updatingGoal, setUpdatingGoal] = useState(null);
  const [goalUpdateValue, setGoalUpdateValue] = useState('');

  // Expense form with recurring support
  const [expenseForm, setExpenseForm] = useState({ type:'expense', amount:'', category:'', description:'', frequency:'one_time', is_recurring:false, recurring_start_date:'', recurring_end_date:'' });
  const [goalForm, setGoalForm] = useState({ title:'', goal_type:'financial', target_value:'', icon:'🎯' });
  const [homeTaskForm, setHomeTaskForm] = useState({ title:'', due_date:'', urgency:'low', frequency:'one_time', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'', home_id:'' });
  const [checklistForm, setChecklistForm] = useState({ title:'', due_date:'' });

  // ── Home / Properties state ───────────────────────────────────────────────
  const [homes,             setHomes]             = useState([]);
  const [homesLoaded,       setHomesLoaded]       = useState(false);
  const [homeAddrInput,     setHomeAddrInput]     = useState('');
  const [homeLookup,        setHomeLookup]        = useState(null);
  const [homeLookupLoading, setHomeLookupLoading] = useState(false);
  const [homeLookupError,   setHomeLookupError]   = useState('');
  const [homeNickname,      setHomeNickname]      = useState('');
  const [homeAdding,        setHomeAdding]        = useState(false);
  const [homeDeleteTarget,  setHomeDeleteTarget]  = useState(null);

  // ── Money tab - sinking funds snapshot ───────────────────────────────────
  const [moneyPlannedNeeds, setMoneyPlannedNeeds] = useState([]);

  // ── Unread messages / socket ───────────────────────────────────────────
  const [unreadMessages, setUnreadMessages] = useState(null);
  const [unreadGuestMessages, setUnreadGuestMessages] = useState(null);
  const { socket } = useSocket();

  const retryLoad = useCallback(async()=>{
    if(!current() || !user?.id)return;
    const token=++primarySeq.current,valid=()=>current()&&token===primarySeq.current;
    setLoading(true);setError(false);setBidsReady(false);setNotificationsReady(false);
    setUnreadMessages(null);setUnreadGuestMessages(null);
    setVerification({backgroundCheck:null,identity:null,identityVerified:false,identityLoaded:false,backgroundCheckLoaded:false});
    try{
      const p = [
        backgroundChecksAvailable ? api.get('/verification/background-check/status') : Promise.resolve({ data: {} }),
        api.get('/verification/identity/status'),
        api.get('/notifications', { params: { unread_only: true, limit: 100 } }),
      ];
      if(isOnboardingComplete){
        p.push(api.get('/bids/me',{params:{limit:100}}));
        p.push(api.get('/messages/conversations'));
        p.push(api.get('/messages/guest-inquiries'));
      }
      const r = await Promise.allSettled(p);
      if(!valid())return;
      let anyFailed=r.some(res=>res.status==='rejected');
      const identityData = r[1].status==='fulfilled' ? (r[1].value.data || {}) : {};
      if(typeof identityData.verified!=='boolean'||backgroundChecksAvailable&&!Object.hasOwn(r[0].status==='fulfilled'?r[0].value.data||{}:{},'backgroundCheck'))anyFailed=true;
      setVerification({backgroundCheck:r[0].status==='fulfilled'?r[0].value.data?.backgroundCheck||null:null,identity:identityData.identity ?? null,identityVerified:identityData.verified === true,identityLoaded:r[1].status==='fulfilled'&&typeof identityData.verified==='boolean',backgroundCheckLoaded:r[0].status==='fulfilled'&&(!backgroundChecksAvailable||Object.hasOwn(r[0].value.data||{},'backgroundCheck'))});
      if(r[2].status==='fulfilled'){
        const n=r[2].value.data?.notifications??r[2].value.data;
        if(Array.isArray(n)){setNotifications(n);setNotificationsReady(true);}else anyFailed=true;
      }
      if(isOnboardingComplete){
        if(r[3]?.status==='fulfilled'){
          const b=r[3].value.data?.bids??r[3].value.data;
          if(Array.isArray(b)){setMyBids(b);setBidsReady(true);const total=actualTotal(r[3].value.headers?.['x-total-count']);setBidsPartial(total!=null?total>b.length:b.length>=100);}else anyFailed=true;
        }
        if(r[4]?.status==='fulfilled'){const count=unreadConversationCount(r[4].value.data,'conversations');setUnreadMessages(count);if(count==null)anyFailed=true;}
        if(r[5]?.status==='fulfilled'){const count=unreadConversationCount(r[5].value.data,'inquiries');setUnreadGuestMessages(count);if(count==null)anyFailed=true;}
      }
      setError(anyFailed);
    }catch{if(valid())setError(true);}finally{if(valid())setLoading(false);}
  },[isOnboardingComplete, backgroundChecksAvailable,user?.id,epoch]);

  // Keep activity indicators current while the dashboard is open.
  useEffect(()=>{
    if(!socket||!isOnboardingComplete||!user?.id) return;
    let refreshTimer;
    const refreshMessages = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        // Background refresh only: failure keeps the last known counts
        // (never a false zero) and the next socket event retries.
        const token=++messageSeq.current,valid=()=>current()&&token===messageSeq.current;
        api.get('/messages/conversations')
          .then(({ data }) => {if(valid())setUnreadMessages(unreadConversationCount(data,'conversations'));}).catch(() => {if(valid())setUnreadMessages(null);});
        api.get('/messages/guest-inquiries')
          .then(({ data }) => {if(valid())setUnreadGuestMessages(unreadConversationCount(data,'inquiries'));}).catch(() => {if(valid())setUnreadGuestMessages(null);});
      }, 150);
    };
    const onNotification = (notification) => {if(current())setNotifications((previous) => previous.some((item) => String(item.id) === String(notification.id)) ? previous : [notification, ...previous]);};
    socket.on('profile_chat:new_message', refreshMessages);
    socket.on('message:new', refreshMessages);
    socket.on('notification:new', onNotification);
    return ()=>{
      clearTimeout(refreshTimer);messageSeq.current++;
      socket.off('profile_chat:new_message', refreshMessages);
      socket.off('message:new', refreshMessages);
      socket.off('notification:new', onNotification);
    };
  },[socket,isOnboardingComplete,user?.id,epoch]);

  const onActivityOpen = useCallback((activityKey) => {
    if (activityKey === 'messages') return;
    const ids = notifications.filter((notification) => !notification.is_read
      && notificationActivityKey(notification) === activityKey).map((notification) => notification.id);
    if (!ids.length) return;
    api.post('/notifications/mark-read', { ids })
      .then(() => setNotifications((current) => current.map((notification) =>
        ids.includes(notification.id) ? { ...notification, is_read: true } : notification)))
      .catch(() => toast.error(t('common.sectionLoadFailed')));
  }, [notifications]);

  useEffect(() => {
    if (!initialized || !user) return;
    retryLoad();
  }, [initialized, user?.id, retryLoad]);

  useEffect(() => {
    if (!initialized || !user || !isOnboardingComplete) return;
    if (initialDashboardLoadForUserRef.current === user.id) return;

    initialDashboardLoadForUserRef.current = user.id;
    if (SHOW_LEGACY_HELPER_LIFE_TABS || SHOW_HELPER_EARNINGS) {
      fetchSummary();
      fetchFinancialPulse('1m');
      fetchCommunity();
      fetchExpenses();
      fetchBudgets();
      fetchGoals();
      fetchChecklist();
      fetchSavedHelpers();
      fetchHomeTasks({ completed:'false', section:'home' });
      if (!homesLoaded) {
        // Cost audit 2026-11-13 item 3: /house/my goes through the shared
        // lifeSnapshot cache so a Dashboard mount and a /life-dashboard hop
        // within 5s pay for it once.
        getLifeSnapshot(user?.id, '/house/my').then(r => { setHomes(r.data || []); setHomesLoaded(true); clearSectionError('homes'); }).catch(() => markSectionError('homes'));
      }
    }
  }, [initialized, user, isOnboardingComplete, fetchSummary, fetchFinancialPulse, fetchCommunity, fetchExpenses, fetchBudgets, fetchGoals, fetchChecklist, fetchSavedHelpers, fetchHomeTasks, homesLoaded]);

  const fetchPlannedNeeds = useCallback(async () => {
    try {
      const r = await api.get('/planned-needs', { params: { status: 'planned,funding,activating_soon', limit: 5 } });
      setMoneyPlannedNeeds(r.data?.planned_needs || []);
      clearSectionError('plannedNeeds');
    } catch { markSectionError('plannedNeeds'); }
  }, [markSectionError, clearSectionError]);

  // Fetch tab-specific data on tab switch
  useEffect(() => {
    if (tab === 'skills') {
      fetchMySkills();
      if (SHOW_HELPER_TOOL_RENTALS) fetchMyTools();
    }
    if (tab === 'products') fetchMyProducts();
    if (tab === 'invoices') fetchMyInvoices();
    if (tab === 'personalcare') fetchPersonalCareTasks();
    if (tab === 'carcare') { fetchCarCareTasks(); if (!garageFetched) fetchGarage(); }
    if (tab === 'money') fetchPlannedNeeds();
  }, [tab]);

  const startBackgroundCheck = async () => {
    try {
      const { data } = await api.post('/verification/background-check');
      toast.success(data?.message || 'Background check started. Check your email for next steps.');
      window.location.reload();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Failed to start background check.');
    }
  };

  // Form handlers
  const handleAddExpense = async (e) => {
    e.preventDefault();
    try {
      await life.createExpense({
        ...expenseForm,
        amount: parseFloat(expenseForm.amount),
        is_recurring: expenseForm.is_recurring,
        recurring_start_date: expenseForm.is_recurring && expenseForm.recurring_start_date ? expenseForm.recurring_start_date : null,
        recurring_end_date: expenseForm.is_recurring && expenseForm.recurring_end_date ? expenseForm.recurring_end_date : null,
      });
      toast.success(expenseForm.type === 'income' ? t('helperDashboard.incomeLogged') : t('helperDashboard.expenseLogged'));
      setExpenseForm({ type:'expense', amount:'', category:'', description:'', frequency:'one_time', is_recurring:false, recurring_start_date:'', recurring_end_date:'' });
      setShowExpenseModal(false);
      life.fetchSummary();
      life.fetchExpenses();
    } catch { toast.error(t('helperDashboard.failedSave')); }
  };
  const handleAddGoal = async (e) => {
    e.preventDefault();
    try {
      await life.createGoal({ ...goalForm, target_value: goalForm.target_value ? parseFloat(goalForm.target_value) : null });
      toast.success(t('helperDashboard.goalCreated'));
      setGoalForm({ title:'', goal_type:'financial', target_value:'', icon:'🎯' });
      setShowGoalModal(false);
      life.fetchSummary();
    } catch { toast.error(t('helperDashboard.failed')); }
  };
  const handleAddHomeTask = async (e) => {
    e.preventDefault();
    try {
      await life.createHomeTask({
        ...homeTaskForm,
        frequency: homeTaskForm.frequency || null,
        estimated_cost: homeTaskForm.estimated_cost ? parseFloat(homeTaskForm.estimated_cost) : null,
        recurring_start_date: homeTaskForm.is_recurring && homeTaskForm.recurring_start_date ? homeTaskForm.recurring_start_date : null,
        recurring_end_date: homeTaskForm.is_recurring && homeTaskForm.recurring_end_date ? homeTaskForm.recurring_end_date : null,
        home_id: homeTaskForm.home_id ? parseInt(homeTaskForm.home_id) : null,
      });
      toast.success(t('helperDashboard.taskAdded2'));
      setHomeTaskForm({ title:'', due_date:'', urgency:'low', frequency:'one_time', is_recurring:false, estimated_cost:'', recurring_start_date:'', recurring_end_date:'', home_id:'' });
      setShowHomeTaskModal(false);
      life.fetchSummary();
      life.fetchHomeTasks({ completed:'false', section:'home' });
    } catch { toast.error(t('helperDashboard.failedSave')); }
  };
  const toggleHomeTask = async (task) => {
    try {
      await life.updateHomeTask(task.id, { is_completed: !task.is_completed });
      life.fetchSummary();
      life.fetchHomeTasks({ completed:'false', section:'home' });
    } catch { toast.error(t('helperDashboard.failedUpdate')); }
  };
  const lookupHomeAddress = async () => {
    const addr = homeAddrInput.trim();
    if (!addr) return;
    setHomeLookupLoading(true);
    setHomeLookup(null);
    setHomeLookupError('');
    try {
      const res = await api.get('/house/lookup', { params: { address: addr } });
      setHomeLookup(res.data);
    } catch (err) {
      setHomeLookupError(err.response?.data?.error || t('helperDashboard.addressNotFound'));
    } finally { setHomeLookupLoading(false); }
  };
  const addHome = async () => {
    if (!homeLookup) return;
    setHomeAdding(true);
    try {
      const payload = {
        address:             homeLookup.matchedAddress,
        city:                homeLookup.city,
        state:               homeLookup.state,
        zip:                 homeLookup.zip,
        lat:                 homeLookup.lat,
        lng:                 homeLookup.lng,
        year_built:          homeLookup.building?.yearBuilt ? parseInt(homeLookup.building.yearBuilt) : undefined,
        flood_zone:          homeLookup.flood?.zone || undefined,
        osm_building_levels: homeLookup.building?.levels ? parseInt(homeLookup.building.levels) : undefined,
        nickname:            homeNickname.trim() || undefined,
      };
      const res = await api.post('/house/my', payload);
      setHomes(prev => [res.data, ...prev]);
      // Cost audit 2026-11-13 item 3: /house/my is cached, so a home
      // add/delete must evict it or a /life-dashboard hop within 5s
      // would show the pre-change list.
      invalidateLifeSnapshots(user?.id, '/house/my');
      setHomeLookup(null);
      setHomeAddrInput('');
      setHomeNickname('');
      toast.success(t('helperDashboard.homeAdded'));
    } catch (err) {
      toast.error(err.response?.data?.error || t('helperDashboard.failedAddHome'));
    } finally { setHomeAdding(false); }
  };
  const deleteHome = async (id) => {
    try {
      await api.delete(`/house/my/${id}`);
      setHomes(prev => prev.filter(h => h.id !== id));
      invalidateLifeSnapshots(user?.id, '/house/my');
      setHomeDeleteTarget(null);
      toast.success(t('helperDashboard.removed'));
    } catch { toast.error(t('helperDashboard.failedRemove')); }
  };

  const handleAddChecklist = async (e) => {
    e.preventDefault();
    try {
      await life.createChecklistItem(checklistForm);
      toast.success(t('helperDashboard.checklistAdded'));
      setChecklistForm({ title:'', due_date:'' });
      setShowChecklistModal(false);
      life.fetchSummary();
    } catch { toast.error(t('helperDashboard.failed')); }
  };
  const toggleChecklist = async (item) => {
    try { await life.updateChecklistItem(item.id,{is_completed:!item.is_completed}); life.fetchSummary(); }
    catch { toast.error(t('helperDashboard.failed')); }
  };
  const updateGoalProgress = async (goal, newValue) => {
    try {
      const val = parseFloat(newValue);
      if (isNaN(val)) return;
      await life.updateGoal(goal.id,{ current_value:val, is_completed: goal.target_value && val >= goal.target_value });
      life.fetchSummary();
      toast.success(t('helperDashboard.progressUpdated'));
    } catch { toast.error(t('helperDashboard.failed')); }
  };

  // ── Directory listing toggle ──────────────────────────────────────────────
  // D-2365: unknown is its own state. Until the server answers (or if the
  // check fails) the shell must not claim online or offline, and the
  // toggle stays disabled so a click cannot flip an unseen state.
  const [isListed, setIsListed] = useState(null);
  const [listingStatusError, setListingStatusError] = useState(false);
  const [listingLoading, setListingLoading] = useState(false);

  const loadListingStatus = useCallback(() => {
    setListingStatusError(false);
    api.get('/helpers/me/listing')
      .then(r => setIsListed(!!r.data?.is_listed))
      .catch(() => { setIsListed(null); setListingStatusError(true); });
  }, []);
  useEffect(() => { loadListingStatus(); }, [loadListingStatus]);

  const handleToggleListing = async (newStatus) => {
    setListingLoading(true);
    try {
      const { data } = await api.put('/helpers/me/listing', { is_listed: newStatus });
      setIsListed(!!data.is_listed);
      toast.success(data.is_listed ? t('dashboard.status.online') : t('dashboard.status.offline'));
    } catch (err) {
      if (err?.response?.data?.code === 'listing_requires_identity_verification') {
        toast.error((toastObj) => (
          <span>
            {t('helperDashboard.listingRequiresIdentity')}{' '}
            <Link to="/verify-identity" onClick={() => toast.dismiss(toastObj.id)} className="font-semibold text-fg-orange-muted underline hover:text-[var(--color-primary)]">
              {t('helperDashboard.verifyId')}
            </Link>
          </span>
        ));
      } else {
        toast.error(err?.response?.data?.error || t('helperDashboard.failedUpdateStatus'));
      }
    }
    setListingLoading(false);
  };

  // ── Live chat availability toggle ──────────────────────────────────────────
  const [isLiveAvailable, setIsLiveAvailable] = useState(null);
  const [liveStatusError, setLiveStatusError] = useState(false);
  const [liveAvailLoading, setLiveAvailLoading] = useState(false);

  const loadLiveStatus = useCallback(() => {
    setLiveStatusError(false);
    api.get('/helpers/me/availability')
      .then(r => setIsLiveAvailable(!!r.data?.is_available_now))
      .catch(() => { setIsLiveAvailable(null); setLiveStatusError(true); });
  }, []);
  useEffect(() => { loadLiveStatus(); }, [loadLiveStatus]);

  const handleToggleLiveAvailability = async (newStatus) => {
    setLiveAvailLoading(true);
    try {
      const { data } = await api.put('/helpers/me/availability', { is_available_now: newStatus });
      setIsLiveAvailable(!!data.is_available_now);
      toast.success(data.is_available_now ? t('helperDashboard.goingLive') : t('helperDashboard.goingOffline'));
    } catch (err) {
      toast.error(err?.response?.data?.error || t('helperDashboard.failedUpdateAvailability'));
    }
    setLiveAvailLoading(false);
  };

  /** True until helper finishes onboarding - dims pulse-dependent UI and gates some blocks */
  const showOnboarding = !isOnboardingComplete;

    // ── Derived ───────────────────────────────────────────────────────────
  const hr = new Date().getHours();
  const greeting = hr < 12 ? t('dashboard.morning') : hr < 17 ? t('dashboard.afternoon') : t('dashboard.evening');
  const displayName = (() => {
    const pref = user?.display_name_preference || 'first_name';
    if (pref === 'full_name') return `${user?.first_name || ''} ${user?.last_name || ''}`.trim();
    if (pref === 'business_name') return user?.business_name || user?.first_name || '';
    return user?.first_name || '';
  })();
  const isTrialActive = !!user?.is_trial_active;
  const trialDaysLeft = user?.trial_days_left ?? 0;
  const hasProAccess = isTrialActive || user?.effective_tier === 'pro' || subscription?.status === 'active' || subscription?.status === 'trialing';
  const isProActive = subscription?.status === 'active';
  const activityCounts = (notificationsReady?notifications:[]).reduce((counts, notification) => {
    if (notification.is_read || notification.read_at) return counts;
    const key = notificationActivityKey(notification);
    if (key) counts[key] += 1;
    return counts;
  }, { bids: 0, calendar: 0, messages: unreadMessages==null||unreadGuestMessages==null?null:unreadMessages+unreadGuestMessages, disputes: 0 });
  const activeBids = myBids.filter(b => b.status === 'pending' || b.status === 'accepted');
  const wonBids = myBids.filter(b => b.status === 'accepted');
  const s = life.sectionErrors?.summary ? null : life.summary;
  const bidCount=count=>!bidsReady?'—':bidsPartial?(count>0?`≥${count}`:'—'):count;
  const fp = life.financialPulse;

  const tabs = [
    { id: 'pulse',        label: t('helperDashboard.tabs.overview') },
    { id: 'editprofile',  label: t('helperDashboard.tabs.editProfile') },
    { id: 'work', label: t('helperWork.boardTitle') },
    { id: 'availability', label: t('helperDashboard.tabs.availability') },
    ...(SHOW_HELPER_AI_KNOWLEDGE && aiAvailable ? [{ id: 'aiKnowledge', label: t('helperDashboard.tabs.aiKnowledge') }] : []),
    ...(SHOW_HELPER_EARNINGS ? [{ id: 'earnings', label: t('helperDashboard.tabs.earnings') }] : []),
    { id: 'quotes',       label: t('helperDashboard.tabs.quotes') },
    ...(SHOW_LEGACY_HELPER_LIFE_TABS ? [
      { id: 'money',        label: t('dashboard.tabs.money') },
      { id: 'home',         label: t('dashboard.tabs.home') },
      { id: 'goals',        label: t('dashboard.tabs.goals') },
      { id: 'personalcare', label: t('dashboard.tabs.personalCare') },
      { id: 'carcare',      label: t('dashboard.tabs.carCare') },
    ] : []),
    { id: 'skills',       label: SHOW_HELPER_TOOL_RENTALS ? t('dashboard.tabs.skillsTools') : t('helperDashboard.tabs.skills') },
    ...(SHOW_LEGACY_HELPER_PRODUCTS_TAB ? [
      { id: 'products',     label: t('dashboard.tabs.products') },
    ] : []),
    ...(SHOW_HELPER_INVOICES ? [{ id: 'invoices', label: t('helperDashboard.tabs.invoices') }] : []),
    { id: 'bids',         label: t('helperDashboard.tabs.myBids') },
    { id: 'reviews',      label: t('helperDashboard.tabs.reviews') },
  ];

  if (loading) return (
    <PageShell>
      <div className="helper-dashboard-shell min-h-screen text-[var(--color-text)]">
        <div className="flex flex-col items-center justify-center py-24 text-[var(--color-text-faint)]">
          <PageLoadingState />
          <span className="text-sm">{t('helperDashboard.loadingDashboard')}</span>
        </div>
      </div>
    </PageShell>
  );

  return (
    <PageShell>
      <div className="helper-dashboard-shell min-h-screen text-[var(--color-text)]">
        <PageMeta title={t('helperDashboard.title')} description={t('helperDashboard.metaDesc')} noIndex={true} />
        <main className="ox-account-container ox-dashboard-body ox-helper-dashboard py-6">
          <section className="helper-dashboard-hero" aria-labelledby="helper-workspace-heading">
            <div className="helper-dashboard-hero__main">
              <div className="helper-dashboard-hero__eyebrow">
                <span className="helper-dashboard-hero__eyebrow-dot" aria-hidden="true" />
                {(() => {
                  const identity = user?.business_name
                    || `${user?.first_name || ''} ${user?.last_name || ''}`.trim()
                    || displayName;
                  return identity ? `${identity} · ` : '';
                })()}
                {t('helperDashboard.workspaceLabel')}
              </div>
              <h1 id="helper-workspace-heading" className="helper-dashboard-hero__title">
                {t('dashboard.welcome', { name: displayName || user?.first_name || 'there' })}
              </h1>
              <p className="helper-dashboard-hero__subtitle">
                {t('dashboard.atAGlanceHelper')}
              </p>
              {SHOW_HELPER_SUBSCRIPTIONS && (
                <div className="helper-dashboard-hero__trial"><TrialBanner /></div>
              )}
            </div>

            <aside className="helper-dashboard-customer-card" aria-labelledby="helper-customer-heading">
              <div className="helper-dashboard-customer-card__eyebrow">
                <IcoHome size={15} cls="text-fg-sky-muted" />
                {t('helperDashboard.customerLaneEyebrow')}
              </div>
              <h2 id="helper-customer-heading">
                {t('helperDashboard.customerLaneTitle')}
              </h2>
              <p>
                {t('helperDashboard.customerLaneCopy')}
              </p>
              <div className="helper-dashboard-customer-card__actions">
                <Link to="/helpers" className="helper-dashboard-customer-card__action helper-dashboard-customer-card__action--primary">
                  <IcoSearch size={15} cls="helper-dashboard-customer-card__icon" />
                  {t('helperDashboard.findAHelper')}
                </Link>
                <Link to="/post-job" className="helper-dashboard-customer-card__action">
                  <IcoFileText size={15} cls="text-fg-orange-muted" />
                  {t('helperDashboard.postYourJob')}
                </Link>
                <Link to="/restaurants" className="helper-dashboard-customer-card__action">
                  <IcoHeart size={15} cls="text-fg-rose-muted" />
                  {t('helperDashboard.orderFood')}
                </Link>
              </div>
            </aside>
          </section>

          {/* Dashboard tabs sit directly below the welcome and customer panels. */}
          {tabs.length>1&&(
            <div className="helper-dashboard-overview-area__tabs grid grid-cols-2 sm:flex gap-1.5 my-6 bg-[var(--color-surface)] rounded-xl p-1.5 overflow-x-auto scrollbar-thin scrollbar-thumb-[var(--color-border-strong)] scrollbar-track-[var(--color-surface)]">
              {tabs.map(tb=>(<button key={tb.id} type="button" aria-current={tab===tb.id?'page':undefined} onClick={()=>{setTab(tb.id); if(tb.id==='bids') onActivityOpen('bids');}} className={`w-full sm:flex-1 sm:min-w-0 px-3 sm:px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold transition-all sm:whitespace-nowrap text-center flex-shrink-0 ${tab===tb.id?'bg-solid-orange text-on-solid':'text-[var(--color-text-faint)] hover:text-[var(--color-text-muted)]'}`} data-track="ui.2144c8cfa1.2">{tb.label}</button>))}
            </div>
          )}

          {tab === 'work' && <><HelperWorkPanel /><HelperReputationPanel /><HelperRepeatCustomers /><HelperBusinessTransition /></>}
          <HelperOffersCard />

          <AccountDashboardIntro />
          {SHOW_LEGACY_HELPER_RECOMMENDATIONS && <RecommendationFeed title={t('helperDashboard.nextAction')} />}

          {welcomeMsg&&<div className="mb-5 flex items-center gap-3 p-4 bg-emerald-500/10 border border-line-emerald-500/65 rounded-xl text-fg-emerald-muted text-sm font-medium"><span>🎉</span><span>{welcomeMsg}</span></div>}

          {SHOW_LEGACY_HELPER_GROWTH_CENTER && (
          <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 mb-8 bg-orange-500/10 border border-line-orange-500/60 rounded-2xl p-5">
            <div>
              <p className="text-[10px] uppercase tracking-widest text-fg-orange-muted font-semibold mb-1">{t('helperDashboard.growthCenterLabel')}</p>
              <h2 className="text-base font-bold text-[var(--color-text)] mb-1">{t('helperDashboard.growthCenterTitle')}</h2>
              <p className="text-sm text-[var(--color-text-faint)] max-w-2xl">
                {t('helperDashboard.growthCenterDescription')}
              </p>
            </div>
          </div>
          )}

          <div className="helper-dashboard-overview-area">
          {/* ═══════ PULSE ═══════ */}
          {tab==='pulse'&&(<div className="helper-dashboard-overview-area__summary">
            {error && (
              <div className="mb-4 p-3 bg-red-500/10 border border-line-red-500/55 rounded-xl text-sm text-fg-red-muted flex items-center gap-2">
                <span>⚠</span>
                <span>{t('helperDashboard.someDataFailed')} <button onClick={retryLoad} className="underline hover:text-fg-red" data-track="ui.2144c8cfa1.3">{t('common.retry')}</button></span>
              </div>
            )}

          {/* Assigned maintenance queue (review P2-9-F06) */}
          {maintenanceError && <SectionLoadError compact onRetry={()=>setMaintenanceAttempt(n=>n+1)} />}
          {assignedMaintenanceLoaded && (
            <Card className="mb-6">
              <CardHeader
                icon={IcoWrench}
                title={`${t('helperDashboard.assignedMaintenanceTitle')} (${assignedMaintenanceTotal})`}
              />
              {assignedMaintenance.length === 0 ? (
                <p className="text-sm text-[var(--color-text-faint)]">{t('helperDashboard.assignedMaintenanceEmpty')}</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {assignedMaintenance.slice(0, 5).map((req) => (
                    <li key={req.id} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg)]/60 px-3 py-2">
                      <p className="truncate text-sm font-semibold text-[var(--color-text)]">{req.title}</p>
                      <p className="truncate text-xs text-[var(--color-text-faint)]">
                        {req.business_name || ''}{req.urgency ? ` · ${req.urgency}` : ''}{req.status ? ` · ${req.status}` : ''}
                      </p>
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-[var(--color-primary)] hover:text-[var(--color-primary)]">
                          {t('helperDashboard.assignedMaintenanceDetails')}
                        </summary>
                        <div className="mt-2 space-y-1 text-xs text-[var(--color-text-faint)]">
                          {req.description && <p className="whitespace-pre-wrap">{req.description}</p>}
                          {req.access_notes && (
                            <p><span className="text-[var(--color-text-faint)]">{t('maintenanceRequestPage.fields.accessNotes')}: </span>{req.access_notes}</p>
                          )}
                          {(req.contact_name || req.contact_phone) && (
                            <p><span className="text-[var(--color-text-faint)]">{t('helperDashboard.assignedMaintenanceContact')}: </span>{[req.contact_name, req.contact_phone].filter(Boolean).join(' · ')}</p>
                          )}
                          {req.scheduled_start_at && (
                            <p><span className="text-[var(--color-text-faint)]">{t('helperDashboard.assignedMaintenanceScheduled')}: </span>{formatDate(req.scheduled_start_at)}</p>
                          )}
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
              {assignedMaintenanceTotal > 100 && (
                <div className="mt-3 flex items-center gap-2 text-sm">
                  <button type="button" className="underline hover:text-[var(--color-primary)] disabled:opacity-85" disabled={assignedMaintenancePage === 0} onClick={() => setAssignedMaintenancePage(assignedMaintenancePage - 1)} data-track="ui.2144c8cfa1.72">{t('common.previous')}</button>
                  <span className="text-[var(--color-text-faint)]">{t('common.pageStatus', { from: assignedMaintenancePage * 100 + 1, to: Math.min(assignedMaintenanceTotal, assignedMaintenancePage * 100 + assignedMaintenance.length), total: assignedMaintenanceTotal })}</span>
                  <button type="button" className="underline hover:text-[var(--color-primary)] disabled:opacity-85" disabled={assignedMaintenancePage * 100 + assignedMaintenance.length >= assignedMaintenanceTotal} onClick={() => setAssignedMaintenancePage(assignedMaintenancePage + 1)} data-track="ui.2144c8cfa1.73">{t('common.next')}</button>
                </div>
              )}
            </Card>
          )}

          {/* Financial Pulse Score - upgraded to match customer dashboard */}
          {SHOW_LEGACY_HELPER_LIFE_TABS && !showOnboarding && fp && (() => {
            const score = fp.pulse_score;
            const scoreColor = score >= 80 ? '#34d399' : score >= 60 ? '#F97316' : score >= 40 ? '#facc15' : '#f87171';
            const breakdown = fp.score_breakdown || {};
            return (
              <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl p-6 mb-6">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-6">
                  <div className="flex items-center gap-6">
                    <div className="relative w-20 h-20 shrink-0">
                      <svg width="80" height="80" viewBox="0 0 80 80" className="-rotate-90">
                        <circle cx="40" cy="40" r="34" fill="none" stroke="#1f2937" strokeWidth="6"/>
                        <circle cx="40" cy="40" r="34" fill="none" stroke={scoreColor} strokeWidth="6"
                          strokeDasharray={`${(score / 100) * 213.6} 213.6`} strokeLinecap="round"
                          className="transition-all duration-1000"/>
                      </svg>
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-2xl font-bold" style={{ color: scoreColor }}>{score}</span>
                      </div>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-widest text-fg-orange-muted font-semibold mb-0.5">{t('dashboard.financialHealth')}</p>
                      <p className="text-[10px] text-[var(--color-text-faint)] mb-1">{t('helperDashboard.next30Days')}</p>
                      <p className="text-sm text-[var(--color-text-faint)] max-w-xs">
                        {score >= 80 ? t('dashboard.pulse.strong') :
                         score >= 60 ? t('dashboard.pulse.good') :
                         score >= 40 ? t('dashboard.pulse.someGaps') :
                         t('dashboard.pulse.needsAttention')}
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-4 gap-3 shrink-0">
                    {[
                      { l:t('dashboard.pulse.coverage'),    v:breakdown.coverage,    c:'text-fg-emerald-muted' },
                      { l:t('dashboard.pulse.buffer'),      v:breakdown.buffer,      c:'text-fg-blue-muted'    },
                      { l:t('dashboard.pulse.reliability'), v:breakdown.reliability, c:'text-fg-purple-muted'  },
                      { l:t('dashboard.pulse.obligations'), v:breakdown.obligations, c:'text-fg-orange-muted'  },
                    ].map((d,i) => (
                      <div key={i} className="text-center">
                        <p className={`text-lg font-bold ${d.c}`}>{d.v ?? '-'}</p>
                        <p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider">{d.l}</p>
                      </div>
                    ))}
                  </div>
                </div>
                {fp.alerts?.length > 0 && (
                  <div className="mt-4 space-y-1.5 border-t border-[var(--color-border)] pt-4">
                    {fp.alerts.map((alert, i) => (
                      <div key={i} className="flex items-start gap-2 text-xs text-fg-yellow-muted">
                        <span className="shrink-0 mt-0.5">⚠</span>
                        <span>{alert}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Summary stat cards */}
          <div className={`helper-overview-summary-stats grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6 ${showOnboarding?'opacity-50':''}`} inert={showOnboarding||undefined}>
            <Card><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-2">{t('helperDashboard.jobsCompleted')}</p><p className="text-2xl font-bold text-fg-orange-muted">{user?.completed_jobs ?? '—'}</p><p className="text-xs text-[var(--color-text-faint)] mt-1">{user?.avg_rating!=null?(Number(user.avg_rating)>0?`${user.avg_rating}★`:t('helperDashboard.noReviewsYet')):'—'}</p></Card>
            {SHOW_HELPER_EARNINGS && <Card><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-2">{t('dashboard.summary.netThisMonth')}</p><p className={`text-2xl font-bold ${(s?.finances?.net||0)>=0?'text-fg-emerald-muted':'text-fg-red-muted'}`}>{lifeAmount(s?.finances?.net)}</p><p className="text-xs text-[var(--color-text-faint)] mt-1">{t('dashboard.money.inOutSummary', { income: lifeAmount(s?.finances?.total_income), expenses: lifeAmount(s?.finances?.total_expenses) })}</p></Card>}
            <Card><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-2">{t('helperDashboard.activeBids')}</p><p className="text-2xl font-bold text-fg-blue-muted">{bidCount(activeBids.length)}</p><p className="text-xs text-[var(--color-text-faint)] mt-1">{bidCount(wonBids.length)} {t('helperDashboard.accepted')}</p></Card>
            {SHOW_LEGACY_HELPER_LIFE_TABS && <Card><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-2">{t('helperDashboard.goalsLabel')}</p><p className="text-2xl font-bold text-fg-purple-muted">{s?.goals?.avg_progress!=null?`${s.goals.avg_progress}%`:'—'}</p><p className="text-xs text-[var(--color-text-faint)] mt-1">{s?.goals?.active??'—'} {t('helperDashboard.inProgress')}</p></Card>}
          </div>

          {!showOnboarding&&(<>
            {/* Verification cards */}
            <div className="helper-overview-verification-grid grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
              {SHOW_HELPER_SUBSCRIPTIONS && <Card>
                <div className="flex items-center gap-2 mb-3">
                  <IcoDollar size={16} cls="text-fg-orange-muted" />
                  <span className="text-sm font-semibold">{t('helperDashboard.subscription')}</span>
                </div>
                {isProActive ? (
                  <>
                    <p className="text-lg font-bold text-fg-orange-muted mb-1">{t('common.pro')}</p>
                    <Tag text={t('helperDashboard.active')} color="green" />
                  </>
                ) : isTrialActive ? (
                  <>
                    <p className="text-lg font-bold text-fg-orange-muted mb-1">{t('common.pro')}</p>
                    <Tag
                      text={`${t('trial.active')} · ${trialDaysLeft} ${trialDaysLeft === 1 ? t('trial.dayLeft') : t('trial.daysLeft')}`}
                      color="purple"
                    />
                    <p className="text-xs text-[var(--color-text-faint)] my-2">
                      {t('helperDashboard.trialAccessNote')}
                    </p>
                  </>
                ) : selectedProNoPay ? (
                  <>
                    <p className="text-lg font-bold text-fg-orange-muted mb-1">{t('common.pro')}</p>
                    <Tag text={t('helperDashboard.paymentPending')} color="orange" />
                    <p className="text-xs text-[var(--color-text-faint)] my-2">
                      {t('helperDashboard.selectedProNoPay')}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-lg font-bold text-[var(--color-text-faint)] mb-1">{t('helperDashboard.free')}</p>
                    <p className="text-xs text-[var(--color-text-faint)]">
                      {t('helperDashboard.accountRecordsNote')}
                    </p>
                  </>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    to="/settings"
                    className="inline-flex items-center justify-center bg-action hover:bg-action-hover text-on-action text-xs font-semibold px-4 py-2 rounded-lg transition"
                  >
                    {t('nav.settings')}
                  </Link>
                </div>
              </Card>}
              {backgroundChecksAvailable && <Card>
                <div className="flex items-center gap-2 mb-3"><IcoShield size={16} cls="text-fg-orange-muted"/><span className="text-sm font-semibold">{t('helperDashboard.backgroundCheck')}</span></div>
                {!verification.backgroundCheckLoaded?<SectionLoadError compact onRetry={retryLoad}/>:verification.backgroundCheck?<Tag text={verification.backgroundCheck.status} color={verification.backgroundCheck.status==='passed'?'green':'orange'}/>
                :(<><p className="text-xs text-[var(--color-text-faint)] mb-3">{t('helperDashboard.bgCheckHint')} {t('helperDashboard.backgroundCheckAccessNote')}</p><button onClick={startBackgroundCheck} className="bg-action hover:bg-action-hover text-on-action text-xs font-semibold px-4 py-2 rounded-lg transition" data-track="ui.2144c8cfa1.4">{t('helperDashboard.startCheck')}</button></>)}
              </Card>}
              {/* Item 153: identity status, from the same derived source the
                  activation gate uses. Previously the dashboard fetched this
                  and never rendered it. */}
              <Card>
                <div className="flex items-center gap-2 mb-3"><IcoShield size={16} cls="text-fg-orange-muted"/><span className="text-sm font-semibold">{t('helperDashboard.identity')}</span></div>
                {!verification.identityLoaded ? (
                  <SectionLoadError compact onRetry={retryLoad}/>
                ) : verification.identityVerified ? (
                  <Tag text={t('helperDashboard.identityVerified')} color="green" />
                ) : (
                  <>
                    <p className="text-xs text-[var(--color-text-faint)] mb-3">{t('helperDashboard.identityPendingHint')}</p>
                    <Link to="/verify-identity" className="inline-flex items-center justify-center bg-action hover:bg-action-hover text-on-action text-xs font-semibold px-4 py-2 rounded-lg transition" data-track="ui.2144c8cfa1.7">{t('helperDashboard.verifyIdentity')}</Link>
                  </>
                )}
              </Card>
              </div>

            </>)}
          </div>)}

          {/* Nearby jobs stay with the availability controls on desktop. */}
          {tab==='pulse'&&<Card className="helper-dashboard-overview-area__jobs mb-6">
            <CardHeader icon={IcoZap} title={t('helperDashboard.jobsNearYou')} right={<Link to="/jobs" className="text-xs text-fg-orange-muted font-medium">{t('common.viewAll')} →</Link>}/>
            <HelperDiscoverySettings />
            {nearbyStatus==='loading'
              ? <p className="text-[var(--color-text-faint)] text-sm text-center py-6" role="status">{t('helperDashboard.nearbyLoading')}</p>
              : nearbyStatus==='location-unavailable'
              ? <div className="text-center py-6"><p className="text-[var(--color-text-faint)] text-sm">{t('helperDashboard.nearbyLocationUnavailable')}</p><button type="button" onClick={retryNearbyJobs} className="text-fg-orange-muted text-sm font-semibold mt-3" data-track="ui.2144c8cfa1.5">{t('helperDashboard.nearbyRetryLocation')}</button></div>
              : nearbyStatus==='error'
              ? <div className="text-center py-6" role="alert"><p className="text-[var(--color-text-faint)] text-sm">{t('helperDashboard.nearbyLoadFailed')}</p><button type="button" onClick={retryNearbyJobs} className="text-fg-orange-muted text-sm font-semibold mt-3" data-track="ui.2144c8cfa1.6">{t('helperDashboard.nearbyRetry')}</button></div>
              : nearbyStatus==='setup'
              ? <p className="text-[var(--color-text-faint)] text-sm text-center py-6">{t('helperDashboard.nearbySetup')}</p>
              : nearbyJobs.length===0
              ? <p className="text-[var(--color-text-faint)] text-sm text-center py-6">{t('helperDashboard.noNearbyJobs')} <Link to="/jobs" className="text-fg-orange-muted hover:text-[var(--color-primary)]">{t('helperDashboard.browseAllJobs')}</Link>.</p>
              : <div className="helper-dashboard-nearby-jobs__list space-y-2">{nearbyJobs.map(job=>(
                  <Link key={job.id} to={`/jobs/${job.id}`} className="flex items-center justify-between p-3 bg-[var(--color-surface-2)] rounded-xl hover:bg-[var(--color-surface-2)] transition group">
                    <div className="min-w-0 flex-1"><p className="text-[var(--color-text)] text-sm font-medium group-hover:text-fg-orange-muted transition truncate">{job.title}</p><p className="text-xs text-[var(--color-text-faint)] mt-0.5 truncate">{job.category_name||job.category}{job.location_city?` · ${job.location_city}`:''}{job.distance_miles?` · ${job.distance_miles} mi`:''}</p></div>
                    {(job.budget_min||job.budget_max)&&<span className="text-sm font-bold text-fg-emerald-muted">${job.budget_min||'?'}–${job.budget_max||'?'}</span>}
                  </Link>
                ))}</div>
            }
            {nearbyStatus==='ready'&&nearbyLocationSource==='profile'&&<p className="text-[var(--color-text-faint)] text-xs mt-3">{t('helperDashboard.nearbyUsingProfile', { city: user?.city })}</p>}
          </Card>}
          </div>

          {tab==='pulse'&&(<>

            {/* Community stats */}
            {SHOW_HELPER_COMMUNITY_PULSE && life.community && (
              <Card className="mb-6">
                <CardHeader icon={IcoUsers} title={t('dashboard.community.title')} right={<Link to="/jobs" className="text-xs text-fg-orange-muted font-medium">{t('dashboard.community.browseJobs')}</Link>}/>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="text-center p-3 bg-[var(--color-surface-2)] rounded-xl"><p className="text-xl font-bold text-fg-orange-muted">{life.community.jobs_this_week}</p><p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-1">{t('dashboard.community.jobsThisWeek')}</p></div>
                  <div className="text-center p-3 bg-[var(--color-surface-2)] rounded-xl"><p className="text-xl font-bold text-fg-emerald-muted">{life.community.open_jobs}</p><p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-1">{t('dashboard.community.openNow')}</p></div>
                  <div className="text-center p-3 bg-[var(--color-surface-2)] rounded-xl"><p className="text-xl font-bold text-fg-blue-muted">{life.community.active_helpers}</p><p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-1">{t('dashboard.community.activeHelpers')}</p></div>
                  <div className="text-center p-3 bg-[var(--color-surface-2)] rounded-xl"><p className="text-xl font-bold text-fg-purple-muted">{life.community.active_seekers}</p><p className="text-[10px] text-[var(--color-text-faint)] uppercase tracking-wider mt-1">{t('dashboard.community.seekersThisWeek')}</p></div>
                </div>
                {life.community.top_categories?.length > 0 && (
                  <div className="mt-4 flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-[var(--color-text-faint)]">{t('dashboard.community.trending')}</span>
                    {life.community.top_categories.slice(0,3).map((c,i) => <Tag key={i} text={`${c.category_name} (${c.job_count})`} color={['orange','green','blue'][i]}/>)}
                  </div>
                )}
              </Card>
            )}

            {/* Pro upgrade CTA */}
            {SHOW_HELPER_SUBSCRIPTIONS && !hasProAccess && (
              <div className="bg-gradient-to-r from-orange-500/10 via-orange-600/5 to-transparent border border-line-orange-500/55 rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div><div className="flex items-center gap-2 mb-1"><IcoZap size={18} cls="text-fg-orange-muted"/><h3 className="text-lg font-bold text-[var(--color-text)]">{t('helperDashboard.upgradeToPro')}</h3></div><p className="text-sm text-[var(--color-text-faint)]">{t('helperDashboard.upgradeProDesc')}</p></div>
              </div>
            )}
          </>)}

        {/* ═══════ EDIT PROFILE ═══════ */}
        {tab==='editprofile'&&<EditProfileTab />}

        {/* Unified availability card: status and weekly schedule. */}
        {tab==='availability' && (
          <section className="helper-availability-card" aria-labelledby="helper-availability-heading">
            <div className="helper-availability-card__header">
              <div>
                <p className="helper-availability-card__eyebrow">
                  {t('helperDashboard.availabilityTitle')}
                </p>
                <h2 id="helper-availability-heading">
                  {t('helperDashboard.availabilityHint')}
                </h2>
              </div>
            </div>

            <div className="helper-availability-card__rows">
              <div className="helper-availability-row">
                <div className="helper-availability-row__details">
                  <div className={`helper-availability-row__dot ${isListed ? 'helper-availability-row__dot--directory' : ''}`} />
                  <div>
                    <p className="helper-availability-row__status">
                      {isListed === null
                        ? t('helperDashboard.statusUnknown')
                        : isListed ? t('helperDashboard.online') : t('helperDashboard.offline')}
                    </p>
                    <p className="helper-availability-row__label">
                      {listingStatusError ? t('helperDashboard.statusCheckFailed') : t('helperDashboard.directoryStatus')}
                    </p>
                  </div>
                </div>
                <Btn
                  variant={isListed ? 'secondary' : 'primary'}
                  className="helper-availability-row__button"
                  onClick={() => (isListed === null ? loadListingStatus() : handleToggleListing(!isListed))}
                  disabled={listingLoading}
                >
                  {isListed === null ? t('common.retry') : isListed ? t('helperDashboard.goOffline') : t('helperDashboard.goOnline')}
                </Btn>
              </div>

              <div className="helper-availability-row">
                <div className="helper-availability-row__details">
                  <div className={`helper-availability-row__dot helper-availability-row__dot--live ${isLiveAvailable ? 'helper-availability-row__dot--active' : ''}`} />
                  <div>
                    <p className="helper-availability-row__status">
                      {isLiveAvailable === null
                        ? t('helperDashboard.statusUnknown')
                        : isLiveAvailable ? t('helperDashboard.liveNow') : t('helperDashboard.notLive')}
                    </p>
                    <p className="helper-availability-row__label">
                      {liveStatusError ? t('helperDashboard.statusCheckFailed') : t('helperDashboard.liveStatus')}
                    </p>
                  </div>
                </div>
                <Btn
                  variant={isLiveAvailable ? 'secondary' : 'primary'}
                  className="helper-availability-row__button"
                  onClick={() => (isLiveAvailable === null ? loadLiveStatus() : handleToggleLiveAvailability(!isLiveAvailable))}
                  disabled={liveAvailLoading}
                >
                  {isLiveAvailable === null ? t('common.retry') : isLiveAvailable ? t('helperDashboard.goOffline') : t('helperDashboard.goLive')}
                </Btn>
              </div>
            </div>
            <div className="helper-availability-card__schedule">
              <HelperAvailabilityEditor />
            </div>
          </section>
        )}
        {tab==='aiKnowledge'&& aiAvailable && user?.id && (
          <div className="max-w-4xl">
            <AIKnowledgeTab profileType="helper" profileId={user.id} />
          </div>
        )}

        {/* ═══════ EARNINGS ═══════ */}
        {tab==='earnings'&&(<>
          <HelperJobEarnings/>
          <Card className="mb-6">
            <CardHeader icon={IcoDollar} title={monthYearLabel()} right={<Btn onClick={()=>setShowExpenseModal(true)}>{t('dashboard.money.logTransaction')}</Btn>}/>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.income')}</p><p className="text-xl font-bold text-fg-emerald-muted">{formatMoney(life.expenseSummary?.total_income || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.expenses')}</p><p className="text-xl font-bold text-fg-red-muted">{formatMoney(life.expenseSummary?.total_expenses || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.net')}</p><p className={`text-xl font-bold ${(life.expenseSummary?.net||0)>=0?'text-fg-emerald-muted':'text-fg-red-muted'}`}>{formatMoney(life.expenseSummary?.net || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.savingsRate')}</p>
                {(life.expenseSummary?.total_income||0) > 0
                  ? <p className={`text-xl font-bold ${((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)>=20?'text-fg-emerald-muted':((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)>=0?'text-fg-yellow-muted':'text-fg-red-muted'}`}>{Math.round((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)}%</p>
                  : <p className="text-xl font-bold text-[var(--color-text-faint)]">-</p>
                }
              </div>
            </div>
          </Card>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader icon={IcoDollar} title={t('dashboard.money.recentTransactions')}/>
              {(life.expenses || []).length===0?<p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.money.noTransactions')}</p>
              :(<div className="space-y-1 max-h-80 overflow-y-auto">{(life.expenses || []).slice(0,15).map(e=>(
                <div key={e.id} className="flex items-center justify-between p-3 rounded-lg hover:bg-[var(--color-surface-2)] transition group">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-[var(--color-text)] truncate">{e.description||e.category}</p>
                    <p className="text-xs text-[var(--color-text-faint)] mt-0.5">
                      {e.category} · {new Date(e.occurred_at).toLocaleDateString()}
                      {e.is_recurring && e.frequency && e.frequency !== 'one_time' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-500/15 text-fg-orange-muted">{e.frequency.replace('_','-')}</span>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-sm font-bold ${e.type==='income'?'text-fg-emerald-muted':'text-fg-red-muted'}`}>{signedMoney(e.amount, e.type)}</span>
                    <button onClick={async()=>{await life.deleteExpense(e.id);life.fetchSummary();life.fetchExpenses();toast.success(t('helperDashboard.deleted'));}} className="opacity-0 group-hover:opacity-100 transition" data-track="ui.2144c8cfa1.8"><IcoTrash size={14} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button>
                  </div>
                </div>
              ))}</div>)}
            </Card>
            <Card>
              <CardHeader icon={IcoTarget} title={t('dashboard.money.budgets')} right={<Btn variant="secondary" onClick={()=>setShowBudgetModal(true)}>{t('dashboard.money.addBudget')}</Btn>}/>
              {(life.budgets || []).length===0?<p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.money.noBudgets')}</p>
              :(<div className="space-y-4">{(life.budgets || []).map(b=>{const spent=parseFloat(b.spent||0);const lim=parseFloat(b.monthly_limit);const pct=lim>0?(spent/lim)*100:0;const periodLabel=b.period&&b.period!=='monthly'?` /mo (${b.period.replace('_','-')})`:'/mo';return(<div key={b.id}><div className="flex justify-between text-sm mb-1"><span className="font-medium text-[var(--color-text)]">{b.category}</span><span className="text-[var(--color-text-faint)]">{formatMoney(spent, { maximumFractionDigits: 0 })} / {formatMoney(lim, { maximumFractionDigits: 0 })}{periodLabel}</span></div><ProgressBar pct={pct} color={pct>90?'bg-red-500':pct>70?'bg-yellow-500':'bg-emerald-500'}/></div>);})}</div>)}
            </Card>
          </div>
        </>)}

        {/* ═══════ QUOTES SENT TO CUSTOMERS ═══════ */}
        {tab==='quotes'&&(
          <div className="helper-dashboard-quotes">
            <QuoteHistoryPanel mode="provider" kind="helper" onOpenQuote={(quote) => {
              if (quote.conversation_id) navigate(`/helper/messages/${quote.conversation_id}`);
              else if (quote.guest_session_id) navigate(`/helper/messages/guest/${quote.guest_session_id}`);
              else if (quote.job_id) navigate(`/jobs/${quote.job_id}`);
            }} />
          </div>
        )}

        {/* ═══════ AFFILIATE CTA (earnings tab) ═══════ */}
        {tab==='earnings'&&LAUNCH_VISIBILITY.affiliateRewards&&(
          <Link to="/affiliate" className="block mb-4 bg-orange-500/10 border border-line-orange-500/55 rounded-2xl p-4 hover:bg-orange-500/15 transition group">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-fg-orange-muted font-semibold text-sm mb-0.5">{t('helperDashboard.affiliateTitle')}</p>
                <p className="text-[var(--color-text-faint)] text-xs">{t('helperDashboard.affiliateDescription')}</p>
              </div>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 text-fg-orange-muted group-hover:translate-x-0.5 transition-transform"><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></svg>
            </div>
          </Link>
        )}

        {/* ═══════ MONEY ═══════ */}
        {tab==='money'&&(<>
          {(life.sectionErrors.expenses || life.sectionErrors.budgets || life.sectionErrors.goals) && (
            <div className="mb-4"><SectionLoadError onRetry={() => { life.fetchExpenses(); life.fetchBudgets(); life.fetchGoals(); }} /></div>
          )}
          {/* Monthly summary */}
          <Card className="mb-6">
            <CardHeader icon={IcoDollar} title={monthYearLabel()} right={<Btn onClick={()=>setShowExpenseModal(true)}>{t('dashboard.money.logTransaction')}</Btn>}/>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.income')}</p><p className="text-xl font-bold text-fg-emerald-muted">{formatMoney(life.expenseSummary?.total_income || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.expenses')}</p><p className="text-xl font-bold text-fg-red-muted">{formatMoney(life.expenseSummary?.total_expenses || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.net')}</p><p className={`text-xl font-bold ${(life.expenseSummary?.net||0)>=0?'text-fg-emerald-muted':'text-fg-red-muted'}`}>{formatMoney(life.expenseSummary?.net || 0)}</p></div>
              <div><p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] font-semibold mb-1">{t('dashboard.money.savingsRate')}</p>
                {(life.expenseSummary?.total_income||0)>0
                  ?<p className={`text-xl font-bold ${((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)>=20?'text-fg-emerald-muted':((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)>=0?'text-fg-yellow-muted':'text-fg-red-muted'}`}>{Math.round((life.expenseSummary?.net||0)/(life.expenseSummary?.total_income||1)*100)}%</p>
                  :<p className="text-xl font-bold text-[var(--color-text-faint)]">-</p>
                }
              </div>
            </div>
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
            {/* Recent transactions */}
            <Card>
              <CardHeader icon={IcoDollar} title={t('dashboard.money.recentTransactions')}/>
              {life.expenses.length===0?(
                <p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.money.noTransactions')}</p>
              ):(
                <div className="space-y-1 max-h-80 overflow-y-auto">
                  {(life.expenses || []).slice(0,15).map(e=>(
                    <div key={e.id} className="flex items-center justify-between p-3 rounded-lg hover:bg-[var(--color-surface-2)] transition group">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-[var(--color-text)] truncate">{e.description||e.category}</p>
                        <p className="text-xs text-[var(--color-text-faint)] mt-0.5">
                          {e.category} · {new Date(e.occurred_at).toLocaleDateString()}
                          {e.is_recurring&&e.frequency&&e.frequency!=='one_time'&&(
                            <span className="ml-1.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-500/15 text-fg-orange-muted">{e.frequency.replace('_','-')}</span>
                          )}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-sm font-bold ${e.type==='income'?'text-fg-emerald-muted':'text-fg-red-muted'}`}>{signedMoney(e.amount, e.type)}</span>
                        <button onClick={async()=>{await life.deleteExpense(e.id);life.fetchSummary();life.fetchExpenses();toast.success(t('helperDashboard.deleted'));}} className="opacity-0 group-hover:opacity-100 transition" data-track="ui.2144c8cfa1.9"><IcoTrash size={14} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Budgets */}
            <Card>
              <CardHeader icon={IcoTarget} title={t('dashboard.money.budgets')} right={<Btn variant="secondary" onClick={()=>setShowBudgetModal(true)}>{t('dashboard.money.addBudget')}</Btn>}/>
              {(life.budgets || []).length===0?(
                <p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.money.noBudgets')}</p>
              ):(
                <div className="space-y-4">
                  {(life.budgets || []).map(b=>{
                    const spent=parseFloat(b.spent||0);
                    const limit=parseFloat(b.monthly_limit);
                    const pct=limit>0?(spent/limit)*100:0;
                    const periodLabel=b.period&&b.period!=='monthly'?` /mo (${b.period.replace('_','-')})`:'/mo';
                    return(
                      <div key={b.id}>
                        <div className="flex justify-between text-sm mb-1">
                          <span className="font-medium text-[var(--color-text)]">{b.category}</span>
                          <span className="text-[var(--color-text-faint)]">{formatMoney(spent, { maximumFractionDigits: 0 })} / {formatMoney(limit, { maximumFractionDigits: 0 })}{periodLabel}</span>
                        </div>
                        <ProgressBar pct={pct} color={pct>90?'bg-red-500':pct>70?'bg-yellow-500':'bg-emerald-500'}/>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* Sinking funds */}
          <Card className="mb-6">
            <CardHeader icon={IcoClock} title={t('dashboard.money.sinkingFunds')} />
            {sectionErrors.plannedNeeds && (
              <div className="mb-3"><SectionLoadError onRetry={fetchPlannedNeeds} /></div>
            )}
            {moneyPlannedNeeds.length===0 && !sectionErrors.plannedNeeds?(
              <div className="flex items-center justify-between p-3 bg-[var(--color-surface-2)] rounded-xl">
                <p className="text-sm text-[var(--color-text-faint)]">{t('dashboard.plannedNeeds.noPlannedNeeds')}</p>
              </div>
            ):(
              <div className="space-y-4">
                {moneyPlannedNeeds.slice(0,5).map(pn=>{
                  const cost=parseFloat(pn.estimated_cost||0);
                  const saved=parseFloat(pn.reserved_amount||0);
                  const pct=cost>0?Math.min(100,(saved/cost)*100):0;
                  const perMonth=parseFloat(pn.sinking_fund_per_month||0);
                  return(
                    <div key={pn.id}>
                      <div className="flex justify-between items-center text-sm mb-1">
                        <span className="font-medium text-[var(--color-text)]">{pn.title||pn.category}</span>
                        <div className="flex items-center gap-3">
                          {perMonth>0&&<span className="text-[10px] text-fg-purple-muted">{formatMoney(perMonth, { maximumFractionDigits: 0 })}/mo needed</span>}
                          <span className="text-[var(--color-text-faint)] text-xs">{formatMoney(saved, { maximumFractionDigits: 0 })} / {formatMoney(cost, { maximumFractionDigits: 0 })}</span>
                        </div>
                      </div>
                      <ProgressBar pct={pct} color={pct>=100?'bg-emerald-500':pct>=50?'bg-blue-500':'bg-orange-500'}/>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>)}

        {/* ═══════ HOME ═══════ */}
        {tab==='home'&&(<>
          {/* My Properties */}
          <Card className="mb-5">
            <CardHeader icon={IcoHome} title={t('dashboard.home.myProperties')}
              right={<span className="text-[10px] text-[var(--color-text-faint)]">{t('helperDashboard.censusSources')}</span>}/>

            <div className="flex gap-2 mb-3">
              <input
                type="text"
                placeholder={t('dashboard.home.addrPlaceholder')}
                value={homeAddrInput}
                onChange={e=>{setHomeAddrInput(e.target.value);setHomeLookup(null);setHomeLookupError('');}}
                onKeyDown={e=>e.key==='Enter'&&!homeLookupLoading&&homeAddrInput.length>5&&lookupHomeAddress()}
                className="flex-1 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"
              />
              <button onClick={lookupHomeAddress}
                disabled={homeLookupLoading||homeAddrInput.trim().length<5}
                className="bg-action hover:bg-action-hover disabled:opacity-85 text-on-action text-sm font-semibold px-4 py-2 rounded-lg transition whitespace-nowrap" data-track="ui.2144c8cfa1.10">
                {homeLookupLoading?t('dashboard.home.lookingUp'):t('dashboard.home.lookUp')}
              </button>
            </div>

            {homeLookupError&&<p className="text-xs text-fg-red-muted mb-2">{homeLookupError}</p>}

            {homeLookup&&(
              <div className="bg-[var(--color-surface-2)] border border-line-orange-500/65 rounded-xl p-3 mb-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--color-text)] leading-tight">{homeLookup.matchedAddress}</p>
                  <span className="text-[10px] text-fg-orange-muted bg-orange-500/10 px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0">{t('dashboard.home.censusVerified')}</span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--color-text-faint)]">
                  {homeLookup.building?.yearBuilt  &&<span>🏠 Built {homeLookup.building.yearBuilt}</span>}
                  {homeLookup.building?.levels      &&<span>📐 {homeLookup.building.levels} {parseInt(homeLookup.building.levels)===1?'story':'stories'}</span>}
                  {homeLookup.building?.roofShape   &&<span>🔺 {homeLookup.building.roofShape} roof</span>}
                  {homeLookup.building?.buildingType&&<span>🏗️ {homeLookup.building.buildingType}</span>}
                  {homeLookup.flood&&(
                    <span className={homeLookup.flood.zone&&['A','AE','V','VE','AH','AO'].includes(homeLookup.flood.zone)?'text-fg-red-muted font-semibold':'text-fg-emerald-muted'}>
                      💧 {homeLookup.flood.label || t('dashboard.home.floodZone', { zone: homeLookup.flood.zone })}
                    </span>
                  )}
                  {!homeLookup.building&&!homeLookup.flood&&(
                    <span className="text-[var(--color-text-faint)]">{t('dashboard.home.noOsmData')}</span>
                  )}
                </div>
                <div className="flex gap-2 pt-1">
                  <input type="text" placeholder={t('dashboard.home.nicknamePlaceholder')}
                    value={homeNickname} maxLength={80}
                    onChange={e=>setHomeNickname(e.target.value)}
                    className="flex-1 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-3 py-1.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                  <button onClick={addHome} disabled={homeAdding}
                    className="bg-action hover:bg-action-hover disabled:opacity-85 text-on-action text-sm font-semibold px-4 py-1.5 rounded-lg transition whitespace-nowrap" data-track="ui.2144c8cfa1.11">
                    {homeAdding?t('dashboard.carCare.saving'):t('dashboard.home.saveProperty')}
                  </button>
                </div>
              </div>
            )}

            {sectionErrors.homes && (
              <div className="mb-3"><SectionLoadError onRetry={() => getLifeSnapshot(user?.id, '/house/my').then(r => { setHomes(r.data || []); setHomesLoaded(true); clearSectionError('homes'); }).catch(() => markSectionError('homes'))} /></div>
            )}
            {homes.length===0 && !sectionErrors.homes?(
              <p className="text-xs text-[var(--color-text-faint)] text-center py-2">{t('dashboard.home.noProperties')}</p>
            ):(
              <div className="flex flex-wrap gap-2">
                {homes.map(h=>(
                  <div key={h.id} className="flex items-center gap-2 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-xl px-3 py-2 max-w-full">
                    <IcoHome size={13} cls="text-fg-orange-muted flex-shrink-0"/>
                    <div className="leading-tight min-w-0">
                      <span className="text-sm text-[var(--color-text)] font-medium truncate block">{h.nickname||h.address}</span>
                      {h.nickname&&<span className="text-[10px] text-[var(--color-text-faint)] truncate block">{h.address}</span>}
                      <div className="flex gap-2 flex-wrap">
                        {h.year_built&&<span className="text-[10px] text-fg-orange-muted">{h.year_built}</span>}
                        {h.flood_zone&&<span className={`text-[10px] ${['A','AE','V','VE'].includes(h.flood_zone)?'text-fg-red-muted':'text-fg-emerald-muted'}`}>Zone {h.flood_zone}</span>}
                        {h.osm_building_levels&&<span className="text-[10px] text-[var(--color-text-faint)]">{h.osm_building_levels}fl</span>}
                      </div>
                    </div>
                    <button onClick={()=>setHomeDeleteTarget(h)} className="text-[var(--color-text-faint)] hover:text-fg-red-muted transition ml-1 flex-shrink-0" data-track="ui.2144c8cfa1.12"><IcoX size={12}/></button>
                  </div>
                ))}
              </div>
            )}

            {homeDeleteTarget&&(
              <div className="mt-3 p-3 bg-red-500/10 border border-line-red-500/55 rounded-xl flex items-center justify-between gap-3">
                <p className="text-sm text-fg-red">{t('dashboard.home.removeConfirm', { name: homeDeleteTarget.nickname||homeDeleteTarget.address })}</p>
                <div className="flex gap-2">
                  <button onClick={()=>setHomeDeleteTarget(null)} className="text-xs text-[var(--color-text-faint)] hover:text-[var(--color-text)] transition px-2 py-1 rounded-lg" data-track="ui.2144c8cfa1.13">{t('common.cancel')}</button>
                  <button onClick={()=>deleteHome(homeDeleteTarget.id)} className="text-xs bg-solid-red hover:bg-solid-red-hover text-on-solid px-3 py-1 rounded-lg transition" data-track="ui.2144c8cfa1.14">{t('common.remove')}</button>
                </div>
              </div>
            )}
          </Card>

          {/* Stats bar */}
          <div className="grid grid-cols-3 gap-3 mb-5">
            <Card className="!p-3 text-center">
              <p className={`text-2xl font-bold ${(s?.home?.overdue||0)>0?'text-fg-red-muted':'text-fg-emerald-muted'}`}>{s?.home?.overdue||0}</p>
              <p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] mt-0.5">{t('common.overdue')}</p>
            </Card>
            <Card className="!p-3 text-center">
              <p className="text-2xl font-bold text-fg-orange-muted">{s?.home?.due_this_week||0}</p>
              <p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] mt-0.5">{t('dashboard.summary.dueThisWeek_one', { count: '' }).trim()}</p>
            </Card>
            <Card className="!p-3 text-center">
              <p className="text-2xl font-bold text-[var(--color-text-muted)]">{s?.home?.total_pending||0}</p>
              <p className="text-[10px] uppercase tracking-widest text-[var(--color-text-faint)] mt-0.5">{t('dashboard.summary.totalPending')}</p>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
            {/* Home maintenance tasks */}
            <Card>
              <CardHeader icon={IcoHome} title={t('dashboard.home.maintenance')} right={<Btn onClick={()=>setShowHomeTaskModal(true)}>{t('dashboard.home.addTask')}</Btn>}/>
              {(life.homeTasks || []).length===0?(
                <p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.home.noTasks')}</p>
              ):(
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {(life.homeTasks || []).map(task=>{
                    const overdue=task.due_date&&new Date(task.due_date)<new Date()&&!task.is_completed;
                    return(
                      <div key={task.id} className={`flex items-center gap-3 p-3 rounded-xl border transition ${task.is_completed?'opacity-40 border-[var(--color-border)]':overdue?'border-line-red-500/65 bg-red-500/5':'border-[var(--color-border)] hover:border-[var(--color-border)]'}`}>
                        <button onClick={()=>toggleHomeTask(task)} className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border transition ${task.is_completed?'bg-emerald-500 border-line-emerald-500':'border-[var(--color-border)] hover:border-line-orange-500'}`} data-track="ui.2144c8cfa1.15">
                          {task.is_completed&&<IcoCheck size={12} cls="text-gray-950"/>}
                        </button>
                        <div className="flex-1 min-w-0">
                          <p className={`text-sm font-medium ${task.is_completed?'line-through text-[var(--color-text-faint)]':'text-[var(--color-text)]'}`}>{task.title}</p>
                          <p className={`text-xs mt-0.5 ${overdue?'text-fg-red-muted':'text-[var(--color-text-faint)]'}`}>
                            {task.due_date?(overdue?'Overdue · ':'')+new Date(task.due_date).toLocaleDateString():'No due date'}
                            {task.recurrence_days?` · Every ${task.recurrence_days}d`:''}
                            {task.home_name?` · ${task.home_name}`:''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <IcoWrench size={13} cls="text-[var(--color-text-faint)]"/>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Saved helpers */}
            <Card>
              <CardHeader icon={IcoUsers} title={t('dashboard.home.savedHelpers')} right={<Link to="/helpers" className="text-xs text-fg-orange-muted font-medium">{t('helperDashboard.browseCTA')}</Link>}/>
              {(life.savedHelpers || []).length===0?(
                <p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.home.noSavedHelpers')}</p>
              ):(
                <div className="space-y-2">
                  {(life.savedHelpers || []).map(h=>(
                    <div key={h.id} className="flex items-center gap-3 p-3 bg-[var(--color-surface-2)] rounded-xl group">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-orange-500/30 to-purple-500/30 flex items-center justify-center font-bold text-sm flex-shrink-0">{(h.first_name||'?')[0]}</div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-[var(--color-text)]">{h.display_name || h.first_name}</p>
                        <p className="text-xs text-[var(--color-text-faint)] truncate">{h.categories || t('dashboard.home.savedHelperFallback')} · {h.avg_rating?`${h.avg_rating}★`:t('dashboard.home.newHelper')} · {h.completed_jobs||0} {t('dashboard.home.jobsLabel')}</p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <Link to={`/helpers/${h.helper_id}`} className="text-xs text-fg-orange-muted font-medium">View</Link>
                        <button onClick={async()=>{await life.removeSavedHelper(h.id);toast.success(t('helperDashboard.removed'));}} className="opacity-0 group-hover:opacity-100 transition" data-track="ui.2144c8cfa1.16"><IcoTrash size={13} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>)}

        {/* ═══════ GOALS ═══════ */}
        {tab==='goals'&&(<>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader icon={IcoTarget} title={t('dashboard.goals.title')} right={<Btn onClick={()=>setShowGoalModal(true)}>{t('dashboard.goals.newGoal')}</Btn>}/>
              {(life.goals || []).length===0?<p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.goals.noGoals')}</p>
              :(<div className="space-y-4 max-h-96 overflow-y-auto">{(life.goals || []).map(g=>{const pct=g.target_value>0?Math.min((parseFloat(g.current_value)/parseFloat(g.target_value))*100,100):0;return(
                <div key={g.id} className={`p-4 border rounded-xl ${g.is_completed?'border-line-emerald-500/65 bg-emerald-500/5 opacity-60':'border-[var(--color-border)]'}`}>
                  <div className="flex items-center gap-2 mb-2"><span className="text-lg">{g.icon||'🎯'}</span><span className="font-semibold text-sm text-[var(--color-text)] flex-1">{g.title}</span>{g.is_completed?<Tag text="Done" color="green"/>:<span className="text-sm font-bold text-fg-orange-muted">{Math.round(pct)}%</span>}</div>
                  {g.target_value>0&&!g.is_completed&&(<><ProgressBar pct={pct} color="bg-orange-500"/><div className="flex justify-between items-center mt-2"><span className="text-xs text-[var(--color-text-faint)]">${formatNumber(parseFloat(g.current_value), { maximumFractionDigits: 0 })} of ${formatNumber(parseFloat(g.target_value), { maximumFractionDigits: 0 })}</span>
                    {/* Uses proper modal instead of window.prompt */}
                    <button onClick={()=>{setUpdatingGoal(g);setGoalUpdateValue(g.current_value||'');setShowGoalUpdateModal(true);}} className="text-[10px] text-fg-orange-muted font-semibold" data-track="ui.2144c8cfa1.17">{t('dashboard.goals.updateProgress')}</button>
                  </div></>)}
                </div>
              );})}</div>)}
            </Card>
            <Card>
              <CardHeader icon={IcoCheck} title={t('dashboard.goals.checklist')} right={<Btn onClick={()=>setShowChecklistModal(true)}>{t('common.add')}</Btn>}/>
              <p className="text-xs text-[var(--color-text-faint)] mb-3">{t('dashboard.goals.completedOf', { completed: (life.checklist || []).filter(i=>i.is_completed).length, total: (life.checklist || []).length })}</p>
              {(life.checklist || []).length===0?<p className="text-[var(--color-text-faint)] text-sm text-center py-8">{t('dashboard.goals.noChecklist')}</p>
              :(<div className="space-y-1.5 max-h-96 overflow-y-auto">{(life.checklist || []).map(item=>(
                <div key={item.id} className="flex items-center gap-3 p-3 rounded-lg hover:bg-[var(--color-surface-2)] transition group">
                  <button onClick={()=>toggleChecklist(item)} className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border transition ${item.is_completed?'bg-emerald-500 border-line-emerald-500':'border-[var(--color-border)] hover:border-line-orange-500'}`} data-track="ui.2144c8cfa1.18">{item.is_completed&&<IcoCheck size={12} cls="text-gray-950"/>}</button>
                  <div className="flex-1 min-w-0"><p className={`text-sm ${item.is_completed?'line-through text-[var(--color-text-faint)]':'text-[var(--color-text)]'}`}>{item.title}</p>{item.due_date&&<p className={`text-xs mt-0.5 ${new Date(item.due_date)<new Date()&&!item.is_completed?'text-fg-red-muted':'text-[var(--color-text-faint)]'}`}>{new Date(item.due_date).toLocaleDateString()}</p>}</div>
                  <button onClick={async()=>{await life.deleteChecklistItem(item.id);life.fetchSummary();toast.success(t('helperDashboard.removed'));}} className="opacity-0 group-hover:opacity-100 transition" data-track="ui.2144c8cfa1.19"><IcoTrash size={14} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button>
                </div>
              ))}</div>)}
            </Card>
          </div>
        </>)}

        {/* ═══════ PERSONAL CARE ═══════ */}
        {tab==='personalcare'&&(
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div><h3 className="font-semibold text-[var(--color-text)] text-lg">{t('dashboard.personalCare.title')}</h3><p className="text-xs text-[var(--color-text-faint)] mt-0.5">{t('helperDashboard.personalCareDesc')}</p></div>
              <Btn onClick={()=>setShowPcModal(true)}>{t('dashboard.personalCare.addAppointment')}</Btn>
            </div>
            {/* Quick-add templates */}
            <div>
              <p className="text-xs text-[var(--color-text-faint)] mb-2">{t('dashboard.personalCare.quickAdd')}:</p>
              <div className="flex gap-2 flex-wrap">
                {[
                  {title:'Annual Physical',     category:'Medical',       urgency:'medium', recurrence_days:365},
                  {title:'Dentist Checkup',     category:'Dental',        urgency:'medium', recurrence_days:180},
                  {title:'Eye Exam',            category:'Vision',        urgency:'low',    recurrence_days:365},
                  {title:'Haircut',             category:'Grooming',      urgency:'low',    recurrence_days:30},
                  {title:'Prescription Refill', category:'Pharmacy',      urgency:'high',   recurrence_days:30},
                ].map((t,i)=>(
                  <button key={i} onClick={()=>quickAddPcTask(t)} className="text-xs bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-muted)] px-3 py-1.5 rounded-lg transition border border-[var(--color-border)] hover:border-line-orange-500/75" data-track="ui.2144c8cfa1.20">+ {t.title}</button>
                ))}
              </div>
            </div>
            {sectionErrors.personalCare && (
              <div className="mb-3"><SectionLoadError onRetry={fetchPersonalCareTasks} /></div>
            )}
            {pcLoading?<div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-line-orange-500/55 border-t-orange-500 rounded-full animate-spin"/></div>
            :personalCareTasks.length===0 && !sectionErrors.personalCare?<Card className="p-12 text-center"><IcoHeart size={36} cls="text-[var(--color-text-faint)] mx-auto mb-4"/><p className="text-[var(--color-text-faint)]">{t('dashboard.personalCare.noAppointments')}</p></Card>
            :<div className="space-y-2">{personalCareTasks.map(task=>{const overdue=task.due_date&&new Date(task.due_date)<new Date()&&!task.is_completed;return(
              <div key={task.id} className={`flex items-center gap-3 p-4 border rounded-2xl transition ${overdue?'border-line-red-500/65 bg-red-500/5':'border-[var(--color-border)] hover:border-[var(--color-border)]'}`}>
                <button onClick={()=>togglePcTask(task)} className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border transition ${task.is_completed?'bg-emerald-500 border-line-emerald-500':'border-[var(--color-border)] hover:border-line-orange-500'}`} data-track="ui.2144c8cfa1.21">{task.is_completed&&<IcoCheck size={12} cls="text-gray-950"/>}</button>
                <div className="flex-1 min-w-0"><p className={`text-sm font-medium ${task.is_completed?'line-through text-[var(--color-text-faint)]':'text-[var(--color-text)]'}`}>{task.title}</p><p className={`text-xs mt-0.5 ${overdue?'text-fg-red-muted':'text-[var(--color-text-faint)]'}`}>{task.description}{task.due_date?` · ${overdue?'Overdue · ':''}${new Date(task.due_date).toLocaleDateString()}`:''}{task.recurrence_days?` · Every ${task.recurrence_days}d`:''}{task.estimated_cost?` · ${formatMoney(parseFloat(task.estimated_cost), { maximumFractionDigits: 0 })} est.`:''}{task.home_name?` · ${task.home_name}`:''}</p></div>
                <div className="flex items-center gap-2"><Tag text={task.urgency} color={task.urgency==='high'?'red':task.urgency==='medium'?'orange':'gray'}/><button onClick={()=>deletePcTask(task.id)} className="opacity-0 hover:opacity-100 transition" data-track="ui.2144c8cfa1.22"><IcoTrash size={14} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button></div>
              </div>
            );})}</div>}
          </div>
        )}

        {/* ═══════ CAR CARE ═══════ */}
        {tab==='carcare'&&(
          <div className="space-y-6">
            {(sectionErrors.carCare || sectionErrors.garage || sectionErrors.lookup) && (
              <SectionLoadError onRetry={() => { fetchCarCareTasks(); fetchGarage(); loadMakesForGarage(); }} />
            )}
            {/* My Garage */}
            <Card>
              <CardHeader icon={IcoCar} title={t('dashboard.carCare.myGarage')} right={<span className="text-[10px] text-[var(--color-text-faint)]">{t('dashboard.carCare.nhtsaData')}</span>}/>
              <div className="flex gap-2 mb-4">
                {['search','vin'].map(m=><button key={m} onClick={()=>setGarageMode(m)} className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition ${garageMode===m?'bg-action text-on-action':'bg-[var(--color-surface-2)] text-[var(--color-text-faint)] hover:text-[var(--color-text)]'}`} data-track="ui.2144c8cfa1.23">{m==='search'?t('dashboard.carCare.garageModeSummary'):t('dashboard.carCare.garageModeVin')}</button>)}
              </div>
              {garageMode==='search'?(
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="relative">
                      <input placeholder={t('dashboard.carCare.makePlaceholder')} value={garageForm.makeSearch}
                        onFocus={()=>loadMakesForGarage()}
                        onChange={e=>{setGarageForm(p=>({...p,makeSearch:e.target.value,selectedMake:null}));setShowMakeDD(true);}}
                        className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                      {showMakeDD && garageForm.makeSearch && allMakes.filter(m=>m.name.toLowerCase().includes(garageForm.makeSearch.toLowerCase())).length>0&&(
                        <div className="absolute z-10 mt-1 w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                          {allMakes.filter(m=>m.name.toLowerCase().includes(garageForm.makeSearch.toLowerCase())).slice(0,8).map(m=>(
                            <button key={m.id} type="button" onClick={()=>{setGarageForm(p=>({...p,makeSearch:m.name,selectedMake:m,modelSearch:'',selectedModel:null}));setShowMakeDD(false);loadModelsForGarage(m.name);}} className="w-full text-left px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-3)] transition" data-track="ui.2144c8cfa1.24">{m.name}</button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="relative">
                      <input placeholder={t('dashboard.carCare.modelPlaceholder')} value={garageForm.modelSearch} disabled={!garageForm.selectedMake}
                        onChange={e=>{setGarageForm(p=>({...p,modelSearch:e.target.value,selectedModel:null}));setShowModelDD(true);}}
                        className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition disabled:opacity-85"/>
                      {showModelDD && garageForm.modelSearch && garageModels.filter(m=>m.modelName.toLowerCase().includes(garageForm.modelSearch.toLowerCase())).length>0&&(
                        <div className="absolute z-10 mt-1 w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                          {garageModels.filter(m=>m.modelName.toLowerCase().includes(garageForm.modelSearch.toLowerCase())).slice(0,8).map(m=>(
                            <button key={m.modelId} type="button" onClick={()=>{setGarageForm(p=>({...p,modelSearch:m.modelName,selectedModel:m}));setShowModelDD(false);}} className="w-full text-left px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-3)] transition" data-track="ui.2144c8cfa1.25">{m.modelName}</button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <input type="number" placeholder={t('dashboard.carCare.yearOptional')} min="1900" max={new Date().getFullYear()+1} value={garageForm.year} onChange={e=>setGarageForm(p=>({...p,year:e.target.value}))} className="bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                    <input placeholder={t('dashboard.carCare.nickname')} value={garageForm.nickname} onChange={e=>setGarageForm(p=>({...p,nickname:e.target.value}))} className="bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                    <button onClick={addToGarage} disabled={!garageForm.selectedMake||!garageForm.selectedModel||garageAdding} className="bg-action hover:bg-action-hover disabled:opacity-85 text-on-action text-sm font-semibold px-4 py-2 rounded-lg transition" data-track="ui.2144c8cfa1.26">{garageAdding?t('dashboard.carCare.adding'):t('dashboard.carCare.addToGarageShort')}</button>
                  </div>
                </div>
              ):(
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <input placeholder={t('dashboard.carCare.vinPlaceholder')} value={vinInput} onChange={e=>setVinInput(e.target.value)} maxLength={17} className="flex-1 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                    <button onClick={decodeVin} disabled={vinDecoding||vinInput.trim().length!==17} className="bg-action hover:bg-action-hover disabled:opacity-85 text-on-action text-sm font-semibold px-4 py-2 rounded-lg transition whitespace-nowrap" data-track="ui.2144c8cfa1.27">{vinDecoding?t('dashboard.carCare.decoding'):t('dashboard.carCare.decode')}</button>
                  </div>
                  {vinError&&<p className="text-xs text-fg-red-muted">{vinError}</p>}
                  {vinResult&&(
                    <div className="bg-[var(--color-surface-2)] border border-line-orange-500/65 rounded-xl p-3 space-y-2">
                      <p className="text-sm font-semibold text-[var(--color-text)]">{vinResult.year} {vinResult.make} {vinResult.model}</p>
                      <div className="flex gap-2">
                        <input placeholder={t('dashboard.carCare.nickname')} value={garageForm.nickname} onChange={e=>setGarageForm(p=>({...p,nickname:e.target.value}))} className="flex-1 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-lg px-3 py-1.5 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"/>
                        <button onClick={addVinVehicle} disabled={garageAdding} className="bg-action hover:bg-action-hover disabled:opacity-85 text-on-action text-sm font-semibold px-4 py-1.5 rounded-lg transition whitespace-nowrap" data-track="ui.2144c8cfa1.28">{garageAdding?t('dashboard.carCare.adding'):t('dashboard.carCare.addVinSave')}</button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {garage.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {garage.map(v=>(
                    <div key={v.id} className="flex items-center gap-2 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-xl px-3 py-2">
                      <IcoCar size={13} cls="text-fg-orange-muted flex-shrink-0"/>
                      <div className="leading-tight min-w-0">
                        <span className="text-sm text-[var(--color-text)] font-medium truncate block">{v.nickname||`${v.make_name} ${v.model_name}`}</span>
                        {v.nickname&&<span className="text-[10px] text-[var(--color-text-faint)]">{v.make_name} {v.model_name}{v.year?` · ${v.year}`:''}</span>}
                      </div>
                      <button onClick={()=>setGarageDeleteTarget(v)} className="text-[var(--color-text-faint)] hover:text-fg-red-muted transition ml-1" data-track="ui.2144c8cfa1.29"><IcoX size={12}/></button>
                    </div>
                  ))}
                </div>
              )}
              {garageDeleteTarget&&(
                <div className="mt-3 p-3 bg-red-500/10 border border-line-red-500/55 rounded-xl flex items-center justify-between gap-3">
                  <p className="text-sm text-fg-red">{t('dashboard.carCare.removeConfirm',{name:garageDeleteTarget.nickname||`${garageDeleteTarget.make_name} ${garageDeleteTarget.model_name}`})}</p>
                  <div className="flex gap-2">
                    <button onClick={()=>setGarageDeleteTarget(null)} className="text-xs text-[var(--color-text-faint)] hover:text-[var(--color-text)] px-2 py-1 rounded-lg transition" data-track="ui.2144c8cfa1.30">{t('dashboard.carCare.keepIt')}</button>
                    <button onClick={()=>deleteFromGarage(garageDeleteTarget.id)} className="text-xs bg-solid-red hover:bg-solid-red-hover text-on-solid px-3 py-1 rounded-lg transition" data-track="ui.2144c8cfa1.31">{t('dashboard.carCare.removeBtn')}</button>
                  </div>
                </div>
              )}
            </Card>

            {/* Car Care Tasks */}
            <div className="flex items-center justify-between">
              <div><h3 className="font-semibold text-[var(--color-text)] text-lg">{t('dashboard.carCare.scheduleTitle')}</h3><p className="text-xs text-[var(--color-text-faint)] mt-0.5">{t('dashboard.carCare.scheduleSub')}</p></div>
              <Btn onClick={()=>setShowCcModal(true)}>{t('helperDashboard.addServiceBtn')}</Btn>
            </div>
            <div>
              <p className="text-xs text-[var(--color-text-faint)] mb-2">{t('dashboard.carCare.quickAddLabel')}</p>
              <div className="flex gap-2 flex-wrap">
                {[
                  {title:'Oil Change',       category:'Oil Change',  urgency:'medium', recurrence_days:90},
                  {title:'Tire Rotation',    category:'Tires',       urgency:'low',    recurrence_days:180},
                  {title:'State Inspection', category:'Inspection',  urgency:'medium', recurrence_days:365},
                  {title:'Car Wash',         category:'Detailing',   urgency:'low',    recurrence_days:14},
                ].map((t,i)=>(
                  <button key={i} onClick={()=>quickAddCcTask(t)} className="text-xs bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text-muted)] px-3 py-1.5 rounded-lg transition border border-[var(--color-border)] hover:border-line-orange-500/75" data-track="ui.2144c8cfa1.32">+ {t.title}</button>
                ))}
              </div>
            </div>
            {ccLoading?<div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-line-orange-500/55 border-t-orange-500 rounded-full animate-spin"/></div>
            :carCareTasks.length===0 && !sectionErrors.carCare?<Card className="p-12 text-center"><IcoCar size={36} cls="text-[var(--color-text-faint)] mx-auto mb-4"/><p className="text-[var(--color-text-faint)]">{t('dashboard.carCare.noTasksYet')}</p></Card>
            :<div className="space-y-2">{carCareTasks.map(task=>{const overdue=task.due_date&&new Date(task.due_date)<new Date()&&!task.is_completed;return(
              <div key={task.id} className={`flex items-center gap-3 p-4 border rounded-2xl transition ${overdue?'border-line-red-500/65 bg-red-500/5':'border-[var(--color-border)] hover:border-[var(--color-border)]'}`}>
                <button onClick={()=>toggleCcTask(task)} className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 border transition ${task.is_completed?'bg-emerald-500 border-line-emerald-500':'border-[var(--color-border)] hover:border-line-orange-500'}`} data-track="ui.2144c8cfa1.33">{task.is_completed&&<IcoCheck size={12} cls="text-gray-950"/>}</button>
                <div className="flex-1 min-w-0"><p className={`text-sm font-medium ${task.is_completed?'line-through text-[var(--color-text-faint)]':'text-[var(--color-text)]'}`}>{task.title}</p><p className={`text-xs mt-0.5 ${overdue?'text-fg-red-muted':'text-[var(--color-text-faint)]'}`}>{task.description}{task.due_date?` · ${overdue?'Overdue · ':''}${new Date(task.due_date).toLocaleDateString()}`:''}{task.recurrence_days?` · Every ${task.recurrence_days}d`:''}{task.estimated_cost?` · ${formatMoney(parseFloat(task.estimated_cost), { maximumFractionDigits: 0 })} est.`:''}{task.vehicle_name?` · ${task.vehicle_name}`:''}{task.home_name?` · ${task.home_name}`:''}</p></div>
                <div className="flex items-center gap-2"><Tag text={task.urgency} color={task.urgency==='high'?'red':task.urgency==='medium'?'orange':'gray'}/><button onClick={()=>deleteCcTask(task.id)} className="opacity-0 hover:opacity-100 transition" data-track="ui.2144c8cfa1.34"><IcoTrash size={14} cls="text-[var(--color-text-faint)] hover:text-fg-red-muted"/></button></div>
              </div>
            );})}</div>}
          </div>
        )}

        {/* ═══════ SKILLS & TOOLS ═══════ */}
        {tab==='skills' && (<>
          {(sectionErrors.skills || sectionErrors.tools) && (
            <div className="mb-4"><SectionLoadError onRetry={() => { fetchMySkills(); fetchMyTools(); }} /></div>
          )}
          <HelperCapabilitiesCatalog
            skills={mySkills}
            tools={myTools}
            toolsHasMore={toolsHasMore}
            onLoadMoreTools={loadMoreTools}
            skillsLoading={skillsLoading}
            toolsLoading={toolsLoading}
            skillsError={Boolean(sectionErrors.skills)}
            toolsError={Boolean(sectionErrors.tools)}
            showTools={SHOW_HELPER_TOOL_RENTALS}
            onAddSkill={openAddSkill}
            onEditSkill={openEditSkill}
            onDeleteSkill={handleDeleteSkill}
            onAddTool={openAddTool}
            onEditTool={openEditTool}
            onDeleteTool={handleDeleteTool}
            onViewTool={(tool) => navigate(`/tool-rentals/${tool.id}`)}
            onViewProfile={() => navigate(`/helpers/${user?.id}`)}
          />
        </>)}
        {/* ═══════ MY PRODUCTS ═══════ */}
        {tab==='products'&&(
          <div>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="font-semibold text-[var(--color-text)] text-lg">{t('dashboard.products.titleHelper')}</h3>
                <p className="text-xs text-[var(--color-text-faint)] mt-0.5">{t('dashboard.products.subHelper')}</p>
              </div>
              <Btn onClick={openAddProduct}>{t('dashboard.products.listProductBtn')}</Btn>
            </div>
            {sectionErrors.products && (
              <div className="mb-3"><SectionLoadError onRetry={fetchMyProducts} /></div>
            )}
            {productsLoading
              ? <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-line-orange-500/55 border-t-orange-500 rounded-full animate-spin"/></div>
              : myProducts.length === 0 && !sectionErrors.products
                ? <Card className="p-16 text-center"><p className="text-[var(--color-text-faint)] mb-4">{t('dashboard.products.noProducts')}</p><Btn onClick={openAddProduct}>{t('dashboard.products.listProductTitle')}</Btn></Card>
                : <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {myProducts.map(p => (
                      <div key={p.id} className="p-4 border border-[var(--color-border)] rounded-xl">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="font-semibold text-sm text-[var(--color-text)] truncate">{p.name}</p>
                            <p className="text-xs text-[var(--color-text-faint)] mt-0.5 capitalize">{p.category}</p>
                            <p className="text-xs text-fg-orange-muted mt-1 font-semibold">{formatMoney(p.price_cents / 100)}</p>
                            {p.description && <p className="text-xs text-[var(--color-text-faint)] mt-1 line-clamp-2">{p.description}</p>}
                          </div>
                          <div className="flex flex-col gap-1 flex-shrink-0">
                            <button
                              onClick={() => handleToggleProductAvailability(p)}
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold transition ${p.is_available ? 'bg-emerald-500/15 text-fg-emerald-muted hover:bg-emerald-500/30' : 'bg-[var(--color-surface-3)] text-[var(--color-text-faint)] hover:bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.35"
                            >{p.is_available ? t('dashboard.skillsTools.available') : t('dashboard.skillsTools.unavailable')}</button>
                            <div className="flex gap-1 justify-end mt-1">
                              <button onClick={() => openEditProduct(p)} className="text-xs text-[var(--color-text-faint)] hover:text-[var(--color-text)] transition px-2 py-1 rounded hover:bg-[var(--color-surface-2)]" data-track="ui.2144c8cfa1.36">{t('common.edit')}</button>
                              <button onClick={() => handleDeleteProduct(p.id)} className="text-xs text-fg-red-muted hover:text-fg-red-muted transition px-2 py-1 rounded hover:bg-red-500/10" data-track="ui.2144c8cfa1.37">{t('helperDashboard.delete')}</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
            }
          </div>
        )}

        {/* ═══════ INVOICES ═══════ */}
        {tab==='invoices'&&(
          <div>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="font-semibold text-[var(--color-text)] text-lg">{t('helperDashboard.invoices.title')}</h3>
                <p className="text-xs text-[var(--color-text-faint)] mt-0.5">{t('helperDashboard.invoices.subtitle')}</p>
              </div>
              <Btn onClick={openAddInvoice}>{t('helperDashboard.invoices.createNew')}</Btn>
            </div>
            {sectionErrors.invoices && (
              <div className="mb-3"><SectionLoadError onRetry={fetchMyInvoices} /></div>
            )}
            {invoicesLoading
              ? <div className="flex justify-center py-8"><div className="w-6 h-6 border-2 border-line-orange-500/55 border-t-orange-500 rounded-full animate-spin"/></div>
              : myInvoices.length === 0 && !sectionErrors.invoices
                ? <Card className="p-16 text-center"><p className="text-[var(--color-text-faint)] mb-4">{t('helperDashboard.invoices.none')}</p><Btn onClick={openAddInvoice}>{t('helperDashboard.invoices.createNew')}</Btn></Card>
                : <div className="space-y-3">
                    {myInvoices.map(inv => (
                      <div key={inv.id} className="p-4 border border-[var(--color-border)] rounded-xl">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 mb-1">
                              <p className="font-semibold text-[var(--color-text)]">#{inv.invoice_number}</p>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                                inv.status === 'draft' ? 'bg-[var(--color-surface-3)] text-[var(--color-text-faint)]' :
                                inv.status === 'sent' ? 'bg-blue-500/15 text-fg-blue-muted' :
                                inv.status === 'paid' ? 'bg-emerald-500/15 text-fg-emerald-muted' :
                                'bg-orange-500/15 text-fg-orange-muted'
                              }`}>{inv.status}</span>
                            </div>
                            <p className="text-sm text-[var(--color-text-faint)] mb-2">{inv.client_name} • {inv.client_email}</p>
                            <p className="text-xs text-[var(--color-text-faint)]">{inv.line_items?.length || 0} items • Total: <span className="text-fg-orange-muted font-semibold">{formatMoney(inv.total_cents / 100)}</span></p>
                            {inv.due_date && <p className="text-xs text-[var(--color-text-faint)] mt-1">Due: {new Date(inv.due_date).toLocaleDateString()}</p>}
                          </div>
                          <div className="flex flex-col gap-1 flex-shrink-0">
                            {inv.status === 'draft' && (
                              <button
                                onClick={() => handleSendInvoice(inv.id)}
                                disabled={sendingInvoiceId === inv.id}
                                className="text-xs bg-action hover:bg-action-hover disabled:opacity-85 text-on-action font-semibold px-3 py-1 rounded-lg transition whitespace-nowrap" data-track="ui.2144c8cfa1.38"
                              >
                                {sendingInvoiceId === inv.id ? 'Sending...' : t('helperDashboard.invoices.send')}
                              </button>
                            )}
                            <div className="flex gap-1 justify-end">
                              {inv.status === 'draft' && (
                                <button onClick={() => openEditInvoice(inv)} className="text-xs text-[var(--color-text-faint)] hover:text-[var(--color-text)] transition px-2 py-1 rounded hover:bg-[var(--color-surface-2)]" data-track="ui.2144c8cfa1.39">{t('common.edit')}</button>
                              )}
                              <button onClick={() => window.open(`/invoices?invoiceId=${inv.id}`, '_blank', 'noopener,noreferrer')} className="text-xs text-fg-blue-muted hover:text-fg-blue-muted transition px-2 py-1 rounded hover:bg-blue-500/10" data-track="ui.2144c8cfa1.40">{t('common.view')}</button>
                              <button onClick={() => handleDeleteInvoice(inv.id)} className="text-xs text-fg-red-muted hover:text-fg-red-muted transition px-2 py-1 rounded hover:bg-red-500/10" data-track="ui.2144c8cfa1.41">{t('helperDashboard.delete')}</button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
            }
          </div>
        )}

        {/* ═══════ MY REVIEWS ═══════ */}
        {tab==='reviews'&&(
          <div>
            <h3 className="font-semibold text-[var(--color-text)] text-lg mb-5">{t('helperDashboard.tabs.reviews')}</h3>
            <ReviewsList userId={user?.id} />
          </div>
        )}

        {/* ═══════ MY BIDS ═══════ */}
        {tab==='bids'&&(
          <div>
            <div className="flex items-center justify-between mb-5"><h3 className="font-semibold text-[var(--color-text)] text-lg">{t('helperDashboard.myBids')}</h3><div className="flex gap-2"><Tag text={bidsReady&&!bidsPartial?t('helperDashboard.activeBidsCount',{count:activeBids.length}):`${t('helperDashboard.activeBids')}: ${bidCount(activeBids.length)}`} color="orange"/><Tag text={bidsReady&&!bidsPartial?t('helperDashboard.wonBidsCount',{count:wonBids.length}):`${t('helperDashboard.accepted')}: ${bidCount(wonBids.length)}`} color="green"/></div></div>
            {!bidsReady?<SectionLoadError onRetry={retryLoad}/>:myBids.length===0?<Card className="p-16 text-center"><IcoTarget size={36} cls="text-[var(--color-text-faint)] mx-auto mb-4"/><p className="text-[var(--color-text-faint)] mb-4">{t('helperDashboard.noBidsYet')}</p><Link to="/jobs" className="bg-action hover:bg-action-hover text-on-action font-semibold px-5 py-2.5 rounded-xl transition text-sm inline-block">{t('helperDashboard.browseJobs')}</Link></Card>
            :<div className="space-y-2">{myBids.map(bid=>(
              <Link key={bid.id} to={`/jobs/${bid.job_id}`} className="flex items-center justify-between p-5 bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl hover:border-[var(--color-border)] transition group">
        <div className="min-w-0 flex-1 mr-4"><p className="text-[var(--color-text)] font-medium group-hover:text-fg-orange-muted transition truncate">{bid.job_title || t('helperDashboard.jobNumber', { id: bid.job_id })}</p><p className="text-xs text-[var(--color-text-faint)] mt-1">{t('helperDashboard.bidLabel')} <span className="text-[var(--color-text)] font-semibold">{bid.amount_cents!=null?formatMinorExact(bid.amount_cents,bid.currency_code,locale):formatMajorExact(bid.amount,bid.currency_code,locale)}</span>{bid.created_at?` · ${formatDateExact(bid.created_at,locale)}`:''}</p></div>
                <Tag text={bid.status.replace(/_/g,' ')} color={bid.status==='accepted'?'green':bid.status==='pending'?'orange':bid.status==='rejected'?'red':'gray'}/>
              </Link>
            ))}</div>}
          </div>
        )}

      </main>

      <DashboardQuickLinks
        items={DASHBOARD_QUICK_LINKS.helper}
        activity={activityCounts}
        onActivityOpen={onActivityOpen}
        className="mx-4 mb-6 lg:mx-auto lg:w-full lg:max-w-6xl"
      />

      {/* ════════════════════ MODALS ════════════════════ */}

      {/* Log Transaction - with recurring support */}
      <Modal open={showExpenseModal} onClose={()=>setShowExpenseModal(false)} title={t('dashboard.money.modalLogTransaction')}>
        <form onSubmit={handleAddExpense} className="space-y-4" data-track="ui.2144c8cfa1.42">
          {expenseForm.type === 'expense' && (
            <QuickReceiptSnap onResult={({ vendor, amount }) => setExpenseForm((p) => ({
              ...p,
              description: p.description || vendor,
              amount: amount != null ? String(amount) : p.amount,
            }))} />
          )}
          <Select label={t('dashboard.money.typeLabel')} value={expenseForm.type} onChange={e=>setExpenseForm(p=>({...p,type:e.target.value}))}>
            <option value="expense">{t('dashboard.money.expenseOption')}</option><option value="income">{t('dashboard.money.incomeOption')}</option>
          </Select>
          <Input label={t('dashboard.money.amountLabel')} type="number" step="0.01" min="0.01" required placeholder="0.00" value={expenseForm.amount} onChange={e=>setExpenseForm(p=>({...p,amount:e.target.value}))}/>
          <Input label={t('dashboard.money.categoryLabel')} required placeholder={t('dashboard.money.categoryPlaceholder')} value={expenseForm.category} onChange={e=>setExpenseForm(p=>({...p,category:e.target.value}))}/>
          <Input label={t('dashboard.money.descriptionOptLabel')} placeholder={t('dashboard.money.quickNotePlaceholder')} value={expenseForm.description} onChange={e=>setExpenseForm(p=>({...p,description:e.target.value}))}/>
          <Select label={t('dashboard.money.frequencyLabel')} value={expenseForm.frequency} onChange={e=>setExpenseForm(p=>({...p,frequency:e.target.value,is_recurring:e.target.value!=='one_time'}))}>
            <option value="one_time">{t('dashboard.money.freqOneTime')}</option>
            <option value="daily">{t('dashboard.money.freqDaily')}</option>
            <option value="weekly">{t('dashboard.money.freqWeekly')}</option>
            <option value="bi_weekly">{t('dashboard.money.freqBiweekly')}</option>
            <option value="monthly">{t('dashboard.money.freqMonthly')}</option>
            <option value="quarterly">{t('dashboard.money.freqQuarterly')}</option>
            <option value="yearly">{t('dashboard.money.freqYearly')}</option>
          </Select>
          <div className="flex items-center gap-3">
            <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)]">{t('dashboard.money.recurringLabel')}</label>
            <button type="button" onClick={()=>setExpenseForm(p=>({...p,is_recurring:!p.is_recurring,frequency:!p.is_recurring&&p.frequency==='one_time'?'monthly':p.frequency}))}
              className={`w-10 h-5 rounded-full transition-colors relative ${expenseForm.is_recurring?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.43">
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${expenseForm.is_recurring?'translate-x-5':'translate-x-0.5'}`}/>
            </button>
            <span className="text-xs text-[var(--color-text-faint)]">{expenseForm.is_recurring?t('common.yes'):t('common.no')}</span>
          </div>
          {expenseForm.is_recurring && (
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('dashboard.money.startDateLabel')} type="date" value={expenseForm.recurring_start_date} onChange={e=>setExpenseForm(p=>({...p,recurring_start_date:e.target.value}))}/>
              <Input label={t('dashboard.money.endDateLabel')} type="date" value={expenseForm.recurring_end_date} onChange={e=>setExpenseForm(p=>({...p,recurring_end_date:e.target.value}))}/>
            </div>
          )}
          <Btn className="w-full py-3" type="submit">{t('dashboard.money.saveTransaction')}</Btn>
        </form>
      </Modal>

      {/* New Goal */}
      <Modal open={showGoalModal} onClose={()=>setShowGoalModal(false)} title={t('dashboard.goals.modalNewGoal')}>
        <form onSubmit={handleAddGoal} className="space-y-4" data-track="ui.2144c8cfa1.44">
          <Input label={t('dashboard.goals.goalTitleLabel')} required placeholder={t('dashboard.goals.goalTitlePlaceholder')} value={goalForm.title} onChange={e=>setGoalForm(p=>({...p,title:e.target.value}))}/>
          <Select label={t('dashboard.goals.goalTypeLabel')} value={goalForm.goal_type} onChange={e=>setGoalForm(p=>({...p,goal_type:e.target.value}))}>
            <option value="financial">{t('dashboard.goals.goalTypeFinancial')}</option><option value="task">{t('dashboard.goals.goalTypeTask')}</option><option value="career">{t('dashboard.goals.goalTypeCareer')}</option>
          </Select>
          {goalForm.goal_type==='financial'&&<Input label={t('dashboard.goals.targetAmountLabel')} type="number" step="0.01" placeholder="1000" value={goalForm.target_value} onChange={e=>setGoalForm(p=>({...p,target_value:e.target.value}))}/>}
          <Input label={t('dashboard.goals.iconLabel')} placeholder="🎯" value={goalForm.icon} onChange={e=>setGoalForm(p=>({...p,icon:e.target.value}))}/>
          <Btn className="w-full py-3" type="submit">{t('dashboard.goals.createGoal')}</Btn>
        </form>
      </Modal>

      {/* Goal Update Modal - replaces window.prompt */}
      <Modal open={showGoalUpdateModal} onClose={()=>{setShowGoalUpdateModal(false);setUpdatingGoal(null);}} title={t('dashboard.goals.modalUpdateProgress')}>
        {updatingGoal&&(
          <form onSubmit={async(e)=>{e.preventDefault();await updateGoalProgress(updatingGoal,goalUpdateValue);setShowGoalUpdateModal(false);setUpdatingGoal(null);}} className="space-y-4" data-track="ui.2144c8cfa1.45">
            <p className="text-sm text-[var(--color-text-faint)] bg-[var(--color-surface-2)] px-3 py-2 rounded-lg">{updatingGoal.icon} {updatingGoal.title}</p>
            <Input label={t('dashboard.goals.currentAmountLabel')} type="number" step="0.01" min="0" required autoFocus value={goalUpdateValue} onChange={e=>setGoalUpdateValue(e.target.value)} placeholder={`Was: $${formatNumber(parseFloat(updatingGoal.current_value||0), { maximumFractionDigits: 0 })}`}/>
            {updatingGoal.target_value&&<p className="text-xs text-[var(--color-text-faint)]">{t('dashboard.goals.targetProgress',{target:formatNumber(parseFloat(updatingGoal.target_value), { maximumFractionDigits: 0 }),pct:Math.round(Math.min((parseFloat(goalUpdateValue||0)/parseFloat(updatingGoal.target_value))*100,100))})}</p>}
            <div className="flex gap-2">
              <Btn className="flex-1 py-3" type="submit">{t('dashboard.goals.saveProgress')}</Btn>
              <Btn variant="secondary" className="py-3" type="button" onClick={async()=>{await life.updateGoal(updatingGoal.id,{is_completed:true});life.fetchSummary();toast.success(t('dashboard.money.goalComplete'));setShowGoalUpdateModal(false);setUpdatingGoal(null);}}>{t('dashboard.goals.markDone')}</Btn>
            </div>
          </form>
        )}
      </Modal>

      {/* Product Modal */}
      <Modal open={showProductModal} onClose={()=>{setShowProductModal(false);setEditingProduct(null);setProductForm(emptyProduct);}} title={editingProduct ? t('dashboard.products.editProductTitle') : t('dashboard.products.listProductTitle')}>
        <form onSubmit={handleSaveProduct} className="space-y-4" data-track="ui.2144c8cfa1.46">
          <Input label={t('dashboard.products.productNameLabel')} required placeholder={t('dashboard.products.productNamePlaceholder')} value={productForm.name} onChange={e=>setProductForm(p=>({...p,name:e.target.value}))}/>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.money.categoryLabel')}</label>
            <select value={productForm.category} onChange={e=>setProductForm(p=>({...p,category:e.target.value}))}
              className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] focus:outline-none focus:border-line-orange-500">
              {PRODUCT_CATEGORIES.map(c=><option key={c} value={c} className="capitalize">{c.charAt(0).toUpperCase()+c.slice(1)}</option>)}
            </select>
          </div>
          <Input label={t('dashboard.products.priceLabel')} type="number" step="0.01" min="0.01" required placeholder="0.00" value={productForm.price_cents} onChange={e=>setProductForm(p=>({...p,price_cents:e.target.value}))}/>
          <Input label={t('dashboard.products.descriptionOptLabel')} placeholder={t('dashboard.products.descriptionShortPlaceholder')} value={productForm.description} onChange={e=>setProductForm(p=>({...p,description:e.target.value}))}/>
          <Input label={t('dashboard.products.imageUrlOptLabel')} placeholder="https://..." value={productForm.image_url} onChange={e=>setProductForm(p=>({...p,image_url:e.target.value}))}/>
          <div className="flex items-center gap-3">
            <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)]">{t('dashboard.products.availableNowLabel')}</label>
            <button type="button" onClick={()=>setProductForm(p=>({...p,is_available:!p.is_available}))}
              className={`w-10 h-5 rounded-full transition-colors relative ${productForm.is_available?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.47">
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${productForm.is_available?'translate-x-5':'translate-x-0.5'}`}/>
            </button>
            <span className="text-xs text-[var(--color-text-faint)]">{productForm.is_available?t('common.yes'):t('common.no')}</span>
          </div>
          <Btn className="w-full py-3" type="submit">{editingProduct ? t('dashboard.skillsTools.saveChanges') : t('dashboard.products.listProductSubmitBtn')}</Btn>
        </form>
      </Modal>
      {/* Home Task */}
      <Modal open={showHomeTaskModal} onClose={()=>setShowHomeTaskModal(false)} title={t('dashboard.goals.addHomeTaskModal')}>
        <form onSubmit={handleAddHomeTask} className="space-y-4" data-track="ui.2144c8cfa1.48">
          <Input label={t('dashboard.goals.taskLabel')} required placeholder={t('dashboard.goals.taskPlaceholder')} value={homeTaskForm.title} onChange={e=>setHomeTaskForm(p=>({...p,title:e.target.value}))}/>
          <Input label={t('dashboard.goals.dueDateLabel')} type="date" value={homeTaskForm.due_date} onChange={e=>setHomeTaskForm(p=>({...p,due_date:e.target.value}))}/>
          <Select label={t('dashboard.goals.urgencyLabel')} value={homeTaskForm.urgency} onChange={e=>setHomeTaskForm(p=>({...p,urgency:e.target.value}))}>
            <option value="low">{t('dashboard.goals.urgencyLow')}</option><option value="medium">{t('dashboard.goals.urgencyMedium')}</option><option value="high">{t('dashboard.goals.urgencyHigh')}</option>
          </Select>
          <Select label={t('dashboard.goals.freqLabel')} value={homeTaskForm.frequency} onChange={e=>setHomeTaskForm(p=>({...p,frequency:e.target.value,is_recurring:e.target.value!=='one_time'}))}>
            <option value="one_time">{t('dashboard.goals.freqOneTime')}</option>
            <option value="weekly">{t('dashboard.goals.freqWeekly')}</option>
            <option value="bi_weekly">{t('dashboard.goals.freqBiweekly')}</option>
            <option value="monthly">{t('dashboard.goals.freqMonthly')}</option>
            <option value="quarterly">{t('dashboard.goals.freqQuarterly')}</option>
            <option value="yearly">{t('dashboard.goals.freqYearly')}</option>
          </Select>
          {homeTaskForm.is_recurring && (<>
            <Input label={t('dashboard.goals.repeatStartLabel')} type="date" value={homeTaskForm.recurring_start_date} onChange={e=>setHomeTaskForm(p=>({...p,recurring_start_date:e.target.value}))}/>
            <Input label={t('dashboard.goals.repeatEndLabel')} type="date" value={homeTaskForm.recurring_end_date} onChange={e=>setHomeTaskForm(p=>({...p,recurring_end_date:e.target.value}))}/>
          </>)}
          <Input label={t('dashboard.goals.estimatedCostLabel')} type="number" min="0" step="0.01" placeholder={t('dashboard.goals.estimatedCostPlaceholder')} value={homeTaskForm.estimated_cost} onChange={e=>setHomeTaskForm(p=>({...p,estimated_cost:e.target.value}))}/>
          {homes.length > 0 && (
            <Select label={t('dashboard.goals.propertyOptLabel')} value={homeTaskForm.home_id} onChange={e=>setHomeTaskForm(p=>({...p,home_id:e.target.value}))}>
              <option value="">{t('dashboard.goals.noSpecificProperty')}</option>
              {homes.map(h=><option key={h.id} value={h.id}>{h.nickname || h.address}</option>)}
            </Select>
          )}
          <Btn className="w-full py-3" type="submit">{t('dashboard.goals.addTaskBtn')}</Btn>
        </form>
      </Modal>

      {/* Checklist Item */}
      <Modal open={showChecklistModal} onClose={()=>setShowChecklistModal(false)} title={t('dashboard.goals.addChecklistModal')}>
        <form onSubmit={handleAddChecklist} className="space-y-4" data-track="ui.2144c8cfa1.49">
          <Input label={t('dashboard.goals.checklistItemLabel')} required placeholder={t('dashboard.goals.checklistItemPlaceholder')} value={checklistForm.title} onChange={e=>setChecklistForm(p=>({...p,title:e.target.value}))}/>
          <Input label={t('dashboard.goals.dueDateOptLabel')} type="date" value={checklistForm.due_date} onChange={e=>setChecklistForm(p=>({...p,due_date:e.target.value}))}/>
          <Btn className="w-full py-3" type="submit">{t('dashboard.goals.addItemBtn')}</Btn>
        </form>
      </Modal>

      {/* Budget Modal - replaces window.prompt */}
      <Modal open={showBudgetModal} onClose={()=>{setShowBudgetModal(false);setBudgetForm({category:'',period_amount:'',period:'monthly'})}} title={t('dashboard.money.modalSetBudget')}>
        <form onSubmit={async(e)=>{e.preventDefault();try{await life.upsertBudget({category:budgetForm.category,period_amount:parseFloat(budgetForm.period_amount),period:budgetForm.period});life.fetchBudgets();toast.success(t('dashboard.money.budgetSaved'));setShowBudgetModal(false);setBudgetForm({category:'',period_amount:'',period:'monthly'});}catch{toast.error(t('dashboard.money.budgetSaveFailed'));}}} className="space-y-4" data-track="ui.2144c8cfa1.50">
          <Select label={t('dashboard.money.categoryLabel')} required value={budgetForm.category} onChange={e=>setBudgetForm(p=>({...p,category:e.target.value}))}>
            <option value="">{t('dashboard.money.selectCategoryPlaceholder')}</option>
            {['Housing / Rent','Food & Dining','Transportation','Utilities','Healthcare','Entertainment','Shopping','Personal Care','Auto','Education','Subscriptions','Savings','Other'].map(c=><option key={c} value={c}>{c}</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard.money.amountLabel')} type="number" step="0.01" min="0.01" required placeholder="0.00" value={budgetForm.period_amount} onChange={e=>setBudgetForm(p=>({...p,period_amount:e.target.value}))}/>
            <Select label={t('dashboard.money.frequencyLabel')} value={budgetForm.period} onChange={e=>setBudgetForm(p=>({...p,period:e.target.value}))}>
              <option value="daily">{t('dashboard.money.freqDaily')}</option>
              <option value="weekly">{t('dashboard.money.freqWeekly')}</option>
              <option value="bi_weekly">{t('dashboard.money.freqBiweekly')}</option>
              <option value="monthly">{t('dashboard.money.freqMonthly')}</option>
              <option value="quarterly">{t('dashboard.money.freqQuarterly')}</option>
              <option value="yearly">{t('dashboard.money.freqYearly')}</option>
            </Select>
          </div>
          {budgetForm.period_amount && budgetForm.period !== 'monthly' && (
            <p className="text-xs text-[var(--color-text-faint)]">
              ≈ {formatMoney(parseFloat(budgetForm.period_amount||0) * ({daily:30,weekly:30/7,bi_weekly:30/14,monthly:1,quarterly:1/3,yearly:1/12}[budgetForm.period]||1))}/month
            </p>
          )}
          <Btn className="w-full py-3" type="submit">{t('dashboard.money.saveBudget')}</Btn>
        </form>
      </Modal>

      {/* Personal Care Task Modal */}
      <Modal open={showPcModal} onClose={()=>setShowPcModal(false)} title={t('dashboard.personalCare.addModal')}>
        <form onSubmit={addPcTask} className="space-y-4" data-track="ui.2144c8cfa1.51">
          <Input label={t('dashboard.personalCare.apptServiceLabel')} required placeholder={t('dashboard.personalCare.apptServicePlaceholder')} value={pcForm.title} onChange={e=>setPcForm(p=>({...p,title:e.target.value}))}/>
          <Select label={t('dashboard.personalCare.categoryLabel')} value={pcForm.category} onChange={e=>setPcForm(p=>({...p,category:e.target.value}))}>
            <option value="Medical">{t('dashboard.personalCare.catMedical')}</option><option value="Dental">{t('dashboard.personalCare.catDental')}</option><option value="Vision">{t('dashboard.personalCare.catVision')}</option><option value="Mental Health">{t('dashboard.personalCare.catMentalHealth')}</option><option value="Grooming">{t('dashboard.personalCare.catGrooming')}</option><option value="Fitness">{t('dashboard.personalCare.catFitness')}</option><option value="Pharmacy">{t('dashboard.personalCare.catPharmacy')}</option><option value="Other">{t('dashboard.personalCare.catOther')}</option>
          </Select>
          <Input label={t('dashboard.personalCare.dateDueLabel')} type="date" value={pcForm.due_date} onChange={e=>setPcForm(p=>({...p,due_date:e.target.value}))}/>
          <Select label={t('dashboard.personalCare.priorityLabel')} value={pcForm.urgency} onChange={e=>setPcForm(p=>({...p,urgency:e.target.value}))}>
            <option value="low">{t('dashboard.goals.urgencyLow')}</option><option value="medium">{t('dashboard.goals.urgencyMedium')}</option><option value="high">{t('dashboard.goals.urgencyHigh')}</option>
          </Select>
          <Select label={t('dashboard.personalCare.freqLabel')} value={pcForm.frequency} onChange={e=>setPcForm(p=>({...p,frequency:e.target.value,is_recurring:e.target.value!==''&&e.target.value!=='one_time'}))}>
            <option value="">{t('dashboard.personalCare.freqOneTimeUnspecified')}</option>
            <option value="daily">{t('dashboard.personalCare.freqDaily')}</option><option value="weekly">{t('dashboard.personalCare.freqWeekly')}</option><option value="bi_weekly">{t('dashboard.personalCare.freqBiweekly')}</option>
            <option value="monthly">{t('dashboard.personalCare.freqMonthly')}</option><option value="quarterly">{t('dashboard.personalCare.freqQuarterly')}</option><option value="yearly">{t('dashboard.personalCare.freqYearly')}</option>
          </Select>
          <div className="flex items-center gap-3">
            <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)]">{t('dashboard.personalCare.recurringLabel')}</label>
            <button type="button" onClick={()=>setPcForm(p=>({...p,is_recurring:!p.is_recurring,frequency:!p.is_recurring&&!p.frequency?'monthly':p.frequency}))}
              className={`w-10 h-5 rounded-full transition-colors relative ${pcForm.is_recurring?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.52">
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${pcForm.is_recurring?'translate-x-5':'translate-x-0.5'}`}/>
            </button>
            <span className="text-xs text-[var(--color-text-faint)]">{pcForm.is_recurring?t('common.yes'):t('common.no')}</span>
          </div>
          {pcForm.is_recurring && (
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('dashboard.personalCare.startDateLabel')} type="date" value={pcForm.recurring_start_date} onChange={e=>setPcForm(p=>({...p,recurring_start_date:e.target.value}))}/>
              <Input label={t('dashboard.personalCare.endDateLabel')} type="date" value={pcForm.recurring_end_date} onChange={e=>setPcForm(p=>({...p,recurring_end_date:e.target.value}))}/>
            </div>
          )}
          <Input label={t('dashboard.personalCare.estimatedCostLabel')} type="number" step="0.01" min="0" placeholder={t('dashboard.personalCare.estimatedCostPlaceholder')} value={pcForm.estimated_cost} onChange={e=>setPcForm(p=>({...p,estimated_cost:e.target.value}))}/>
          <Btn className="w-full py-3" type="submit">{t('dashboard.personalCare.addApptBtn')}</Btn>
        </form>
      </Modal>

      {/* Car Care Task Modal */}
      <Modal open={showCcModal} onClose={()=>setShowCcModal(false)} title={t('dashboard.carCare.addModal')}>
        <form onSubmit={addCcTask} className="space-y-4" data-track="ui.2144c8cfa1.53">
          {garage.length > 0 && (
            <div>
              <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.carCare.vehicleOptLabel')}</label>
              <select value={ccForm.vehicle_id} onChange={e=>setCcForm(p=>({...p,vehicle_id:e.target.value}))}
                className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] focus:border-line-orange-500 focus:outline-none transition">
                <option value="">{t('dashboard.carCare.allVehicles')}</option>
                {garage.map(v=><option key={v.id} value={v.id}>{v.nickname||`${v.make_name} ${v.model_name}`}{v.year?` (${v.year})`:''}</option>)}
              </select>
            </div>
          )}
          <Input label={t('dashboard.carCare.serviceNameLabel')} required placeholder={t('dashboard.carCare.serviceNamePlaceholder')} value={ccForm.title} onChange={e=>setCcForm(p=>({...p,title:e.target.value}))}/>
          <Select label={t('dashboard.carCare.categoryLabel')} value={ccForm.category} onChange={e=>setCcForm(p=>({...p,category:e.target.value}))}>
            <option value="Oil Change">{t('dashboard.carCare.catOilChange')}</option><option value="Tires">{t('dashboard.carCare.catTires')}</option><option value="Brakes">{t('dashboard.carCare.catBrakes')}</option><option value="Inspection">{t('dashboard.carCare.catInspection')}</option><option value="Registration">{t('dashboard.carCare.catRegistration')}</option><option value="Detailing">{t('dashboard.carCare.catDetailing')}</option><option value="Battery">{t('dashboard.carCare.catBattery')}</option><option value="Fluids">{t('dashboard.carCare.catFluids')}</option><option value="AC / Heating">{t('dashboard.carCare.catAcHeating')}</option><option value="Other">{t('dashboard.carCare.catOther')}</option>
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard.carCare.dueDateLabel')} type="date" value={ccForm.due_date} onChange={e=>setCcForm(p=>({...p,due_date:e.target.value}))}/>
            <Select label={t('dashboard.carCare.priorityLabel')} value={ccForm.urgency} onChange={e=>setCcForm(p=>({...p,urgency:e.target.value}))}>
              <option value="low">{t('dashboard.goals.urgencyLow')}</option><option value="medium">{t('dashboard.goals.urgencyMedium')}</option><option value="high">{t('dashboard.goals.urgencyHigh')}</option>
            </Select>
          </div>
          <Select label={t('dashboard.carCare.freqLabel')} value={ccForm.frequency} onChange={e=>setCcForm(p=>({...p,frequency:e.target.value,is_recurring:e.target.value!==''&&e.target.value!=='one_time'}))}>
            <option value="">{t('dashboard.carCare.freqOneTimeUnspecified')}</option>
            <option value="daily">{t('dashboard.carCare.freqDaily')}</option><option value="weekly">{t('dashboard.carCare.freqWeekly')}</option><option value="bi_weekly">{t('dashboard.carCare.freqBiweekly')}</option>
            <option value="monthly">{t('dashboard.carCare.freqMonthly')}</option><option value="quarterly">{t('dashboard.carCare.freqQuarterly')}</option><option value="yearly">{t('dashboard.carCare.freqYearly')}</option>
          </Select>
          <div className="flex items-center gap-3">
            <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)]">{t('dashboard.carCare.recurringLabel')}</label>
            <button type="button" onClick={()=>setCcForm(p=>({...p,is_recurring:!p.is_recurring,frequency:!p.is_recurring&&!p.frequency?'monthly':p.frequency}))}
              className={`w-10 h-5 rounded-full transition-colors relative ${ccForm.is_recurring?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.54">
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${ccForm.is_recurring?'translate-x-5':'translate-x-0.5'}`}/>
            </button>
            <span className="text-xs text-[var(--color-text-faint)]">{ccForm.is_recurring?t('common.yes'):t('common.no')}</span>
          </div>
          {ccForm.is_recurring && (
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('dashboard.carCare.startDateLabel')} type="date" value={ccForm.recurring_start_date} onChange={e=>setCcForm(p=>({...p,recurring_start_date:e.target.value}))}/>
              <Input label={t('dashboard.carCare.endDateLabel')} type="date" value={ccForm.recurring_end_date} onChange={e=>setCcForm(p=>({...p,recurring_end_date:e.target.value}))}/>
            </div>
          )}
          <Input label={t('dashboard.carCare.estimatedCostLabel')} type="number" step="0.01" min="0" placeholder={t('dashboard.carCare.estimatedCostPlaceholder')} value={ccForm.estimated_cost} onChange={e=>setCcForm(p=>({...p,estimated_cost:e.target.value}))}/>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.carCare.notesOptLabel')}</label>
            <textarea rows={2} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.carCare.notesPlaceholder')} value={ccForm.description} onChange={e=>setCcForm(p=>({...p,description:e.target.value}))}/>
          </div>
          <Btn className="w-full py-3" type="submit">{t('dashboard.carCare.addServiceBtn')}</Btn>
        </form>
      </Modal>

      {/* Add / Edit Skill Modal */}
      <Modal open={showSkillModal} onClose={()=>{setShowSkillModal(false);setEditingSkill(null);setSkillLookup([]);}} title={editingSkill ? t('dashboard.skillsTools.modalEditSkill') : t('dashboard.skillsTools.modalAddSkill')}>
        <form onSubmit={handleSaveSkill} className="space-y-4" data-track="ui.2144c8cfa1.55">
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.skillNameLabel')}</label>
            <input className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"
              placeholder={t('dashboard.skillsTools.skillNamePlaceholderLong')} required value={skillForm.skill_name}
              onChange={e=>{setSkillForm(p=>({...p,skill_name:e.target.value}));setSkillSearch(e.target.value);if(e.target.value.length>=2)searchSkillLookup(e.target.value);else setSkillLookup([]);}}/>
            {skillLookup.length>0&&(
              <div className="mt-1 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                {skillLookup.map(s=>(
                  <button key={s.id||s.name} type="button" className="w-full text-left px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-3)]/60 hover:text-[var(--color-text)] transition"
                    onClick={()=>{setSkillForm(p=>({...p,skill_name:s.name||s.skill_name,category:s.category_name||s.category||p.category}));setSkillSearch(s.name||s.skill_name);setSkillLookup([]);}} data-track="ui.2144c8cfa1.56">
                    <span className="font-medium">{s.name||s.skill_name}</span>
                    {(s.category_name||s.category)&&<span className="text-[10px] text-[var(--color-text-faint)] ml-2">{s.category_name||s.category}</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.categoryLabel')}</label>
            <input className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"
              placeholder={t('dashboard.skillsTools.catSearchPlaceholder')} value={skillForm.category}
              onChange={e=>{setSkillForm(p=>({...p,category:e.target.value}));searchCatLookup(e.target.value);}}
              onBlur={()=>setTimeout(()=>setCatLookup([]),150)}/>
            {catLookup.length>0&&(
              <div className="mt-1 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                {catLookup.map(c=><button key={c} type="button" onClick={()=>{setSkillForm(p=>({...p,category:c}));setCatLookup([]);}} className="w-full text-left px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-3)] transition" data-track="ui.2144c8cfa1.57">{c}</button>)}
              </div>
            )}
          </div>
          <Input label={t('dashboard.skillsTools.hourlyRateOptLabel')} type="number" step="0.01" min="0" placeholder="0.00" value={skillForm.hourly_rate} onChange={e=>setSkillForm(p=>({...p,hourly_rate:e.target.value}))}/>
          <Input label={t('dashboard.skillsTools.yearsExpLabel')} type="number" min="0" max="50" placeholder="0" value={skillForm.years_exp} onChange={e=>setSkillForm(p=>({...p,years_exp:e.target.value}))}/>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.shortDescLabel')}</label>
            <textarea rows={2} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.skillsTools.descSearchPlaceholder')} value={skillForm.description} onChange={e=>setSkillForm(p=>({...p,description:e.target.value}))}/>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)]">{t('dashboard.skillsTools.availableForHireToggle')}</label>
            <button type="button" onClick={()=>setSkillForm(p=>({...p,is_available:!p.is_available}))}
              className={`w-10 h-5 rounded-full transition-colors relative ${skillForm.is_available?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.58">
              <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${skillForm.is_available?'translate-x-5':'translate-x-0.5'}`}/>
            </button>
            <span className="text-xs text-[var(--color-text-faint)]">{skillForm.is_available?t('common.yes'):t('common.no')}</span>
          </div>
          <Btn className="w-full py-3" type="submit">{editingSkill?t('dashboard.skillsTools.updateSkillBtn'):t('dashboard.skillsTools.addSkillBtn')}</Btn>
        </form>
      </Modal>

      {/* Add / Edit Tool Modal - upgraded with richer fields */}
      <Modal open={showToolModal} onClose={()=>{setShowToolModal(false);setEditingTool(null);setToolCatLookup([]);toolGalleryNewFiles.forEach(({ preview }) => URL.revokeObjectURL(preview));setToolGalleryNewFiles([]);setToolGalleryUrls([]);}} title={editingTool ? t('dashboard.skillsTools.modalEditTool') : t('dashboard.skillsTools.modalAddTool')}>
        {!editingTool && <QuickModeToggle mode={toolQuickMode} onChange={setToolQuickMode} className="qc-page-toggle" />}
        <form onSubmit={handleSaveTool} className={`space-y-4${!editingTool && toolQuickMode === 'quick' ? ' qc-compact' : ''}`} data-track="ui.2144c8cfa1.59">
          <Input label={t('dashboard.skillsTools.toolNameLabel')} required maxLength={200} placeholder={t('dashboard.skillsTools.toolNamePlaceholder')} onBlur={(e)=>{ if (toolQuickMode==='quick' && !editingTool) { const d=deriveQuickFields('tool', e.target.value); setToolForm(p=>({ ...p, category: p.category || d.category || '' })); } }} value={toolForm.name} onChange={e=>setToolForm(p=>({...p,name:e.target.value}))}/>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">
              {t('dashboard.skillsTools.toolGalleryLabel')}
            </label>
            <p className="text-xs text-[var(--color-text-faint)]">
              {t('dashboard.skillsTools.toolGalleryHint')}
            </p>
            {toolGalleryItems.length === 0 ? (
              <p className="text-xs text-[var(--color-text-faint)] mt-2">{t('dashboard.skillsTools.toolGalleryEmpty')}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2 mt-2">
                {toolGalleryItems.map((item, index) => (
                  <div key={item.key} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-2)] overflow-hidden">
                    <div className="relative aspect-square">
                      <img src={item.url} alt="" className="w-full h-full object-cover" />
                      {index === 0 && (
                        <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded-full bg-black/60 text-[var(--color-text)] text-[10px]">{t('toolRentals.galleryCover')}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleGalleryRemove(index)}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 text-[var(--color-text)] text-xs leading-none"
                        aria-label={t('dashboard.skillsTools.toolGalleryRemove')} data-track="ui.2144c8cfa1.60"
                      >
                        ✕
                      </button>
                    </div>
                    <div className="flex items-center justify-between px-1 py-1">
                      <button type="button" disabled={index === 0} onClick={() => handleGalleryMove(index, -1)} className="text-[var(--color-text-muted)] disabled:opacity-85 px-1" aria-label={t('dashboard.skillsTools.toolGalleryMoveLeft')} data-track="ui.2144c8cfa1.69">‹</button>
                      <button type="button" disabled={index === 0} onClick={() => handleGallerySetCover(index)} className="text-[10px] text-[var(--color-text-faint)] hover:text-[var(--color-text)] disabled:opacity-0 text-center leading-tight px-1" data-track="ui.2144c8cfa1.70">{t('dashboard.skillsTools.toolGallerySetCover')}</button>
                      <button type="button" disabled={index === toolGalleryItems.length - 1} onClick={() => handleGalleryMove(index, 1)} className="text-[var(--color-text-muted)] disabled:opacity-85 px-1" aria-label={t('dashboard.skillsTools.toolGalleryMoveRight')} data-track="ui.2144c8cfa1.71">›</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              multiple
              onChange={handleGalleryFilesChange}
              className="block w-full text-xs text-[var(--color-text-faint)] mt-2 file:mr-3 file:rounded-lg file:border-0 file:bg-orange-500 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-fg-white hover:file:bg-orange-600"
              aria-label={t('dashboard.skillsTools.toolGalleryAdd')}
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.categoryLabel')}</label>
            <input className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition"
              required maxLength={100}
              placeholder={t('dashboard.skillsTools.toolCatPlaceholder')} value={toolForm.category}
              onChange={e=>{setToolForm(p=>({...p,category:e.target.value}));searchToolCatLookup(e.target.value);}}
              onBlur={()=>setTimeout(()=>setToolCatLookup([]),150)}/>
            {toolCatLookup.length>0&&(
              <div className="mt-1 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg overflow-hidden max-h-40 overflow-y-auto">
                {toolCatLookup.map(c=><button key={c} type="button" onClick={()=>{setToolForm(p=>({...p,category:c}));setToolCatLookup([]);}} className="w-full text-left px-3 py-2 text-sm text-[var(--color-text-muted)] hover:bg-[var(--color-surface-3)] transition" data-track="ui.2144c8cfa1.61">{c}</button>)}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard.skillsTools.dailyRateLabel')} type="number" step="0.01" min="0.01" required placeholder="0.00" value={toolForm.daily_rate} onChange={e=>setToolForm(p=>({...p,daily_rate:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.hourlyRateToolOptLabel')} type="number" step="0.01" min="0.01" placeholder="0.00" value={toolForm.hourly_rate} onChange={e=>setToolForm(p=>({...p,hourly_rate:e.target.value}))}/>
          </div>
          <Input label={t('dashboard.skillsTools.currencyLabel')} maxLength={3} placeholder="USD" value={toolForm.currency} onChange={e=>setToolForm(p=>({...p,currency:e.target.value.toUpperCase()}))}/>
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.brandOptLabel')} maxLength={100} placeholder={t('dashboard.skillsTools.brandPlaceholder')} value={toolForm.brand} onChange={e=>setToolForm(p=>({...p,brand:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.modelOptLabel')} maxLength={100} placeholder={t('dashboard.skillsTools.modelPlaceholder')} value={toolForm.model} onChange={e=>setToolForm(p=>({...p,model:e.target.value}))}/>
          </div>
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.capacityValueLabel')} type="number" step="0.01" min="0" placeholder="0" value={toolForm.capacity_value} onChange={e=>setToolForm(p=>({...p,capacity_value:e.target.value}))}/>
            <Select label={t('dashboard.skillsTools.capacityUnitLabel')} value={toolForm.capacity_unit} onChange={e=>setToolForm(p=>({...p,capacity_unit:e.target.value}))}>
              <option value="">{t('dashboard.skillsTools.capacityUnitNone')}</option>
              {TOOL_CAPACITY_UNITS.map((u)=>(<option key={u} value={u}>{u}</option>))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.weightKgLabel')} type="number" step="0.01" min="0" placeholder="0" value={toolForm.weight_kg} onChange={e=>setToolForm(p=>({...p,weight_kg:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.sizeLengthLabel')} type="number" step="0.01" min="0" placeholder="0" value={toolForm.size_length_cm} onChange={e=>setToolForm(p=>({...p,size_length_cm:e.target.value}))}/>
          </div>
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.sizeWidthLabel')} type="number" step="0.01" min="0" placeholder="0" value={toolForm.size_width_cm} onChange={e=>setToolForm(p=>({...p,size_width_cm:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.sizeHeightLabel')} type="number" step="0.01" min="0" placeholder="0" value={toolForm.size_height_cm} onChange={e=>setToolForm(p=>({...p,size_height_cm:e.target.value}))}/>
          </div>
          <Select label={t('dashboard.skillsTools.conditionLabel')} value={toolForm.condition} onChange={e=>setToolForm(p=>({...p,condition:e.target.value}))}>
            <option value="excellent">{t('dashboard.skillsTools.conditionExcellent')}</option><option value="good">{t('dashboard.skillsTools.conditionGood')}</option><option value="fair">{t('dashboard.skillsTools.conditionFair')}</option>
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard.skillsTools.depositAmtOptLabel')} type="number" step="0.01" min="0" required={toolForm.requires_deposit} placeholder="0.00" value={toolForm.deposit_amount} onChange={e=>setToolForm(p=>({...p,deposit_amount:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.replacementValueLabel')} type="number" step="0.01" min="0" placeholder="0.00" value={toolForm.replacement_value} onChange={e=>setToolForm(p=>({...p,replacement_value:e.target.value}))}/>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t('dashboard.skillsTools.cityOptLabel')} required maxLength={100} placeholder={t('dashboard.skillsTools.cityPlaceholder')} value={toolForm.location_city} onChange={e=>setToolForm(p=>({...p,location_city:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.stateOptLabel')} maxLength={50} placeholder={t('dashboard.skillsTools.statePlaceholder')} value={toolForm.location_state} onChange={e=>setToolForm(p=>({...p,location_state:e.target.value}))}/>
          </div>
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.locationLatLabel')} type="number" step="any" min="-90" max="90" placeholder="30.27" value={toolForm.location_lat} onChange={e=>setToolForm(p=>({...p,location_lat:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.locationLngLabel')} type="number" step="any" min="-180" max="180" placeholder="-97.74" value={toolForm.location_lng} onChange={e=>setToolForm(p=>({...p,location_lng:e.target.value}))}/>
          </div>
          {/* 574: owner pickup window; renters pick a time inside it. */}
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.pickupWindowStartLabel')} type="time" value={toolForm.pickup_window_start} onChange={e=>setToolForm(p=>({...p,pickup_window_start:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.pickupWindowEndLabel')} type="time" value={toolForm.pickup_window_end} onChange={e=>setToolForm(p=>({...p,pickup_window_end:e.target.value}))}/>
          </div>
          {/* G11R-A9: timezone the pickup and return windows are read in. */}
          <div className="qc-adv">
            <Input label={t('dashboard.skillsTools.timezoneLabel')} maxLength={64} placeholder="America/New_York" value={toolForm.timezone} onChange={e=>setToolForm(p=>({...p,timezone:e.target.value}))}/>
          </div>
          {/* 576: owner return window; renters pick a return time inside it. */}
          <div className="grid grid-cols-2 gap-3 qc-adv">
            <Input label={t('dashboard.skillsTools.returnWindowStartLabel')} type="time" value={toolForm.return_window_start} onChange={e=>setToolForm(p=>({...p,return_window_start:e.target.value}))}/>
            <Input label={t('dashboard.skillsTools.returnWindowEndLabel')} type="time" value={toolForm.return_window_end} onChange={e=>setToolForm(p=>({...p,return_window_end:e.target.value}))}/>
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.descriptionOptLabel')}</label>
            <textarea rows={2} maxLength={4000} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.skillsTools.toolDescPlaceholderShort')} value={toolForm.description} onChange={e=>setToolForm(p=>({...p,description:e.target.value}))}/>
          </div>
          <div className="qc-adv">
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.ownerRulesLabel')}</label>
            <textarea rows={3} maxLength={4000} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.skillsTools.ownerRulesPlaceholder')} value={toolForm.owner_rules} onChange={e=>setToolForm(p=>({...p,owner_rules:e.target.value}))}/>
          </div>
          {/* 580: cleaning instructions the renter sees at booking and return. */}
          <div className="qc-adv">
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.cleaningInstructionsLabel')}</label>
            <textarea rows={3} maxLength={4000} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.skillsTools.cleaningInstructionsPlaceholder')} value={toolForm.cleaning_instructions} onChange={e=>setToolForm(p=>({...p,cleaning_instructions:e.target.value}))}/>
          </div>
          <div className="qc-adv">
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-1.5">{t('dashboard.skillsTools.ownerCustomTermsLabel')}</label>
            <textarea rows={4} maxLength={4000} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('dashboard.skillsTools.ownerCustomTermsPlaceholder')} value={toolForm.owner_custom_terms} onChange={e=>setToolForm(p=>({...p,owner_custom_terms:e.target.value}))}/>
            <p className="mt-1 text-[11px] text-[var(--color-text-faint)]">{t('dashboard.skillsTools.ownerCustomTermsHint')}</p>
          </div>
          <div className="space-y-3">
            {[
              {label:t('dashboard.skillsTools.availableForRentToggle'), key:'is_available'},
              {label:t('dashboard.skillsTools.requiresDepositToggle'), key:'requires_deposit'},
              {label:t('dashboard.skillsTools.deliveryAvailableToggle'), key:'delivery_available'},
            ].map(({label,key})=>(
              <div key={key} className="flex items-center gap-3">
                <label className="text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] flex-1">{label}</label>
                <button type="button" onClick={()=>setToolForm(p=>({...p,[key]:!p[key]}))}
                  className={`w-10 h-5 rounded-full transition-colors relative ${toolForm[key]?'bg-orange-500':'bg-[var(--color-surface-3)]'}`} data-track="ui.2144c8cfa1.62">
                  <span className={`absolute top-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${toolForm[key]?'translate-x-5':'translate-x-0.5'}`}/>
                </button>
                <span className="text-xs text-[var(--color-text-faint)] w-6">{toolForm[key]?t('common.yes'):t('common.no')}</span>
              </div>
            ))}
          </div>
          <label className="flex items-start gap-3 p-3 rounded-xl border border-line-orange-500/65 bg-orange-500/10 text-sm text-[var(--color-text)]">
            <input
              type="checkbox"
              className="mt-1 accent-orange-500"
              checked={toolForm.owner_attestation_accepted}
              onChange={e=>setToolForm(p=>({...p,owner_attestation_accepted:e.target.checked}))} data-track="ui.2144c8cfa1.63"
            />
            <span>
              {t('dashboard.skillsTools.ownerAttestationText', {
                defaultValue: 'I understand this is a neighbor-to-neighbor rental. I am responsible for accurately describing the tool, setting rules/deposit expectations, and handling condition, damage, return, and payment issues with the renter. OxSteed only helps document the listing, booking, messages, reports, and agreement records.',
              })}
            </span>
          </label>
          <Btn className="w-full py-3" type="submit">{editingTool?t('dashboard.skillsTools.updateToolBtn'):t('dashboard.skillsTools.listTool')}</Btn>
        </form>
      </Modal>

      {/* Invoice Modal */}
      <Modal open={showInvoiceModal} onClose={() => setShowInvoiceModal(false)} title={editingInvoice ? t('helperDashboard.invoices.editTitle') : t('helperDashboard.invoices.createTitle')}>
        <form onSubmit={handleSaveInvoice} className="space-y-4" data-track="ui.2144c8cfa1.64">
          <Input label={t('helperDashboard.invoices.clientName')} placeholder={t('helperDashboard.invoices.clientNamePlaceholder')} value={invoiceForm.client_name} onChange={e => setInvoiceForm(p => ({...p, client_name: e.target.value}))} required />
          <Input label={t('helperDashboard.invoices.clientEmail')} type="email" placeholder={t('helperDashboard.invoices.clientEmailPlaceholder')} value={invoiceForm.client_email} onChange={e => setInvoiceForm(p => ({...p, client_email: e.target.value}))} required />

          <div className="border-t border-[var(--color-border)] pt-4">
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-[var(--color-text-faint)] mb-2">{t('helperDashboard.invoices.lineItems')}</label>
            {invoiceForm.line_items.length > 0 && (
              <div className="space-y-2 mb-3 max-h-40 overflow-y-auto">
                {invoiceForm.line_items.map((item, idx) => (
                  <div key={idx} className="flex items-center justify-between bg-[var(--color-surface-2)] p-2 rounded text-xs">
                    <div className="flex-1 min-w-0">
                      <p className="text-[var(--color-text)] truncate">{item.description}</p>
                      <p className="text-[var(--color-text-faint)]">{item.quantity} × {formatMoney(item.unit_price)} = {formatMoney(item.total)}</p>
                    </div>
                    <button type="button" onClick={() => removeLineItem(idx)} className="text-fg-red-muted hover:text-fg-red-muted ml-2 flex-shrink-0" data-track="ui.2144c8cfa1.65">✕</button>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-2">
              <Input label={t('helperDashboard.invoices.description')} placeholder={t('helperDashboard.invoices.descriptionPlaceholder')} value={lineItemInput.description} onChange={e => setLineItemInput(p => ({...p, description: e.target.value}))} />
              <div className="grid grid-cols-3 gap-2">
                <Input label={t('helperDashboard.invoices.qty')} type="number" step="0.01" min="0.01" placeholder="1" value={lineItemInput.quantity} onChange={e => setLineItemInput(p => ({...p, quantity: e.target.value}))} />
                <Input label={t('helperDashboard.invoices.unitPrice')} type="number" step="0.01" min="0" placeholder="0.00" value={lineItemInput.unit_price} onChange={e => setLineItemInput(p => ({...p, unit_price: e.target.value}))} />
                <button type="button" onClick={addLineItem} className="bg-[var(--color-surface-3)] hover:bg-[var(--color-surface-3)] text-[var(--color-text)] text-xs font-semibold px-3 py-2 rounded-lg transition align-bottom self-end" data-track="ui.2144c8cfa1.66">{t('helperDashboard.invoices.addItem')}</button>
              </div>
            </div>
          </div>

          <div className="border-t border-[var(--color-border)] pt-4 space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-[var(--color-text-faint)]">{t('helperDashboard.invoices.subtotal')}</span>
              <span className="text-[var(--color-text)] font-semibold">{formatMoney(invoiceForm.subtotal_cents / 100)}</span>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-sm text-[var(--color-text-faint)] flex-1">{t('helperDashboard.invoices.taxRate')}</label>
              <input type="number" step="0.01" min="0" max="100" value={invoiceForm.tax_rate} onChange={e => updateTaxRate(parseFloat(e.target.value) || 0)} className="w-24 bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-2 py-1 text-sm text-[var(--color-text)]" />
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-[var(--color-text-faint)]">{t('helperDashboard.invoices.tax')}</span>
              <span className="text-[var(--color-text)] font-semibold">{formatMoney(invoiceForm.tax_cents / 100)}</span>
            </div>
            <div className="flex justify-between text-lg border-t border-[var(--color-border)] pt-3">
              <span className="text-[var(--color-text)] font-bold">{t('helperDashboard.invoices.total')}</span>
              <span className="text-fg-orange-muted font-bold">{formatMoney(invoiceForm.total_cents / 100)}</span>
            </div>
          </div>

          <Input label={t('helperDashboard.invoices.dueDate')} type="date" value={invoiceForm.due_date} onChange={e => setInvoiceForm(p => ({...p, due_date: e.target.value}))} />

          <textarea rows={2} className="w-full bg-[var(--color-surface-2)] border border-[var(--color-border)] rounded-lg px-3 py-2 text-sm text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] focus:border-line-orange-500 focus:outline-none transition resize-none" placeholder={t('helperDashboard.invoices.memo')} value={invoiceForm.memo} onChange={e => setInvoiceForm(p => ({...p, memo: e.target.value}))} />

          <div className="flex gap-2">
            <button type="button" onClick={() => setShowInvoiceModal(false)} className="flex-1 bg-[var(--color-surface-2)] hover:bg-[var(--color-surface-3)] text-[var(--color-text)] font-semibold py-2 rounded-lg transition" data-track="ui.2144c8cfa1.67">{t('common.cancel')}</button>
            <button type="submit" className="flex-1 bg-action hover:bg-action-hover text-on-action font-semibold py-2 rounded-lg transition" data-track="ui.2144c8cfa1.68">{editingInvoice ? t('helperDashboard.invoices.editTitle') : t('helperDashboard.invoices.createTitle')}</button>
          </div>
        </form>
      </Modal>

    </div>
    </PageShell>
  );
}
