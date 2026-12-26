/**
 * AffiliateDashboardPage.jsx
 *
 * Full affiliate earnings & analytics dashboard.
 * Surfaces the existing affiliate backend for guide contributors,
 * helpers, and business owners who earn commission on referrals.
 *
 * Sections:
 *  1. Overview stat tiles (lifetime, pending, paid, conversions)
 *  2. 30-day earnings sparkline (clicks + commission)
 *  3. Conversion funnel (click → purchase waterfall)
 *  4. Top products table
 *  5. Payout history + request payout CTA
 *  6. Referral link generator per program
 */

import { useState, useEffect, useCallback, useRef, useId, Fragment, Children, cloneElement, isValidElement } from 'react';
import { Link } from 'react-router-dom';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { marketplaceApi } from '../api/marketplaceApi';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import { affiliateMinor, affiliateNumber, affiliateSum, usdMajorToMinor, kitEstimate, payoutClaimPeriod, createAffiliateReadScope } from '../lib/affiliateDashboardScope';
import { createStableIdempotencyKeyStore } from '../lib/idempotency';
import './AffiliateExperience.css';
import { useAuth } from '../context/AuthContext';
import useAccessProjection, { ACCESS_PROJECTION_STATES } from '../hooks/useAccessProjection';
import { listMyProvisioningRequests, createPartnerApplicationRequest } from '../api/signupProvisioning';
import SectionLoadError from '../components/SectionLoadError';

// Slice 6a (D-812..D-816): the partner program terms version the server
// enforces (PARTNER_PROGRAM_TERMS_VERSION in affiliateProgramReadiness.js).
// Keep the two in sync; enrollment sends this version with the acceptance.
const PARTNER_PROGRAM_TERMS_VERSION = '2026-11-28';

// ── Icons ─────────────────────────────────────────────────────────────────
const Ico = ({ children, size = 18, cls = 'text-fg-gray-muted' }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
    className={`flex-shrink-0 ${cls}`}>{children}</svg>
);
const IcoDollar    = (p) => <Ico {...p}><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6"/></Ico>;
const IcoTrend     = (p) => <Ico {...p}><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></Ico>;
const IcoCheck     = (p) => <Ico {...p}><polyline points="20 6 9 17 4 12"/></Ico>;
const IcoLink      = (p) => <Ico {...p}><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></Ico>;
const IcoCopy      = (p) => <Ico {...p}><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></Ico>;
const IcoArrowR    = (p) => <Ico {...p}><line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/></Ico>;
const IcoZap       = (p) => <Ico {...p}><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></Ico>;
const IcoPackage   = (p) => <Ico {...p}><line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 002 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></Ico>;
const IcoAward     = (p) => <Ico {...p}><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></Ico>;
const IcoX         = (p) => <Ico {...p}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></Ico>;
const IcoPlus      = (p) => <Ico {...p}><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></Ico>;

// ── Shared UI ─────────────────────────────────────────────────────────────
// Turn existing data tables into labeled mobile cards without losing their
// native table semantics, row keys, expanded record contents or actions.
function AffiliateTable({ children, className = '', ...props }) {
  const parts = Children.toArray(children);
  const head = parts.find(node => isValidElement(node) && node.type === 'thead');
  const headRow = head && Children.toArray(head.props.children).find(node=>isValidElement(node) && node.type === 'tr');
  const labels = headRow ? Children.toArray(headRow.props.children).map(node => {
    const value = node.props?.children;
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }) : [];
  const row = node => {
    if (!isValidElement(node)) return node;
    if (node.type === Fragment) return cloneElement(node, {}, Children.map(node.props.children,row));
    if (node.type !== 'tr') return node;
    let idx=0;
    return cloneElement(node,{role:'row'},Children.map(node.props.children,cell=>{
      if (!isValidElement(cell)||cell.type!=='td') return cell;
      const label=labels[idx++] || '';
      const expanded=Number(cell.props.colSpan)>1;
      return cloneElement(cell,{role:'cell', 'data-label':expanded?undefined:label,
        className:[cell.props.className||'',expanded?'affiliate-expanded-cell':label?'':'affiliate-row-actions'].join(' ')});
    }));
  };
  return <table {...props} role="table" className={['affiliate-table',className].join(' ')}>{parts.map(node=>isValidElement(node)&&node.type==='tbody'
    ? cloneElement(node,{role:'rowgroup'},Children.map(node.props.children,row)):node)}</table>;
}
const Card = ({ children, className = '', header }) => (
  <div className={['affiliate-card', className].join(' ')}>{header}{children}</div>
);
const CardHeader = ({ icon: IconComp, title, right }) => (
  <div className="affiliate-card-header">
    <div className="flex items-center gap-2.5">
      {IconComp && <IconComp size={16} cls="text-fg-orange-muted" />}
      <h3 className="affiliate-card-title">{title}</h3>
    </div>
    {right}
  </div>
);
const StatTile = ({ label, value, sub, icon: IconComp, color = 'text-fg-orange-muted' }) => (
  <Card>
    <div className="flex items-start justify-between mb-3">
      <div className={`p-2 rounded-xl bg-current/10 ${color}`}>
        {IconComp && <IconComp size={16} cls={color} />}
      </div>
    </div>
    <p className="affiliate-stat-amount">{value}</p>
    <p className="text-xs text-fg-gray-muted font-medium">{label}</p>
    {sub && <p className="text-[11px] text-fg-gray mt-0.5">{sub}</p>}
  </Card>
);
const Btn = ({ children, onClick, variant = 'primary', className = '', disabled = false, ...rest }) => {
  const v = { primary: 'affiliate-button-primary', secondary: 'affiliate-button-secondary', ghost: 'affiliate-button-secondary' };
  return (
    <button onClick={onClick} disabled={disabled}
      className={['affiliate-button', v[variant], className].join(' ')}
      {...rest} data-track="ui.911eb77e84.1">{children}</button>
  );
};
const Badge = ({ text, color = 'orange' }) => {
  const m = { orange: 'bg-orange-500/15 text-fg-orange-muted', green: 'bg-emerald-500/15 text-fg-emerald-muted', gray: 'bg-surf-gray-700/40 text-fg-gray-muted', yellow: 'bg-yellow-500/15 text-fg-yellow-muted', red: 'bg-red-500/15 text-fg-red-muted', blue: 'bg-blue-500/15 text-fg-blue-muted' };
  return <span className={['affiliate-badge',m[color] || m.gray].join(' ')}>{text}</span>;
};

// G14-B4 repeat (D-909): a failed card load renders this instead of
// failing open to an empty state. The message names the section; Retry
// re-runs that section's loader only.
const LoadErrorState = ({ message, retryLabel, onRetry }) => (
  <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-900/60 bg-red-500/14 px-3 py-2.5">
    <p className="text-xs text-fg-red">{message}</p>
    <button type="button" onClick={onRetry} className="shrink-0 text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.73">{retryLabel}</button>
  </div>
);

// ── Helpers ───────────────────────────────────────────────────────────────
const fmt$ = value => affiliateMinor(value, 'USD');
const fmtProduct = (value, currency) => affiliateMinor(value, currency || null);
const fmtPct = value => value !== null && value !== undefined && String(value).trim() !== '' && Number.isFinite(Number(value))
  ? Number(value).toFixed(1) + '%' : '—';
const fmtNum = affiliateNumber;

const payoutStatusColor = (s) => ({ pending: 'yellow', processing: 'blue', completed: 'green', failed: 'red' }[s] || 'gray');

// ── Sparkline ─────────────────────────────────────────────────────────────
function Sparkline({ data, valueKey, color = '#f97316', height = 48, noDataText = 'No data yet' }) {
  const fillId = useId().replace(/:/g, '');
  if (!data?.length || data.some(d => d[valueKey] == null || !Number.isFinite(Number(d[valueKey])))) return <div className="h-12 flex items-center justify-center text-gray-700 text-xs">{noDataText}</div>;
  const vals = data.map(d => Number(d[valueKey]));
  const max = Math.max(...vals, 0.01);
  if (vals.length === 1) return <svg viewBox={"0 0 300 "+height} className="w-full" aria-hidden="true"><circle cx="150" cy={height/2} r="3.5" fill={color} /></svg>;
  const pts = vals.map((v, i) => {
    const x = (vals.length === 1 ? 0.5 : i / (vals.length - 1)) * 300;
    const y = height - (v / max) * (height - 4) - 2;
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg viewBox={`0 0 300 ${height}`} className="w-full" preserveAspectRatio="none">
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={`0,${height} ${pts} 300,${height}`} fill={'url(#'+fillId+')'} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ── Funnel bar ────────────────────────────────────────────────────────────
function FunnelBar({ label, count, pct, color }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-28 text-xs text-fg-gray-muted shrink-0 capitalize">{label.replace(/_/g, ' ')}</span>
      <div className="flex-1 h-5 bg-surf-gray-800 rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(100, Math.max(Number(pct) || 0, 0))}%`, backgroundColor: color }} />
      </div>
      <span className="w-14 text-xs text-fg-white text-end shrink-0">{fmtNum(count)}</span>
      <span className="w-12 text-[10px] text-fg-gray-muted text-end shrink-0">{fmtPct(pct)}</span>
    </div>
  );
}

// ── Modal ─────────────────────────────────────────────────────────────────
function Modal({ open, onClose, title, children, busy = false }) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    if (!open || !element) return undefined;
    const previous = document.activeElement;
    const priorOverflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      if (element.open) element.close();
      document.body.style.overflow = priorOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className="affiliate-modal" aria-labelledby={titleId}
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      onClick={e => { if (e.target === ref.current && !busy) {
        const rect = ref.current.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) onClose();
      } }}>
      <div className="affiliate-card-header">
        <h2 className="affiliate-card-title" id={titleId}>{title}</h2>
        <button type="button" disabled={busy} onClick={onClose} aria-label={t('common.close')} className="affiliate-button affiliate-button-secondary" data-track="ui.911eb77e84.2"><IcoX size={16} aria-hidden="true" /></button>
      </div>
      {children}
    </dialog>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────
export default function AffiliateDashboardPage() {
  const { user } = useAuth();
  return <AffiliateSession key={JSON.stringify([user?.id, user?.role])} />;
}
function AffiliateSession() {
  const [programPreference, setProgramPreference] = useState(null);
  const [view,setView] = useState('overview');
  const payoutAttempts=useRef(new Map());
  const payoutKeys=useRef(createStableIdempotencyKeyStore());
  return <AffiliateWorkspace key={programPreference ?? 'default'} programPreference={programPreference} onProgramChange={setProgramPreference}
    view={view} setView={setView} payoutAttempts={payoutAttempts} payoutKeys={payoutKeys} />;
}
function AffiliateWorkspace({ programPreference, onProgramChange, view, setView, payoutAttempts, payoutKeys }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const accessProjection = useAccessProjection(user);
  const [programRevision, setProgramRevision] = useState(0);
  const [mutationBusy, setMutationBusy] = useState(false);
  const mutationLock = useRef(false);
  const mounted = useRef(false);
  const reads = useRef(createAffiliateReadScope());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; reads.current.invalidateAll(); }; }, []);
  const acquireMutation = useCallback(() => {
    if (!mounted.current || mutationLock.current) return false;
    mutationLock.current = true; setMutationBusy(true); return true;
  }, []);
  const releaseMutation = useCallback(() => {
    mutationLock.current = false; if (mounted.current) setMutationBusy(false);
  }, []);
  const beginRead = useCallback(key => {
    const current = reads.current.begin(key);
    return () => mounted.current && current();
  }, []);
  const [stats, setStats]             = useState(null);
  const [programs, setPrograms]       = useState([]);
  const [selectedProgram, setSelected] = useState(null);
  const [metrics, setMetrics]         = useState([]);
  const [funnel, setFunnel]           = useState(null);
  const [topProducts, setTopProducts] = useState([]);
  const [payouts, setPayouts]         = useState([]);
  const [sources, setSources]         = useState(null);
  const [loading, setLoading]         = useState(true);
  // G14-B4 repeat (D-909): per-section load failures, keyed by section
  // (overview, links, attribution, statements, statementDetail,
  // supplierOrders, supplierOrderDetail). A failed load still clears its
  // data so a card never shows another program's stale rows; the card
  // renders a distinct error with a retry instead of an empty state.
  const [loadErrors, setLoadErrors]   = useState({});
  const [analyticsLoading, setALoad]  = useState(true);
  const [days, setDays]               = useState(30);
  const [showCreateModal, setCreate]  = useState(false);
  const [showPayoutModal, setPayout]  = useState(false);
  const [showTermsModal, setShowTerms] = useState(false);
  const [createForm, setCreateForm]   = useState({ program_type: 'custom' });
  const [creating, setCreating]       = useState(false);
  const [requestingPayout, setReqPayout] = useState(false);
  // G15-A17 (D-903): the payout modal lets the owner pick the claim
  // period (a month, default current) or claim all unclaimed commissions
  // instead of only the current month's.
  const [payoutMonth, setPayoutMonth] = useState(() => {
    const now = new Date();
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  });
  const [payoutClaimAll, setPayoutClaimAll] = useState(false);
  const [partnerRequest, setPartnerRequest] = useState(null);
  const [partnerRequestBusy, setPartnerRequestBusy] = useState(false);
  const [partnerRequestError, setPartnerRequestError] = useState(false);
  const [partnerRequestLoading, setPartnerRequestLoading] = useState(true);
  const [overviewRestricted, setOverviewRestricted] = useState(false);
  const [attributionLoading, setAttributionLoading] = useState(true);
  const [partnerRequestRetry, setPartnerRequestRetry] = useState(0);
  // Slice 6a (D-812..D-816): enrollment terms + eligibility, and the
  // readiness checklist actions for the selected program.
  const [eligibility, setEligibility] = useState(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityRetry,setEligibilityRetry] = useState(0);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [affiliateIdDraft, setAffiliateIdDraft] = useState('');
  const [savingAffiliateId, setSavingAffiliateId] = useState(false);
  const [acceptingTerms, setAcceptingTerms] = useState(false);
  // Slice 6b (D-817..D-822): managed referral links for the selected
  // program, with campaign labels, archive, and attribution preview.
  const [referralLinks, setReferralLinks] = useState([]);
  const [linksLoading, setLinksLoading] = useState(true);
  const [newLinkLabel, setNewLinkLabel] = useState('');
  const [creatingLink, setCreatingLink] = useState(false);
  const [renamingLinkId, setRenamingLinkId] = useState(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [linkPreview, setLinkPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [showArchivedLinks, setShowArchivedLinks] = useState(false);
  // G15-A18 (D-917): retired links render in their own read-only
  // section, collapsed by default like the archived one.
  const [showRetiredLinks, setShowRetiredLinks] = useState(false);
  // Slice 6c (D-823..D-826): referral outcomes, campaign performance,
  // reversal, and correction requests for the selected program.
  const [referralPerformance, setReferralPerformance] = useState(null);
  const [referralAttributions, setReferralAttributions] = useState([]);
  const [outcomesLinkId, setOutcomesLinkId] = useState(null);
  const [reverseOpenId, setReverseOpenId] = useState(null);
  const [reverseDraft, setReverseDraft] = useState({});
  const [correctionOpenId, setCorrectionOpenId] = useState(null);
  const [correctionDraft, setCorrectionDraft] = useState({});
  // Slice 6d (D-828..D-829): earnings statements for the selected program.
  const [statements, setStatements] = useState([]);
  const [statementsLoading, setStatementsLoading] = useState(true);
  const [statementsStatus, setStatementsStatus] = useState('');
  const [expandedStatementId, setExpandedStatementId] = useState(null);
  const [statementDetail, setStatementDetail] = useState(null);
  const [statementDetailLoading, setStatementDetailLoading] = useState(false);

  // Slice 6e (D-833/D-835): supplier order inbox for the selected
  // program. Orders attributable to the program via the commission
  // rule, with the program's own lines only.
  const [supplierOrders, setSupplierOrders] = useState([]);
  const [supplierOrdersLoading, setSupplierOrdersLoading] = useState(true);
  const [supplierOrdersStatus, setSupplierOrdersStatus] = useState('');
  const [expandedSupplierOrderId, setExpandedSupplierOrderId] = useState(null);
  const [supplierOrderDetail, setSupplierOrderDetail] = useState(null);
  const [supplierOrderDetailLoading, setSupplierOrderDetailLoading] = useState(false);

  // Slice 6e (D-834): accept/decline for the expanded supplier order.
  // Declining requires a stored reason; the form mirrors the 6c
  // reversal form (draft keyed by order id).
  const [declineOpenId, setDeclineOpenId] = useState(null);
  const [declineDraft, setDeclineDraft] = useState({});
  const [decidingOrder, setDecidingOrder] = useState(false);
  const [decideError, setDecideError] = useState('');

  // Slice 6f (D-838/D-839): mark the expanded order as shipped, or
  // update its tracking number while it is processing. Draft keyed by
  // order id, mirroring the decline form.
  const [shipDraft, setShipDraft] = useState({});
  const [shippingOrder, setShippingOrder] = useState(false);
  const [shipError, setShipError] = useState('');

  // Slice 6f (D-840): fulfill lines of the expanded order. Draft keyed
  // by line id, mirroring the ship form.
  const [fulfillDraft, setFulfillDraft] = useState({});
  const [fulfilling, setFulfilling] = useState(false);
  const [fulfillError, setFulfillError] = useState('');

  // Slice 6f (D-841): flag a delay on the expanded order. Draft keyed
  // by order id, mirroring the escalation form.
  const [delayDraft, setDelayDraft] = useState({});
  const [delaying, setDelaying] = useState(false);
  const [delayError, setDelayError] = useState('');

  // Slice 6h (D-867/D-869): supplier returns for the selected program.
  // The list is the review queue; the detail carries the stored
  // eligibility facts (order state, delivered/shipped stamps, line
  // quantities against fulfilled units) and the event timeline.
  const [supplierReturns, setSupplierReturns] = useState([]);
  const [supplierReturnsLoading, setSupplierReturnsLoading] = useState(true);
  const [supplierReturnsStatus, setSupplierReturnsStatus] = useState('');
  const [expandedSupplierReturnId, setExpandedSupplierReturnId] = useState(null);
  const [supplierReturnDetail, setSupplierReturnDetail] = useState(null);
  const [supplierReturnDetailLoading, setSupplierReturnDetailLoading] = useState(false);

  // Slice 6h (D-867): approve/decline for the expanded return.
  // Declining requires a stored note; the form mirrors the 6e
  // order-decline form (draft keyed by return id).
  const [returnDeclineOpenId, setReturnDeclineOpenId] = useState(null);
  const [returnDeclineDraft, setReturnDeclineDraft] = useState({});
  const [decidingReturn, setDecidingReturn] = useState(false);
  const [returnDecideError, setReturnDecideError] = useState('');

  // Slice 6h (D-868): replacement coordination for a received return.
  // Drafts keyed by return id, mirroring the kit item picker: the
  // supplier searches the catalog for a replacement product or picks
  // one of the program's active kits, then ships it as its own
  // shipment once the goods are in hand.
  const [replacementDraft, setReplacementDraft] = useState({});
  const [replacementResults, setReplacementResults] = useState({});
  const [replacementPicked, setReplacementPicked] = useState({});
  const [recordingReplacement, setRecordingReplacement] = useState(false);
  const [replacementError, setReplacementError] = useState('');
  const [replacementShipDraft, setReplacementShipDraft] = useState({});
  const [shippingReplacement, setShippingReplacement] = useState(false);
  const [replacementShipError, setReplacementShipError] = useState('');
  const [deliveringReplacement, setDeliveringReplacement] = useState(false);

  // Slice 6h (D-869): the supplier confirms receipt of a shipped-back
  // return. The note is optional and lands on the timeline event.
  const [receiveDraft, setReceiveDraft] = useState({});
  const [receivingReturn, setReceivingReturn] = useState(false);
  const [receiveError, setReceiveError] = useState('');

  // Slice 6g (D-860): supplier-built skill kits for the selected
  // program. Kits are bundles of live marketplace products; prices
  // re-resolve on every read, so the list never shows a stored price.
  const [supplierKits, setSupplierKits] = useState([]);
  const [supplierKitsLoading, setSupplierKitsLoading] = useState(true);
  const [expandedKitId, setExpandedKitId] = useState(null);
  const [kitDetail, setKitDetail] = useState(null);
  const [kitDetailLoading, setKitDetailLoading] = useState(false);
  const [newKitName, setNewKitName] = useState('');
  const [newKitDescription, setNewKitDescription] = useState('');
  const [creatingKit, setCreatingKit] = useState(false);
  const [kitError, setKitError] = useState('');
  const [kitItemSearch, setKitItemSearch] = useState({});
  const [kitItemResults, setKitItemResults] = useState({});
  const [kitItemPicked, setKitItemPicked] = useState({});
  const [kitItemQuantity, setKitItemQuantity] = useState({});
  const [addingKitItem, setAddingKitItem] = useState(false);
  const [kitItemError, setKitItemError] = useState('');
  // Slice 6g (D-861): per-line substitution drafts, keyed by kit item
  // id. A substitution is recorded, never silently applied: the buyer
  // sees the original line, the swap, and the reason.
  const [kitSubSearch, setKitSubSearch] = useState({});
  const [kitSubResults, setKitSubResults] = useState({});
  const [kitSubPicked, setKitSubPicked] = useState({});
  const [kitSubReason, setKitSubReason] = useState({});
  const [recordingSub, setRecordingSub] = useState(false);
  const [kitSubError, setKitSubError] = useState('');
  // Slice 6g (D-862): affiliate fallback label + program drafts,
  // keyed by kit id. An untouched input shows the stored value, so
  // the supplier only edits what they mean to change.
  const [newKitFallbackLabel, setNewKitFallbackLabel] = useState('');
  const [newKitFallbackProgramId, setNewKitFallbackProgramId] = useState('');
  const [kitFallbackDraft, setKitFallbackDraft] = useState({});
  const [savingKitFallback, setSavingKitFallback] = useState(false);
  const [kitFallbackError, setKitFallbackError] = useState('');
  // G15-781 (D-1931): the kit skill picker. The create form holds one
  // picked skill; the detail holds one per kit id, mirroring the kit
  // item picker. Skills come from the public GET /helpers/skills search.
  const [newKitSkillSearch, setNewKitSkillSearch] = useState('');
  const [newKitSkillResults, setNewKitSkillResults] = useState([]);
  const [newKitSkillPicked, setNewKitSkillPicked] = useState(null);
  const [kitSkillSearch, setKitSkillSearch] = useState({});
  const [kitSkillResults, setKitSkillResults] = useState({});
  const [kitSkillPicked, setKitSkillPicked] = useState({});
  const [kitSkillError, setKitSkillError] = useState('');
  // G15-B16: skill search is debounced and sequence-guarded (the home
  // autocomplete pattern: 220ms timer plus a cancelled flag), and a
  // failed search says so instead of silently reading as no matches.
  const [newKitSkillSearching, setNewKitSkillSearching] = useState(false);
  const [newKitSkillSearchFailed, setNewKitSkillSearchFailed] = useState(false);
  const [kitSkillSearching, setKitSkillSearching] = useState({});
  const [kitSkillSearchFailed, setKitSkillSearchFailed] = useState({});
  const newKitSkillSeqRef = useRef(0);
  const newKitSkillTimerRef = useRef(null);
  const kitSkillSeqRef = useRef({});
  const kitSkillTimerRef = useRef({});
  const [savingKitSkill, setSavingKitSkill] = useState(false);
  // Slice 6g (D-863): per-kit inventory, derived live from the
  // catalog by GET .../kits/:kitId/inventory. Stock is never stored,
  // so the view re-reads whenever the kit changes.
  const [kitInventory, setKitInventory] = useState(null);
  const [kitInventoryLoading, setKitInventoryLoading] = useState(false);

  // Slice 7a (D-872..D-877): supplier catalog maintenance for the
  // selected program. The catalog is the program's kits plus the live
  // products their lines point at; per-item stock, lead time, and
  // pause live on the program row and are edited from the profile.
  const [catalogItems, setCatalogItems] = useState([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogQuality, setCatalogQuality] = useState(null);
  const [catalogQualityLoading, setCatalogQualityLoading] = useState(true);

  // Slice 7b (796-800, D-878..D-882): partner offboarding. The
  // checklist derives live on the server on every read; the close is
  // an explicit, confirmed, irreversible action with a reason and a
  // stored receipt that stays readable on the program afterward.
  const [offboarding, setOffboarding] = useState(null);
  const [offboardingLoading, setOffboardingLoading] = useState(true);
  const [offboardingError, setOffboardingError] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [closeAck, setCloseAck] = useState(false);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closingProgram, setClosingProgram] = useState(false);
  const [closeError, setCloseError] = useState('');
  const [selectedCatalogItem, setSelectedCatalogItem] = useState(null);
  const [catalogProfileLoading, setCatalogProfileLoading] = useState(false);
  const [catalogProfileId, setCatalogProfileId] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [stockDraft, setStockDraft] = useState('');
  const [leadTimeDraft, setLeadTimeDraft] = useState('');
  const [pauseReasonDraft, setPauseReasonDraft] = useState('');
  const [kitPauseReasonDraft, setKitPauseReasonDraft] = useState('');
  const [savingCatalogItem, setSavingCatalogItem] = useState(false);

  // Slice 6e (D-837): escalate a stuck order to support/ops. Draft
  // keyed by order id, mirroring the decline form.
  const [escalateOpenId, setEscalateOpenId] = useState(null);
  const [escalateDraft, setEscalateDraft] = useState({});
  const [escalating, setEscalating] = useState(false);
  const [escalateError, setEscalateError] = useState('');

  // Slice 6d (D-830): earnings adjustment history for the selected program.
  // Read-only union over stored records (refund voids, payout failures,
  // attribution reversals, decided correction requests); no new writes.
  const [adjustments, setAdjustments] = useState([]);
  const [adjustmentsLoading, setAdjustmentsLoading] = useState(true);
  const [adjustmentsKind, setAdjustmentsKind] = useState('');

  // Slice 6d (D-830): a stored reason code reads as a sentence; a stored
  // free-text reason is shown as stored, never invented.
  const adjustmentReasonLabel = (entry) => {
    if (entry.reason_text) return entry.reason_text;
    if (!entry.reason_code) return '';
    if (entry.reason_code === 'order_refunded') return t('affiliateDashboard.adjustments.reasonLabels.order_refunded');
    if (entry.reason_code === 'duplicate_voided') return t('affiliateDashboard.adjustments.reasonLabels.duplicate_voided');
    if (entry.reason_code === 'all_commissions_voided_by_refund') return t('affiliateDashboard.statements.failedReasons.allCommissionsVoided');
    return entry.reason_code;
  };

  // Slice 6d (D-829): a stored failure code reads as a sentence; an
  // unknown code is shown as stored, never invented.
  const failedReasonLabel = (reason) => {
    if (!reason) return '';
    if (reason === 'all_commissions_voided_by_refund') return t('affiliateDashboard.statements.failedReasons.allCommissionsVoided');
    return reason;
  };

  // G-23: creating a program requires helper.offer_services (the server
  // 403s otherwise). While the projection is still loading the button
  // stays, so a helper is never stranded by a slow projection read; once
  // it is ready and the capability is absent, the button is not offered
  // and the invite-only path is shown instead. The server still enforces.
  const projectionReady = accessProjection?.status === ACCESS_PROJECTION_STATES.ready;
  const canCreateProgram = Boolean(
    projectionReady && accessProjection.access?.personal?.includes('helper.offer_services'),
  );

  useEffect(() => {
    const current = beginRead('partnerRequest');
    setPartnerRequestLoading(true);
    listMyProvisioningRequests()
      .then(d => { if (current()) { setPartnerRequest((d.requests || []).find(r => r.kind === 'partner_application' && r.status === 'pending') || null); setPartnerRequestError(false); } })
      .catch(() => { if (current()) { setPartnerRequest(null); setPartnerRequestError(true); } })
      .finally(() => { if (current()) setPartnerRequestLoading(false); });
  }, [partnerRequestRetry, beginRead]);

  const requestPartnerAccess = async () => {
    if (partnerRequestBusy || partnerRequestLoading || partnerRequestError || partnerRequest) return;
    if (!acquireMutation()) return;
    setPartnerRequestBusy(true);
    try {
      const { request } = await createPartnerApplicationRequest();
      setPartnerRequest(request || null);
      toast.success(t('affiliateDashboard.partner.requested'));
    } catch {
      toast.error(t('affiliateDashboard.errors.createProgram'));
    } finally {
      releaseMutation();
      setPartnerRequestBusy(false);
    }
  };

  // ── Load overview ──────────────────────────────────────────────────────
  const loadOverview = useCallback(async () => {
    reads.current.invalidateAll(['partnerRequest','eligibility']);
    const current = beginRead('overview');
    setLoading(true); setOverviewRestricted(false);
    setExpandedStatementId(null);setStatementDetail(null);setExpandedSupplierOrderId(null);setSupplierOrderDetail(null);setExpandedSupplierReturnId(null);setSupplierReturnDetail(null);setExpandedKitId(null);setKitDetail(null);setKitInventory(null);setSelectedCatalogItem(null);setLinkPreview(null);
    setLinksLoading(true); setAttributionLoading(true); setALoad(true); setStatementsLoading(true); setSupplierOrdersLoading(true); setSupplierReturnsLoading(true); setSupplierKitsLoading(true); setCatalogLoading(true); setCatalogQualityLoading(true); setOffboardingLoading(true); setAdjustmentsLoading(true); setDisputesLoading(true);
    try {
      const outcomes = await Promise.allSettled([
        api.get('/affiliate/stats/all'), api.get('/affiliate'), api.get('/affiliate/schedule'),
      ]);
      if (!current()) return;
      if (outcomes.every(result => result.status === 'rejected' && result.reason?.response?.status === 403)) {
        setOverviewRestricted(true); setLoadErrors(prev=>({...prev, overview:false}));
        setStats(null); setPrograms([]); setPayouts([]); setSelected(null); return;
      }
      if (outcomes.some(result => result.status !== 'fulfilled')) throw new Error('overview');
      const [statsRes, progsRes, payoutsRes] = outcomes.map(result=>result.value);
      if (!statsRes.data?.data || !Array.isArray(progsRes.data?.data) || !Array.isArray(payoutsRes.data?.data)) throw new Error('overview');
      setStats(statsRes.data.data); setPrograms(progsRes.data.data); setPayouts(payoutsRes.data.data);
      setLoadErrors((prev) => ({ ...prev, overview: false }));
      setProgramRevision(n=>n+1);
      setSelected(prev => {
        const wanted = prev?.id ?? programPreference;
        return wanted == null ? progsRes.data.data[0] || null : progsRes.data.data.find(p => String(p.id) === String(wanted)) || null;
      });
    } catch {
      if (!current()) return;
      setStats(null); setPrograms([]); setPayouts([]); setSelected(null);
      setLoadErrors(prev=>({...prev,overview:true}));
    } finally { if (current()) setLoading(false); }
  }, [beginRead, programPreference]);

  useEffect(() => { loadOverview(); }, [loadOverview]);

  // ── Load program analytics when selection or days changes ──────────────
  const loadAnalytics = useCallback(async (id, period) => {
    const current = beginRead('analytics');
    setALoad(true); setLoadErrors(prev=>({...prev, analytics:false}));
    setMetrics([]); setFunnel(null); setTopProducts([]); setSources(null);
    try {
      const base = '/affiliate/' + id + '/analytics/';
      const [m, f, p, src] = await Promise.all([
        api.get(base+'metrics', { params: { days: period } }),
        api.get(base+'funnel', { params: { days: period } }),
        api.get(base+'products', { params: { days: period, limit: 8 } }),
        api.get(base+'sources', { params: { days: period } }),
      ]);
      if (!current()) return;
      if (!Array.isArray(m.data?.metrics) || !Array.isArray(p.data?.top_products) || !f.data || !src.data) throw new Error('analytics');
      setMetrics(m.data.metrics); setFunnel(f.data); setTopProducts(p.data.top_products); setSources(src.data);
    } catch { if (current()) setLoadErrors(prev=>({...prev,analytics:true})); }
    finally { if (current()) setALoad(false); }
  }, [beginRead]);
  useEffect(() => { if (selectedProgram?.id) loadAnalytics(selectedProgram.id, days); }, [selectedProgram?.id, programRevision, days, loadAnalytics]);

  // ── Load referral links when the selection changes ───────────────────
  const loadReferralLinks = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('links');
    setReferralLinks([]);
    setLoadErrors(prev=>({...prev,links:false}));
    setLinksLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/referral-links`, { params: { includeArchived: 1 } });
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setReferralLinks(r.data.data || []);
      setLoadErrors((prev) => ({ ...prev, links: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,links:true}));
      setReferralLinks([]);
      setLoadErrors((prev) => ({ ...prev, links: true }));
    } finally {
      if (current()) setLinksLoading(false);
    }
  }, [beginRead]);

  // Slice 6c (D-823..D-826): outcomes + performance ride the same
  // selection change as the links. A failed load clears to empty rather
  // than showing stale numbers from another program.
  const loadReferralAttributionData = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('attribution');
    setReferralPerformance(null); setReferralAttributions([]);
    setLoadErrors(prev=>({...prev,attribution:false}));
    setAttributionLoading(true);
    try {
      const [perf, attrs] = await Promise.all([
        api.get(`/affiliate/${programId}/referral-performance`),
        api.get(`/affiliate/${programId}/referral-attributions`),
      ]);
      if (!current()) return;
      if (!Array.isArray(perf.data?.data?.links) || !perf.data.data.totals || !Array.isArray(attrs.data?.data)) throw new Error("attribution");
      setReferralPerformance(perf.data.data);
      setReferralAttributions(attrs.data.data || []);
      setLoadErrors((prev) => ({ ...prev, attribution: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,attribution:true}));
      setReferralPerformance(null);
      setReferralAttributions([]);
      setLoadErrors((prev) => ({ ...prev, attribution: true }));
    } finally {
      if (current()) setAttributionLoading(false);
    }
  }, [beginRead]);

  // Slice 6d (D-828..D-829): statements ride the same selection change
  // as the links. A failed load clears to empty rather than showing stale
  // rows from another program.
  const loadStatements = useCallback(async (programId, status = '') => {
    if (!programId) return;
    const current = beginRead('statements');
    setStatements([]);
    setLoadErrors(prev=>({...prev,statements:false}));
    setStatementsLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/statements`, { params: status ? { status } : {} });
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setStatements(r.data.data || []);
      setLoadErrors((prev) => ({ ...prev, statements: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,statements:true}));
      setStatements([]);
      setLoadErrors((prev) => ({ ...prev, statements: true }));
    } finally {
      if (current()) setStatementsLoading(false);
    }
  }, [beginRead]);

  const loadStatementDetail = useCallback(async (programId, payoutId) => {
    const current = beginRead('statementDetail');
    setStatementDetail(null);
    setLoadErrors(prev=>({...prev,statementDetail:false}));
    setStatementDetailLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/statements/${payoutId}`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setStatementDetail(r.data.data || null);
      setLoadErrors((prev) => ({ ...prev, statementDetail: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,statementDetail:true}));
      setStatementDetail(null);
      setLoadErrors((prev) => ({ ...prev, statementDetail: true }));
    } finally {
      if (current()) setStatementDetailLoading(false);
    }
  }, [beginRead]);

  const toggleStatementDetail = useCallback(async (programId, payoutId) => {
    reads.current.invalidate('statementDetail');
    setDisputeReason('wrong_total'); setDisputeDescription('');
    if (expandedStatementId === String(payoutId)) {
      setExpandedStatementId(null);
      setStatementDetail(null);
      return;
    }
    setExpandedStatementId(String(payoutId));
    setStatementDetail(null);
    await loadStatementDetail(programId, payoutId);
  }, [expandedStatementId, loadStatementDetail]);

  // Slice 6e (D-833/D-835): supplier orders ride the same selection
  // change as the statements. A failed load clears to empty rather
  // than showing stale rows from another program.
  const loadSupplierOrders = useCallback(async (programId, status = '') => {
    if (!programId) return;
    const current = beginRead('supplierOrders');
    setSupplierOrders([]);
    setLoadErrors(prev=>({...prev,supplierOrders:false}));
    setSupplierOrdersLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/supplier-orders`, { params: status ? { status } : {} });
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setSupplierOrders(r.data.data || []);
      setLoadErrors((prev) => ({ ...prev, supplierOrders: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,supplierOrders:true}));
      setSupplierOrders([]);
      setLoadErrors((prev) => ({ ...prev, supplierOrders: true }));
    } finally {
      if (current()) setSupplierOrdersLoading(false);
    }
  }, [beginRead]);

  const loadSupplierOrderDetail = useCallback(async (programId, orderId) => {
    const current = beginRead('supplierOrderDetail');
    setSupplierOrderDetail(null);
    setLoadErrors(prev=>({...prev,supplierOrderDetail:false}));
    setSupplierOrderDetailLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/supplier-orders/${orderId}`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setSupplierOrderDetail(r.data.data || null);
      setLoadErrors((prev) => ({ ...prev, supplierOrderDetail: false }));
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,supplierOrderDetail:true}));
      setSupplierOrderDetail(null);
      setLoadErrors((prev) => ({ ...prev, supplierOrderDetail: true }));
    } finally {
      if (current()) setSupplierOrderDetailLoading(false);
    }
  }, [beginRead]);

  const toggleSupplierOrderDetail = useCallback(async (programId, orderId) => {
    reads.current.invalidate('supplierOrderDetail');
    if (expandedSupplierOrderId === String(orderId)) {
      setExpandedSupplierOrderId(null);
      setSupplierOrderDetail(null);
      return;
    }
    setExpandedSupplierOrderId(String(orderId));
    setSupplierOrderDetail(null);
    await loadSupplierOrderDetail(programId, orderId);
  }, [expandedSupplierOrderId, loadSupplierOrderDetail]);

  // Slice 6e (D-834): accept or decline the expanded order. The list
  // and the detail are reloaded after the decision so the decision
  // badge and the stored reason render from the server, never from a
  // local guess. A failed decision keeps the form open with the error.
  const decideSupplierOrder = useCallback(async (programId, orderId, decision, reason) => {
    if (decision === 'decline' && !(reason || '').trim()) {
      setDecideError(t('affiliateDashboard.supplierOrders.declineReasonRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setDecidingOrder(true);
    setDecideError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/${decision}`, reason !== undefined ? { reason } : {});
      setDeclineOpenId(null);
      setDeclineDraft((d) => ({ ...d, [orderId]: '' }));
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch {
      setDecideError(t('affiliateDashboard.supplierOrders.decideFailed'));
    } finally {
      releaseMutation();
      setDecidingOrder(false);
    }
  }, [loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  // Slice 6h (D-867/D-869): supplier returns ride the same selection
  // change as the supplier orders. A failed load clears to empty
  // rather than showing stale rows from another program.
  const loadSupplierReturns = useCallback(async (programId, status = '') => {
    if (!programId) return;
    const current = beginRead('supplierReturns');
    setSupplierReturns([]);
    setLoadErrors(prev=>({...prev,supplierReturns:false}));
    setSupplierReturnsLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/supplier-returns`, { params: status ? { status } : {} });
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setSupplierReturns(r.data.data || []);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,supplierReturns:true}));
      setSupplierReturns([]);
    } finally {
      if (current()) setSupplierReturnsLoading(false);
    }
  }, [beginRead]);

  const loadSupplierReturnDetail = useCallback(async (programId, returnId) => {
    const current = beginRead('supplierReturnDetail');
    setSupplierReturnDetail(null);
    setLoadErrors(prev=>({...prev,supplierReturnDetail:false}));
    setSupplierReturnDetailLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/supplier-returns/${returnId}`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setSupplierReturnDetail(r.data.data || null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,supplierReturnDetail:true}));
      setSupplierReturnDetail(null);
    } finally {
      if (current()) setSupplierReturnDetailLoading(false);
    }
  }, [beginRead]);

  const toggleSupplierReturnDetail = useCallback(async (programId, returnId) => {
    reads.current.invalidate('supplierReturnDetail');
    if (expandedSupplierReturnId === String(returnId)) {
      setExpandedSupplierReturnId(null);
      setSupplierReturnDetail(null);
      return;
    }
    setExpandedSupplierReturnId(String(returnId));
    setSupplierReturnDetail(null);
    await loadSupplierReturnDetail(programId, returnId);
  }, [expandedSupplierReturnId, loadSupplierReturnDetail]);

  // Slice 6h (D-867): approve or decline the expanded return. The
  // list and the detail are reloaded after the decision so the status
  // badge and the stored note render from the server, never from a
  // local guess. A failed decision keeps the form open with the error;
  // a 409 means the return was already decided.
  const decideSupplierReturn = useCallback(async (programId, returnId, decision, note) => {
    if (decision === 'decline' && !(note || '').trim()) {
      setReturnDecideError(t('affiliateDashboard.supplierReturns.declineNoteRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setDecidingReturn(true);
    setReturnDecideError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-returns/${returnId}/${decision}`, note !== undefined ? { note } : {});
      setReturnDeclineOpenId(null);
      setReturnDeclineDraft((d) => ({ ...d, [returnId]: '' }));
      await loadSupplierReturnDetail(programId, returnId);
      await loadSupplierReturns(programId, supplierReturnsStatus);
    } catch (e) {
      setReturnDecideError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierReturns.decideConflict')
        : t('affiliateDashboard.supplierReturns.decideFailed'));
    } finally {
      releaseMutation();
      setDecidingReturn(false);
    }
  }, [loadSupplierReturnDetail, loadSupplierReturns, supplierReturnsStatus, t]);

  // Slice 6h (D-868): record, ship, and deliver a replacement for a
  // received return. The list and the detail are reloaded after each
  // step so the replacement state and the return status render from
  // the server. A 409 means the return is not received, the quantity
  // exceeds what was returned, or a replacement is already active.
  const searchReplacementProducts = useCallback(async (returnId, query) => {
    const current = beginRead('replacementSearch:' + returnId);
    setReplacementResults(prev => ({ ...prev, [returnId]: [] }));
    if (!(query || '').trim()) {
      setReplacementResults((r) => ({ ...r, [returnId]: [] }));
      return;
    }
    try {
      const r = await marketplaceApi.searchProducts(query.trim(), undefined, undefined, undefined, 1, 10);
      if (!current()) return;
      const products = r.data?.data?.products || r.data?.products || [];
      setReplacementResults((prev) => ({ ...prev, [returnId]: products }));
    } catch {
      if (!current()) return;
      setReplacementResults((prev) => ({ ...prev, [returnId]: [] }));
    }
  }, [beginRead]);

  const recordSupplierReturnReplacement = useCallback(async (programId, returnId) => {
    const draft = replacementDraft[returnId] || {};
    const type = draft.type || 'product';
    const quantity = Number(draft.quantity || 1);
    const productId = type === 'product' ? replacementPicked[returnId]?.id : undefined;
    const kitId = type === 'kit' ? draft.kitId : undefined;
    if (type === 'product' && !productId) {
      setReplacementError(t('affiliateDashboard.supplierReturns.replacement.pickProductFirst'));
      return;
    }
    if (type === 'kit' && !kitId) {
      setReplacementError(t('affiliateDashboard.supplierReturns.replacement.pickKitFirst'));
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      setReplacementError(t('affiliateDashboard.supplierReturns.replacement.quantityRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setRecordingReplacement(true);
    setReplacementError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-returns/${returnId}/replacements`, {
        type, productId, kitId, quantity,
      });
      setReplacementDraft((d) => ({ ...d, [returnId]: {} }));
      setReplacementPicked((p) => ({ ...p, [returnId]: null }));
      setReplacementResults((r) => ({ ...r, [returnId]: [] }));
      await loadSupplierReturnDetail(programId, returnId);
      await loadSupplierReturns(programId, supplierReturnsStatus);
    } catch (e) {
      setReplacementError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierReturns.replacement.recordConflict')
        : e?.response?.status === 404
          ? t('affiliateDashboard.supplierReturns.replacement.recordNotFound')
          : t('affiliateDashboard.supplierReturns.replacement.recordFailed'));
    } finally {
      releaseMutation();
      setRecordingReplacement(false);
    }
  }, [replacementDraft, replacementPicked, loadSupplierReturnDetail, loadSupplierReturns, supplierReturnsStatus, t]);

  const shipSupplierReturnReplacement = useCallback(async (programId, returnId, replacementId) => {
    const draft = replacementShipDraft[returnId] || {};
    if (!acquireMutation()) return;
    setShippingReplacement(true);
    setReplacementShipError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-returns/${returnId}/replacements/${replacementId}/ship`, {
        trackingNumber: (draft.trackingNumber || '').trim() || undefined,
      });
      setReplacementShipDraft((d) => ({ ...d, [returnId]: {} }));
      await loadSupplierReturnDetail(programId, returnId);
      await loadSupplierReturns(programId, supplierReturnsStatus);
    } catch (e) {
      setReplacementShipError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierReturns.replacement.shipConflict')
        : t('affiliateDashboard.supplierReturns.replacement.shipFailed'));
    } finally {
      releaseMutation();
      setShippingReplacement(false);
    }
  }, [replacementShipDraft, loadSupplierReturnDetail, loadSupplierReturns, supplierReturnsStatus, t]);

  const deliverSupplierReturnReplacement = useCallback(async (programId, returnId, replacementId) => {
    if (!acquireMutation()) return;
    setDeliveringReplacement(true);
    setReplacementShipError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-returns/${returnId}/replacements/${replacementId}/deliver`, {});
      await loadSupplierReturnDetail(programId, returnId);
      await loadSupplierReturns(programId, supplierReturnsStatus);
    } catch (e) {
      setReplacementShipError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierReturns.replacement.shipConflict')
        : t('affiliateDashboard.supplierReturns.replacement.shipFailed'));
    } finally {
      releaseMutation();
      setDeliveringReplacement(false);
    }
  }, [loadSupplierReturnDetail, loadSupplierReturns, supplierReturnsStatus, t]);

  // Slice 6h (D-869): confirm receipt of a shipped-back return. The
  // detail and the list are reloaded so the status badge and the
  // timeline render from the server. A 409 means the return was not
  // shipped back (or was already received).
  const receiveSupplierReturn = useCallback(async (programId, returnId) => {
    const draft = receiveDraft[returnId] || {};
    if (!acquireMutation()) return;
    setReceivingReturn(true);
    setReceiveError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-returns/${returnId}/receive`, {
        note: (draft.note || '').trim() || undefined,
      });
      setReceiveDraft((d) => ({ ...d, [returnId]: {} }));
      await loadSupplierReturnDetail(programId, returnId);
      await loadSupplierReturns(programId, supplierReturnsStatus);
    } catch (e) {
      setReceiveError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierReturns.receiveConflict')
        : t('affiliateDashboard.supplierReturns.receiveFailed'));
    } finally {
      releaseMutation();
      setReceivingReturn(false);
    }
  }, [receiveDraft, loadSupplierReturnDetail, loadSupplierReturns, supplierReturnsStatus, t]);

  // Slice 6f (D-838/D-839): ship the expanded order, or update the
  // tracking number on a processing order. The detail and the list are
  // reloaded after the ship so the stored shipment state renders from
  // the server. A 409 means the order cannot ship from its current
  // state; the form stays open with that message.
  const shipSupplierOrder = useCallback(async (programId, orderId) => {
    const draft = shipDraft[orderId] || {};
    if (!acquireMutation()) return;
    setShippingOrder(true);
    setShipError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/ship`, {
        trackingNumber: (draft.trackingNumber || '').trim() || undefined,
        carrier: (draft.carrier || '').trim() || undefined,
      });
      setShipDraft((d) => ({ ...d, [orderId]: {} }));
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch (e) {
      setShipError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierOrders.shipConflict')
        : t('affiliateDashboard.supplierOrders.shipFailed'));
    } finally {
      releaseMutation();
      setShippingOrder(false);
    }
  }, [shipDraft, loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  // Slice 6g (D-860): supplier kits ride the same selection change as
  // the supplier orders. A failed load clears to empty rather than
  // showing stale kits from another program.
  const loadSupplierKits = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('supplierKits');
    setSupplierKits([]);
    setLoadErrors(prev=>({...prev,supplierKits:false}));
    setSupplierKitsLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/kits`);
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setSupplierKits(r.data.data || []);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,supplierKits:true}));
      setSupplierKits([]);
    } finally {
      if (current()) setSupplierKitsLoading(false);
    }
  }, [beginRead]);

  const loadSupplierKitDetail = useCallback(async (programId, kitId) => {
    const current = beginRead('kitDetail');
    setKitDetail(null);
    setLoadErrors(prev=>({...prev,kitDetail:false}));
    setKitDetailLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/kits/${kitId}`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setKitDetail(r.data.data || null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,kitDetail:true}));
      setKitDetail(null);
    } finally {
      if (current()) setKitDetailLoading(false);
    }
  }, [beginRead]);

  const loadSupplierKitInventory = useCallback(async (programId, kitId) => {
    const current = beginRead('kitInventory');
    setKitInventory(null);
    setLoadErrors(prev=>({...prev,kitInventory:false}));
    setKitInventoryLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/kits/${kitId}/inventory`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setKitInventory(r.data.data || null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,kitInventory:true}));
      setKitInventory(null);
    } finally {
      if (current()) setKitInventoryLoading(false);
    }
  }, [beginRead]);

  // Slice 7a (D-872): the catalog list and the quality checklist ride
  // the same selection change as the kits. A failed load clears to
  // empty rather than showing another program's catalog.
  const loadCatalogItems = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('catalog');
    setCatalogItems([]); setCatalogTotal(null);
    setLoadErrors(prev=>({...prev,catalog:false}));
    setCatalogLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/catalog/items`);
      if (!current()) return;
      if (!Array.isArray(r.data?.data?.items) || r.data.data.items.some(item=>!item?.program)) throw new Error("catalog");
      setCatalogItems(r.data.data.items);
      setCatalogTotal(r.data.data?.total ?? null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,catalog:true}));
      setCatalogItems([]);
      setCatalogTotal(0);
    } finally {
      if (current()) setCatalogLoading(false);
    }
  }, [beginRead]);

  const loadCatalogQuality = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('catalogQuality');
    setCatalogQuality(null);
    setLoadErrors(prev=>({...prev,catalogQuality:false}));
    setCatalogQualityLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/catalog/quality`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setCatalogQuality(r.data.data || null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,catalogQuality:true}));
      setCatalogQuality(null);
    } finally {
      if (current()) setCatalogQualityLoading(false);
    }
  }, [beginRead]);

  // Slice 7b (796, 800, D-878/D-882): the offboarding checklist rides
  // the same selection change as the catalog. A failed load clears to
  // null rather than showing another program's checklist; the error is
  // a flag so the translated message renders at read time.
  const loadOffboarding = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('offboarding');
    setOffboarding(null);
    setLoadErrors(prev=>({...prev,offboarding:false}));
    setOffboardingLoading(true);
    setOffboardingError(false);
    try {
      const r = await api.get(`/affiliate/${programId}/offboarding`);
      if (!current()) return;
      if (!r.data?.data) throw new Error("detail");
      setOffboarding(r.data.data || null);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,offboarding:true}));
      setOffboarding(null);
      setOffboardingError(true);
    } finally {
      if (current()) setOffboardingLoading(false);
    }
  }, [beginRead]);

  // Slice 7b (800, D-882): close the selected program. The server
  // requires a reason and, when open attention items exist, the
  // acknowledgement; the close itself is one transaction server-side.
  // After a successful close the overview reload keeps the program
  // selected with its fresh closed status, and the checklist reload
  // returns the stored closure receipt.
  const handleCloseProgram = useCallback(async (programId) => {
    if (!closeReason.trim()) {
      setCloseError(t('affiliateDashboard.offboarding.reasonRequired'));
      return;
    }
    if (offboarding?.acknowledgementRequired && !closeAck) {
      setCloseError(t('affiliateDashboard.offboarding.acknowledgementRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setClosingProgram(true);
    setCloseError('');
    try {
      await api.post(`/affiliate/${programId}/close`, {
        reason: closeReason.trim(),
        acknowledgeOpenItems: offboarding?.acknowledgementRequired ? true : undefined,
      });
      setCloseConfirmOpen(false);
      setCloseReason('');
      setCloseAck(false);
      toast.success(t('affiliateDashboard.offboarding.closeSuccess'));
      await loadOverview();
      await loadOffboarding(programId);
    } catch (err) {
      setCloseError(err?.response?.data?.error || t('affiliateDashboard.offboarding.closeFailed'));
    } finally {
      releaseMutation();
      setClosingProgram(false);
    }
  }, [closeReason, closeAck, offboarding, loadOverview, loadOffboarding, t]);

  const loadCatalogProfile = useCallback(async (programId, productId) => {
    const current = beginRead('catalogProfile');
    setCatalogProfileId(productId);
    setSelectedCatalogItem(null);
    setLoadErrors(prev=>({...prev,catalogProfile:false}));
    setCatalogProfileLoading(true);
    setCatalogError('');
    try {
      const r = await api.get(`/affiliate/${programId}/catalog/items/${productId}`);
      if (!current()) return;
      const profile = r.data.data || null;
      if (!r.data?.data) throw new Error("detail");
      setSelectedCatalogItem(profile);
      setStockDraft(profile?.program?.stockQuantity == null ? '' : String(profile.program.stockQuantity));
      setLeadTimeDraft(profile?.program?.leadTimeDays == null ? '' : String(profile.program.leadTimeDays));
      setPauseReasonDraft('');
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,catalogProfile:true}));
      setSelectedCatalogItem(null);
    } finally {
      if (current()) setCatalogProfileLoading(false);
    }
  }, [beginRead]);

  const toggleSupplierKitDetail = useCallback(async (programId, kitId) => {
    reads.current.invalidate('kitDetail');
    reads.current.invalidate('kitInventory');
    if (expandedKitId === String(kitId)) {
      setExpandedKitId(null);
      setKitDetail(null);
      setKitInventory(null);
      return;
    }
    setExpandedKitId(String(kitId));
    setKitDetail(null);
    setKitInventory(null);
    await Promise.all([loadSupplierKitDetail(programId, kitId), loadSupplierKitInventory(programId, kitId)]);
  }, [expandedKitId, loadSupplierKitDetail, loadSupplierKitInventory]);

  const createSupplierKit = useCallback(async (programId) => {
    if (!newKitName.trim()) {
      setKitError(t('affiliateDashboard.kits.nameRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setCreatingKit(true);
    setKitError('');
    try {
      await api.post(`/affiliate/${programId}/kits`, {
        name: newKitName.trim(),
        description: newKitDescription.trim() || undefined,
        // G15-781 (D-1931): the picked skill rides the create; the
        // server validates it against skills_lookup.
        skillId: newKitSkillPicked?.id || undefined,
        // Slice 6g (D-862): the fallback pair is optional; a label
        // without a program is allowed, a program without a label is
        // refused by the server.
        fallbackLabel: newKitFallbackLabel.trim() || undefined,
        fallbackProgramId: newKitFallbackProgramId || undefined,
      });
      setNewKitName('');
      setNewKitDescription('');
      setNewKitSkillSearch('');
      setNewKitSkillResults([]);
      setNewKitSkillPicked(null);
      setNewKitFallbackLabel('');
      setNewKitFallbackProgramId('');
      await loadSupplierKits(programId);
    } catch (e) {
      setKitError(e?.response?.status === 409
        ? t('affiliateDashboard.kits.duplicateName')
        : t('affiliateDashboard.kits.createFailed'));
    } finally {
      releaseMutation();
      setCreatingKit(false);
    }
  }, [newKitName, newKitDescription, newKitSkillPicked, newKitFallbackLabel, newKitFallbackProgramId, loadSupplierKits, t]);

  const searchKitProducts = useCallback(async (kitId, query) => {
    const current = beginRead('kitProductSearch:' + kitId);
    setKitItemResults(prev => ({ ...prev, [kitId]: [] }));
    if (!(query || '').trim()) {
      setKitItemResults((r) => ({ ...r, [kitId]: [] }));
      return;
    }
    try {
      const r = await marketplaceApi.searchProducts(query.trim(), undefined, undefined, undefined, 1, 10);
      if (!current()) return;
      const products = r.data?.data?.products || r.data?.products || [];
      setKitItemResults((prev) => ({ ...prev, [kitId]: products }));
    } catch {
      if (!current()) return;
      setKitItemResults((prev) => ({ ...prev, [kitId]: [] }));
    }
  }, [beginRead]);

  // G15-781 (D-1931): skill search for the kit pickers, over the same
  // public GET /helpers/skills the home skill autocomplete uses.
  // G15-B16: only the latest keystroke's search may write results,
  // loading, or error state; a slower earlier response is dropped.
  const searchKitSkills = useCallback((query) => {
    const sequence = ++newKitSkillSeqRef.current;
    if (newKitSkillTimerRef.current) clearTimeout(newKitSkillTimerRef.current);
    if (!(query || '').trim()) {
      setNewKitSkillResults([]);
      setNewKitSkillSearching(false);
      setNewKitSkillSearchFailed(false);
      return;
    }
    setNewKitSkillSearching(true);
    setNewKitSkillSearchFailed(false);
    newKitSkillTimerRef.current = setTimeout(async () => {
      try {
        const r = await api.get('/helpers/skills', { params: { q: query.trim(), limit: 8 } });
        if (sequence !== newKitSkillSeqRef.current) return;
        setNewKitSkillResults(r.data?.skills || []);
      } catch {
        if (sequence !== newKitSkillSeqRef.current) return;
        setNewKitSkillResults([]);
        setNewKitSkillSearchFailed(true);
      } finally {
        if (sequence === newKitSkillSeqRef.current) setNewKitSkillSearching(false);
      }
    }, 220);
  }, []);

  const searchKitSkillsForKit = useCallback((kitId, query) => {
    const sequence = (kitSkillSeqRef.current[kitId] || 0) + 1;
    kitSkillSeqRef.current[kitId] = sequence;
    if (kitSkillTimerRef.current[kitId]) clearTimeout(kitSkillTimerRef.current[kitId]);
    if (!(query || '').trim()) {
      setKitSkillResults((r) => ({ ...r, [kitId]: [] }));
      setKitSkillSearching((prev) => ({ ...prev, [kitId]: false }));
      setKitSkillSearchFailed((prev) => ({ ...prev, [kitId]: false }));
      return;
    }
    setKitSkillSearching((prev) => ({ ...prev, [kitId]: true }));
    setKitSkillSearchFailed((prev) => ({ ...prev, [kitId]: false }));
    kitSkillTimerRef.current[kitId] = setTimeout(async () => {
      try {
        const r = await api.get('/helpers/skills', { params: { q: query.trim(), limit: 8 } });
        if (sequence !== kitSkillSeqRef.current[kitId]) return;
        setKitSkillResults((prev) => ({ ...prev, [kitId]: r.data?.skills || [] }));
      } catch {
        if (sequence !== kitSkillSeqRef.current[kitId]) return;
        setKitSkillResults((prev) => ({ ...prev, [kitId]: [] }));
        setKitSkillSearchFailed((prev) => ({ ...prev, [kitId]: true }));
      } finally {
        if (sequence === kitSkillSeqRef.current[kitId]) {
          setKitSkillSearching((prev) => ({ ...prev, [kitId]: false }));
        }
      }
    }, 220);
  }, []);

  const addSupplierKitItem = useCallback(async (programId, kitId) => {
    const picked = kitItemPicked[kitId];
    const quantity = Number(kitItemQuantity[kitId] || 1);
    if (!picked?.id || !Number.isInteger(quantity) || quantity < 1) {
      setKitItemError(t('affiliateDashboard.kits.pickProductFirst'));
      return;
    }
    if (!acquireMutation()) return;
    setAddingKitItem(true);
    setKitItemError('');
    try {
      await api.post(`/affiliate/${programId}/kits/${kitId}/items`, {
        productId: picked.id,
        quantity,
      });
      setKitItemPicked((p) => ({ ...p, [kitId]: null }));
      setKitItemQuantity((q) => ({ ...q, [kitId]: '' }));
      setKitItemSearch((s) => ({ ...s, [kitId]: '' }));
      setKitItemResults((r) => ({ ...r, [kitId]: [] }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKitInventory(programId, kitId);
      await loadSupplierKits(programId);
    } catch (e) {
      setKitItemError(e?.response?.status === 409
        ? t('affiliateDashboard.kits.duplicateItem')
        : t('affiliateDashboard.kits.addItemFailed'));
    } finally {
      releaseMutation();
      setAddingKitItem(false);
    }
  }, [kitItemPicked, kitItemQuantity, loadSupplierKitDetail, loadSupplierKitInventory, loadSupplierKits, t]);

  const setSupplierKitArchived = useCallback(async (programId, kitId, archive) => {
    if (!acquireMutation()) return;
    setKitError('');
    try {
      await api.post(`/affiliate/${programId}/kits/${kitId}/${archive ? 'archive' : 'restore'}`);
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitError(t('affiliateDashboard.kits.statusFailed'));
    } finally { releaseMutation(); }
  }, [loadSupplierKitDetail, loadSupplierKits, t]);

  // Slice 7a (D-874..D-877): catalog item writes. Each save refreshes
  // the profile, the list, and the checklist, so the kit estimate and
  // the quality state never show stale facts. An empty stock or lead
  // time field clears the value back to unset.
  const refreshCatalogAfterWrite = useCallback(async (programId, productId) => {
    await loadCatalogProfile(programId, productId);
    await loadCatalogItems(programId);
    await loadCatalogQuality(programId);
  }, [loadCatalogProfile, loadCatalogItems, loadCatalogQuality]);

  const saveCatalogStock = useCallback(async (programId, productId) => {
    const raw = (stockDraft || '').trim();
    const value = raw === '' ? null : Number(raw);
    if (raw !== '' && (!Number.isInteger(value) || value < 0 || value > 999999)) {
      setCatalogError(t('affiliateDashboard.catalog.stockInvalid'));
      return;
    }
    if (!acquireMutation()) return;
    setSavingCatalogItem(true);
    setCatalogError('');
    try {
      await api.post(`/affiliate/${programId}/catalog/items/${productId}/stock`, { stockQuantity: value });
      await refreshCatalogAfterWrite(programId, productId);
      await loadSupplierKits(programId);
    } catch {
      setCatalogError(t('affiliateDashboard.catalog.saveFailed'));
    } finally {
      releaseMutation();
      setSavingCatalogItem(false);
    }
  }, [stockDraft, refreshCatalogAfterWrite, loadSupplierKits, t]);

  const clearCatalogStock = useCallback(async (programId, productId) => {
    if (!acquireMutation()) return;
    setSavingCatalogItem(true);
    setCatalogError('');
    try {
      await api.post(`/affiliate/${programId}/catalog/items/${productId}/stock`, { stockQuantity: null });
      await refreshCatalogAfterWrite(programId, productId);
      await loadSupplierKits(programId);
    } catch {
      setCatalogError(t('affiliateDashboard.catalog.saveFailed'));
    } finally {
      releaseMutation();
      setSavingCatalogItem(false);
    }
  }, [refreshCatalogAfterWrite, loadSupplierKits, t]);

  const saveCatalogLeadTime = useCallback(async (programId, productId) => {
    const raw = (leadTimeDraft || '').trim();
    const value = raw === '' ? null : Number(raw);
    if (raw !== '' && (!Number.isInteger(value) || value < 0 || value > 90)) {
      setCatalogError(t('affiliateDashboard.catalog.leadTimeInvalid'));
      return;
    }
    if (!acquireMutation()) return;
    setSavingCatalogItem(true);
    setCatalogError('');
    try {
      await api.post(`/affiliate/${programId}/catalog/items/${productId}/lead-time`, { leadTimeDays: value });
      await refreshCatalogAfterWrite(programId, productId);
      await loadSupplierKits(programId);
    } catch {
      setCatalogError(t('affiliateDashboard.catalog.saveFailed'));
    } finally {
      releaseMutation();
      setSavingCatalogItem(false);
    }
  }, [leadTimeDraft, refreshCatalogAfterWrite, loadSupplierKits, t]);

  const clearCatalogLeadTime = useCallback(async (programId, productId) => {
    if (!acquireMutation()) return;
    setSavingCatalogItem(true);
    setCatalogError('');
    try {
      await api.post(`/affiliate/${programId}/catalog/items/${productId}/lead-time`, { leadTimeDays: null });
      await refreshCatalogAfterWrite(programId, productId);
      await loadSupplierKits(programId);
    } catch {
      setCatalogError(t('affiliateDashboard.catalog.saveFailed'));
    } finally {
      releaseMutation();
      setSavingCatalogItem(false);
    }
  }, [refreshCatalogAfterWrite, loadSupplierKits, t]);

  const setCatalogItemPaused = useCallback(async (programId, productId, pause) => {
    if (pause && !(pauseReasonDraft || '').trim()) {
      setCatalogError(t('affiliateDashboard.catalog.pauseReasonRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setSavingCatalogItem(true);
    setCatalogError('');
    try {
      await api.post(`/affiliate/${programId}/catalog/items/${productId}/${pause ? 'pause' : 'resume'}`, pause ? { reason: pauseReasonDraft.trim() } : {});
      await refreshCatalogAfterWrite(programId, productId);
      await loadSupplierKits(programId);
    } catch {
      setCatalogError(t('affiliateDashboard.catalog.saveFailed'));
    } finally {
      releaseMutation();
      setSavingCatalogItem(false);
    }
  }, [pauseReasonDraft, refreshCatalogAfterWrite, loadSupplierKits, t]);

  const setKitPaused = useCallback(async (programId, kitId, pause) => {
    if (pause && !(kitPauseReasonDraft || '').trim()) {
      setKitError(t('affiliateDashboard.catalog.pauseReasonRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setKitError('');
    try {
      await api.post(`/affiliate/${programId}/kits/${kitId}/${pause ? 'pause' : 'resume'}`, pause ? { reason: kitPauseReasonDraft.trim() } : {});
      setKitPauseReasonDraft('');
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKitInventory(programId, kitId);
      await loadSupplierKits(programId);
      await loadCatalogQuality(programId);
    } catch {
      setKitError(t('affiliateDashboard.kits.statusFailed'));
    } finally { releaseMutation(); }
  }, [kitPauseReasonDraft, loadSupplierKitDetail, loadSupplierKitInventory, loadSupplierKits, loadCatalogQuality, t]);

  const searchKitSubProducts = useCallback(async (itemId, query) => {
    const current = beginRead('kitSubSearch:' + itemId);
    setKitSubResults(prev => ({ ...prev, [itemId]: [] }));
    if (!(query || '').trim()) {
      setKitSubResults((r) => ({ ...r, [itemId]: [] }));
      return;
    }
    try {
      const r = await marketplaceApi.searchProducts(query.trim(), undefined, undefined, undefined, 1, 10);
      if (!current()) return;
      const products = r.data?.data?.products || r.data?.products || [];
      setKitSubResults((prev) => ({ ...prev, [itemId]: products }));
    } catch {
      if (!current()) return;
      setKitSubResults((prev) => ({ ...prev, [itemId]: [] }));
    }
  }, [beginRead]);

  const recordKitSubstitution = useCallback(async (programId, kitId, itemId) => {
    const picked = kitSubPicked[itemId];
    const reason = (kitSubReason[itemId] || '').trim();
    if (!picked?.id || !reason) {
      setKitSubError(t('affiliateDashboard.kits.substitution.pickAndReason'));
      return;
    }
    if (!acquireMutation()) return;
    setRecordingSub(true);
    setKitSubError('');
    try {
      await api.post(`/affiliate/${programId}/kits/${kitId}/items/${itemId}/substitutions`, {
        substituteProductId: picked.id,
        reason,
      });
      setKitSubPicked((p) => ({ ...p, [itemId]: null }));
      setKitSubReason((r) => ({ ...r, [itemId]: '' }));
      setKitSubSearch((s) => ({ ...s, [itemId]: '' }));
      setKitSubResults((r) => ({ ...r, [itemId]: [] }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKitInventory(programId, kitId);
      await loadSupplierKits(programId);
    } catch (e) {
      setKitSubError(e?.response?.status === 409
        ? t('affiliateDashboard.kits.substitution.conflict')
        : t('affiliateDashboard.kits.substitution.recordFailed'));
    } finally {
      releaseMutation();
      setRecordingSub(false);
    }
  }, [kitSubPicked, kitSubReason, loadSupplierKitDetail, loadSupplierKitInventory, loadSupplierKits, t]);

  const supersedeKitSubstitution = useCallback(async (programId, kitId, itemId, substitutionId) => {
    if (!acquireMutation()) return;
    setKitSubError('');
    try {
      await api.post(`/affiliate/${programId}/kits/${kitId}/items/${itemId}/substitutions/${substitutionId}/supersede`);
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKitInventory(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitSubError(t('affiliateDashboard.kits.substitution.supersedeFailed'));
    } finally { releaseMutation(); }
  }, [loadSupplierKitDetail, loadSupplierKitInventory, loadSupplierKits, t]);

  // Slice 6g (D-862): save or clear the fallback pair on the expanded
  // kit. A draft value wins over the stored value; clearing sends
  // both fields null so the pair clears together.
  const saveKitFallback = useCallback(async (programId, kitId) => {
    const draft = kitFallbackDraft[kitId] || {};
    const label = (draft.label ?? kitDetail?.fallbackLabel ?? '').trim();
    const program = draft.programId ?? (kitDetail?.fallbackProgram ? String(kitDetail.fallbackProgram.id) : '');
    if (!label && program) {
      setKitFallbackError(t('affiliateDashboard.kits.fallback.labelRequired'));
      return;
    }
    if (!acquireMutation()) return;
    setSavingKitFallback(true);
    setKitFallbackError('');
    try {
      await api.patch(`/affiliate/${programId}/kits/${kitId}`, {
        fallbackLabel: label || null,
        fallbackProgramId: program ? Number(program) : null,
      });
      setKitFallbackDraft((d) => ({ ...d, [kitId]: {} }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitFallbackError(t('affiliateDashboard.kits.fallback.saveFailed'));
    } finally {
      releaseMutation();
      setSavingKitFallback(false);
    }
  }, [kitFallbackDraft, kitDetail, loadSupplierKitDetail, loadSupplierKits, t]);

  const clearKitFallback = useCallback(async (programId, kitId) => {
    if (!acquireMutation()) return;
    setSavingKitFallback(true);
    setKitFallbackError('');
    try {
      await api.patch(`/affiliate/${programId}/kits/${kitId}`, {
        fallbackLabel: null,
        fallbackProgramId: null,
      });
      setKitFallbackDraft((d) => ({ ...d, [kitId]: {} }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitFallbackError(t('affiliateDashboard.kits.fallback.saveFailed'));
    } finally {
      releaseMutation();
      setSavingKitFallback(false);
    }
  }, [loadSupplierKitDetail, loadSupplierKits, t]);

  // G15-781 (D-1931): the kit skill edit, mirroring saveKitFallback.
  // The skill is an organizer label, not a gate, so saving it only
  // PATCHes skillId and re-reads the detail and the list.
  const saveKitSkill = useCallback(async (programId, kitId) => {
    const picked = kitSkillPicked[kitId];
    if (!picked?.id) return;
    if (!acquireMutation()) return;
    setSavingKitSkill(true);
    setKitSkillError('');
    try {
      await api.patch(`/affiliate/${programId}/kits/${kitId}`, { skillId: picked.id });
      setKitSkillPicked((p) => ({ ...p, [kitId]: null }));
      setKitSkillSearch((s) => ({ ...s, [kitId]: '' }));
      setKitSkillResults((r) => ({ ...r, [kitId]: [] }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitSkillError(t('affiliateDashboard.kits.skill.saveFailed'));
    } finally {
      releaseMutation();
      setSavingKitSkill(false);
    }
  }, [kitSkillPicked, loadSupplierKitDetail, loadSupplierKits, t]);

  const clearKitSkill = useCallback(async (programId, kitId) => {
    if (!acquireMutation()) return;
    setSavingKitSkill(true);
    setKitSkillError('');
    try {
      await api.patch(`/affiliate/${programId}/kits/${kitId}`, { skillId: null });
      setKitSkillPicked((p) => ({ ...p, [kitId]: null }));
      setKitSkillSearch((s) => ({ ...s, [kitId]: '' }));
      setKitSkillResults((r) => ({ ...r, [kitId]: [] }));
      await loadSupplierKitDetail(programId, kitId);
      await loadSupplierKits(programId);
    } catch {
      setKitSkillError(t('affiliateDashboard.kits.skill.saveFailed'));
    } finally {
      releaseMutation();
      setSavingKitSkill(false);
    }
  }, [loadSupplierKitDetail, loadSupplierKits, t]);

  // Slice 6f (D-840): fulfill the drafted quantities for the expanded
  // order. Only lines with a positive drafted quantity are sent; the
  // detail and the list are reloaded after the fulfill so the stored
  // fulfilled counts and the derived summary update.
  const fulfillSupplierOrderLines = useCallback(async (programId, orderId) => {
    const lines = (supplierOrderDetail?.lines || [])
      .map((line) => ({ itemId: Number(line.id), quantity: parseInt(fulfillDraft[line.id], 10) }))
      .filter((entry) => Number.isInteger(entry.quantity) && entry.quantity > 0);
    if (!lines.length) return;
    if (!acquireMutation()) return;
    setFulfilling(true);
    setFulfillError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/fulfill`, { lines });
      setFulfillDraft({});
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch (e) {
      setFulfillError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierOrders.fulfillConflict')
        : t('affiliateDashboard.supplierOrders.fulfillFailed'));
    } finally {
      releaseMutation();
      setFulfilling(false);
    }
  }, [fulfillDraft, supplierOrderDetail, loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  // Slice 6f (D-841): flag a delay / resolve the open delay for the
  // expanded order. The detail and the list are reloaded after each so
  // the open-delay state updates.
  const raiseSupplierOrderDelay = useCallback(async (programId, orderId) => {
    const draft = delayDraft[orderId] || {};
    if (!acquireMutation()) return;
    setDelaying(true);
    setDelayError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/delays`, {
        reason: draft.reason || 'other',
        message: (draft.message || '').trim(),
      });
      setDelayDraft((d) => ({ ...d, [orderId]: {} }));
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch (e) {
      setDelayError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierOrders.delayConflict')
        : t('affiliateDashboard.supplierOrders.delayFailed'));
    } finally {
      releaseMutation();
      setDelaying(false);
    }
  }, [delayDraft, loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  const resolveSupplierOrderDelay = useCallback(async (programId, orderId, delayId) => {
    if (!acquireMutation()) return;
    setDelaying(true);
    setDelayError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/delays/${delayId}/resolve`, {});
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch (e) {
      setDelayError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierOrders.delayConflict')
        : t('affiliateDashboard.supplierOrders.delayFailed'));
    } finally {
      releaseMutation();
      setDelaying(false);
    }
  }, [loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  // Slice 6e (D-837): raise an escalation for the expanded order. The
  // detail and the list are reloaded after the raise so the open
  // escalation renders from the server. A 409 means one is already
  // open; the form stays open with that message.
  const raiseSupplierOrderEscalation = useCallback(async (programId, orderId) => {
    const draft = escalateDraft[orderId] || {};
    if (!(draft.description || '').trim()) {
      setEscalateError(t('affiliateDashboard.supplierOrders.escalateFailed'));
      return;
    }
    if (!acquireMutation()) return;
    setEscalating(true);
    setEscalateError('');
    try {
      await api.post(`/affiliate/${programId}/supplier-orders/${orderId}/escalations`, {
        reason: draft.reason || 'other',
        description: draft.description,
      });
      setEscalateOpenId(null);
      setEscalateDraft((d) => ({ ...d, [orderId]: {} }));
      await loadSupplierOrderDetail(programId, orderId);
      await loadSupplierOrders(programId, supplierOrdersStatus);
    } catch (e) {
      setEscalateError(e?.response?.status === 409
        ? t('affiliateDashboard.supplierOrders.escalationAlreadyOpen')
        : t('affiliateDashboard.supplierOrders.escalateFailed'));
    } finally {
      releaseMutation();
      setEscalating(false);
    }
  }, [escalateDraft, loadSupplierOrderDetail, loadSupplierOrders, supplierOrdersStatus, t]);

  useEffect(() => {
    const id = selectedProgram?.id;
    if (!id) return;
    loadReferralLinks(id); loadReferralAttributionData(id); loadSupplierKits(id);
    loadCatalogItems(id); loadCatalogQuality(id); loadOffboarding(id);
  }, [selectedProgram?.id, programRevision, loadReferralLinks, loadReferralAttributionData, loadSupplierKits, loadCatalogItems, loadCatalogQuality, loadOffboarding]);
  useEffect(() => { if (selectedProgram?.id) loadStatements(selectedProgram.id, statementsStatus); }, [selectedProgram?.id, programRevision, loadStatements, statementsStatus]);
  useEffect(() => { if (selectedProgram?.id) loadSupplierOrders(selectedProgram.id, supplierOrdersStatus); }, [selectedProgram?.id, programRevision, loadSupplierOrders, supplierOrdersStatus]);
  useEffect(() => { if (selectedProgram?.id) loadSupplierReturns(selectedProgram.id, supplierReturnsStatus); }, [selectedProgram?.id, programRevision, loadSupplierReturns, supplierReturnsStatus]);

  // Slice 7b: a fresh close form per program; switching programs never
  // carries another program's reason or acknowledgement.
  useEffect(() => {
    setCloseReason('');
    setCloseAck(false);
    setCloseConfirmOpen(false);
    setCloseError('');
  }, [selectedProgram?.id]);

  // Slice 6d (D-830): adjustments ride the selection change like the
  // statements. A failed load clears to empty rather than showing stale
  // rows from another program.
  const loadAdjustments = useCallback(async (programId, kind = '') => {
    if (!programId) return;
    const current = beginRead('adjustments');
    setAdjustments([]);
    setLoadErrors(prev=>({...prev,adjustments:false}));
    setAdjustmentsLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/earnings-adjustments`, { params: kind ? { kind } : {} });
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setAdjustments(r.data.data || []);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,adjustments:true}));
      setAdjustments([]);
    } finally {
      if (current()) setAdjustmentsLoading(false);
    }
  }, [beginRead]);

  useEffect(() => { if (selectedProgram) { loadAdjustments(selectedProgram.id, adjustmentsKind); } }, [selectedProgram?.id, programRevision, loadAdjustments, adjustmentsKind]);

  // Slice 6d (D-831/D-832): statement disputes (769) ride the selection
  // change like the statements; the approved-earnings export (770) is a
  // blob download, never a page load.
  const [disputes, setDisputes] = useState([]);
  const [disputesLoading, setDisputesLoading] = useState(true);
  const [disputeReason, setDisputeReason] = useState('wrong_total');
  const [disputeDescription, setDisputeDescription] = useState('');
  const [disputeSubmitting, setDisputeSubmitting] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  const loadDisputes = useCallback(async (programId) => {
    if (!programId) return;
    const current = beginRead('disputes');
    setDisputes([]);
    setLoadErrors(prev=>({...prev,disputes:false}));
    setDisputesLoading(true);
    try {
      const r = await api.get(`/affiliate/${programId}/statement-disputes`);
      if (!current()) return;
      if (!Array.isArray(r.data?.data)) throw new Error("list");
      setDisputes(r.data.data || []);
    } catch {
      if (!current()) return;
      setLoadErrors(prev=>({...prev,disputes:true}));
      setDisputes([]);
    } finally {
      if (current()) setDisputesLoading(false);
    }
  }, [beginRead]);

  useEffect(() => { if (selectedProgram) { loadDisputes(selectedProgram.id); } }, [selectedProgram?.id, programRevision, loadDisputes]);

  const submitStatementDispute = useCallback(async (programId, payoutId) => {
    if (!disputeDescription.trim() || disputeSubmitting) return;
    if (!acquireMutation()) return;
    setDisputeSubmitting(true);
    try {
      await api.post(`/affiliate/${programId}/statements/${payoutId}/disputes`, { reason: disputeReason, description: disputeDescription.trim() });
      toast.success(t('affiliateDashboard.disputes.submitted'));
      setDisputeDescription('');
      await loadDisputes(programId);
    } catch (err) {
      toast.error(err?.response?.status === 409 ? t('affiliateDashboard.disputes.alreadyOpen') : t('affiliateDashboard.errors.loadAffiliateData'));
    } finally {
      releaseMutation();
      setDisputeSubmitting(false);
    }
  }, [disputeReason, disputeDescription, disputeSubmitting, loadDisputes]);

  const downloadApprovedEarnings = useCallback(async () => {
    if (!selectedProgram || exportBusy) return;
    setExportBusy(true);
    try {
      const r = await api.get(`/affiliate/${selectedProgram.id}/earnings-export.csv`, { responseType: 'blob' });
      if (!mounted.current) return;
      const url = window.URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `affiliate-earnings-${selectedProgram.id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error(t('affiliateDashboard.export.error'));
    } finally {
      setExportBusy(false);
    }
  }, [selectedProgram, exportBusy]);

  // Slice 6a (D-813): eligibility is evaluated when the enrollment modal
  // opens and whenever its program type changes, so the partner sees what
  // still blocks payouts before enrolling.
  useEffect(() => {
    if (!showCreateModal) { reads.current.invalidate('eligibility'); return; }
    const current = beginRead('eligibility');
    setEligibilityLoading(true); setEligibility(null); setLoadErrors(prev=>({...prev,eligibility:false}));
    api.get('/affiliate/eligibility', { params: { program_type: createForm.program_type } })
      .then(r => { if (current()) {
        if (r.data?.data?.program_type !== createForm.program_type || !Array.isArray(r.data.data.steps)) throw new Error('eligibility');
        setEligibility(r.data.data);
      } })
      .catch(() => { if (current()) { setEligibility(null);setLoadErrors(prev=>({...prev,eligibility:true})); } })
      .finally(() => { if (current()) setEligibilityLoading(false); });
  }, [showCreateModal, createForm.program_type, eligibilityRetry, beginRead]);

  // ── Create program ─────────────────────────────────────────────────────
  const handleCreate = async () => {
    if ((projectionReady && !canCreateProgram) || overviewRestricted || eligibilityLoading || eligibility?.program_type !== createForm.program_type || eligibility?.rateConfigured !== true) return;
    if (!termsAccepted) return toast.error(t('affiliateDashboard.enrollment.termsRequired'));
    if (!acquireMutation()) return;
    setCreating(true);
    try {
      await api.post('/affiliate', {
        ...createForm,
        termsAccepted: true,
        termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
      });
      toast.success(t('affiliateDashboard.toasts.programCreated'));
      setCreate(false);
      setCreateForm({ program_type: 'custom' });
      setTermsAccepted(false);
      setEligibility(null);
      loadOverview();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('affiliateDashboard.errors.createProgram'));
    } finally {
      releaseMutation();
      setCreating(false);
    }
  };

  // Slice 6a (D-815/D-816): accept the current terms on an existing
  // program (the legacy path for programs enrolled before the receipt).
  const handleAcceptTerms = async (programId) => {
    if (!acquireMutation()) return;
    setAcceptingTerms(true);
    try {
      await api.post(`/affiliate/${programId}/terms`, { accepted: true, version: PARTNER_PROGRAM_TERMS_VERSION });
      toast.success(t('affiliateDashboard.readiness.termsAccepted'));
      setShowTerms(false);
      loadOverview();
    } catch {
      toast.error(t('affiliateDashboard.errors.createProgram'));
    } finally {
      releaseMutation();
      setAcceptingTerms(false);
    }
  };

  // Slice 6a (D-816): set the external affiliate ID on an existing
  // program so the checklist step is actionable after enrollment.
  const handleSaveAffiliateId = async (programId) => {
    if (!affiliateIdDraft.trim()) return;
    if (!acquireMutation()) return;
    setSavingAffiliateId(true);
    try {
      await api.post(`/affiliate/${programId}/affiliate-id`, { affiliateId: affiliateIdDraft.trim() });
      toast.success(t('affiliateDashboard.readiness.affiliateIdSaved'));
      setAffiliateIdDraft('');
      loadOverview();
    } catch {
      toast.error(t('affiliateDashboard.errors.createProgram'));
    } finally {
      releaseMutation();
      setSavingAffiliateId(false);
    }
  };

  // ── Request payout ─────────────────────────────────────────────────────
  const handleRequestPayout = async () => {
    if (!selectedProgram || selectedProgram.earningsUnavailable || mutationLock.current) return;
    const fingerprint = JSON.stringify([selectedProgram.id, payoutClaimAll ? 'all' : payoutMonth]);
    const period = payoutAttempts.current.get(fingerprint) || payoutClaimPeriod(payoutMonth, payoutClaimAll);
    if (!period) return toast.error(t('affiliateDashboard.workspace.invalidPeriod'));
    payoutAttempts.current.set(fingerprint, period);
    if (!acquireMutation()) return;
    setReqPayout(true);
    try {
      const payload = { programId: selectedProgram.id, ...period };
      const key = payoutKeys.current.get('affiliate-payout', payload);
      const response = await api.post('/affiliate/calculate', payload, { headers: { 'Idempotency-Key': key } });
      if (response.data?.success !== true || String(response.data?.data?.affiliate_program_id) !== String(selectedProgram.id)) throw new Error('payout result');
      payoutAttempts.current.delete(fingerprint);
      payoutKeys.current.clear('affiliate-payout', payload);
      toast.success(t('affiliateDashboard.toasts.payoutCalculated'));
      const counts = response.data?.fraudScreen?.counts;
      if (counts && (counts.blocked > 0 || counts.held > 0 || counts.legacyRebateExcluded > 0)) {
        toast.info(t('affiliateDashboard.payout.screenCounts', {
          blocked: counts.blocked,
          held: counts.held,
          legacy: counts.legacyRebateExcluded,
        }));
      }
      setPayout(false);
      loadOverview();
    } catch (err) {
      // AFF-04: the error handler returns { error, code, fields },
      // never message. Map the code to an explained message with the
      // fraud-screen counts and the appeal path.
      const data = err?.response?.data || {};
      if (['no_commissions','legacy_rebate_not_payable','commissions_blocked_fraud_screen','commissions_held_for_review'].includes(data.code)) payoutAttempts.current.delete(fingerprint);
      const counts = data.fields?.fraudScreen || {};
      const params = {
        blocked: counts.blocked || 0,
        held: counts.held || 0,
        legacy: counts.legacyRebateExcluded || 0,
      };
      const message = data.code === 'legacy_rebate_not_payable'
        ? t('affiliateDashboard.payout.legacyRebateNotPayable', params)
        : data.code === 'commissions_blocked_fraud_screen'
          ? t('affiliateDashboard.payout.blockedByFraudScreen', params)
          : data.code === 'commissions_held_for_review'
            ? t('affiliateDashboard.payout.heldForReview', params)
            : data.code === 'no_commissions'
              ? t('affiliateDashboard.payout.noCommissions', params)
              : data.error || t('affiliateDashboard.errors.calculatePayout');
      toast.error(message);
    } finally {
      setReqPayout(false); releaseMutation();
    }
  };


  // ── Managed referral links (Slice 6b, D-817..D-822) ───────────────────
  const copyText = (text) => {
    if (!text) return;
    navigator.clipboard.writeText(text).then(() => { if(mounted.current)toast.success(t('affiliateDashboard.toasts.linkCopied')); }).catch(()=>toast.error(t('referral.copyError')));
  };

  const createReferralLink = async () => {
    if (!selectedProgram || !newLinkLabel.trim()) return;
    if (!acquireMutation()) return;
    setCreatingLink(true);
    try {
      await api.post(`/affiliate/${selectedProgram.id}/referral-links`, { label: newLinkLabel.trim() });
      setNewLinkLabel('');
      toast.success(t('affiliateDashboard.toasts.linkCreated'));
      loadReferralLinks(selectedProgram.id);
    } catch (err) {
      toast.error(err?.response?.status === 409
        ? t('affiliateDashboard.errors.linkLabelTaken')
        : t('affiliateDashboard.errors.createLink'));
    } finally {
      releaseMutation();
      setCreatingLink(false);
    }
  };

  const archiveReferralLink = async (linkId) => {
    if (!selectedProgram) return;
    if (!acquireMutation()) return;
    try {
      await api.post(`/affiliate/${selectedProgram.id}/referral-links/${linkId}/archive`);
      toast.success(t('affiliateDashboard.toasts.linkArchived'));
      loadReferralLinks(selectedProgram.id);
    } catch {
      toast.error(t('affiliateDashboard.errors.archiveLink'));
    } finally { releaseMutation(); }
  };

  const restoreReferralLink = async (linkId) => {
    if (!selectedProgram) return;
    if (!acquireMutation()) return;
    try {
      await api.post(`/affiliate/${selectedProgram.id}/referral-links/${linkId}/restore`);
      toast.success(t('affiliateDashboard.toasts.linkRestored'));
      loadReferralLinks(selectedProgram.id);
    } catch {
      toast.error(t('affiliateDashboard.errors.restoreLink'));
    } finally { releaseMutation(); }
  };

  const renameReferralLink = async (linkId) => {
    if (!selectedProgram || !renameDraft.trim()) return;
    if (!acquireMutation()) return;
    try {
      await api.patch(`/affiliate/${selectedProgram.id}/referral-links/${linkId}`, { label: renameDraft.trim() });
      setRenamingLinkId(null);
      toast.success(t('affiliateDashboard.toasts.linkRenamed'));
      loadReferralLinks(selectedProgram.id);
    } catch (err) {
      toast.error(err?.response?.status === 409
        ? t('affiliateDashboard.errors.linkLabelTaken')
        : t('affiliateDashboard.errors.renameLink'));
    } finally { releaseMutation(); }
  };

  const loadLinkPreview = async (linkId) => {
    if (!selectedProgram) return;
    const current = beginRead('linkPreview');
    setLinkPreview(null);
    setPreviewLoading(true);
    try {
      const r = await api.get(`/affiliate/${selectedProgram.id}/referral-links/${linkId}/preview`);
      if (current()) setLinkPreview(r.data.data || null);
    } catch {
      if (current()) toast.error(t('affiliateDashboard.errors.previewLink'));
    } finally {
      if (current()) setPreviewLoading(false);
    }
  };

  // ── Referral outcomes (Slice 6c, D-823..D-826) ──────────────────────
  const refreshReferralAttributionData = () => {
    if (selectedProgram) loadReferralAttributionData(selectedProgram.id);
  };

  const reverseAttribution = async (attributionId) => {
    const reason = (reverseDraft[attributionId] || '').trim();
    if (!selectedProgram || !reason) return;
    if (!acquireMutation()) return;
    try {
      await api.post(`/affiliate/${selectedProgram.id}/referral-attributions/${attributionId}/reverse`, { reason });
      setReverseOpenId(null);
      setReverseDraft((d) => ({ ...d, [attributionId]: '' }));
      toast.success(t('affiliateDashboard.toasts.attributionReversed'));
      refreshReferralAttributionData();
    } catch {
      toast.error(t('affiliateDashboard.errors.reverseAttribution'));
    } finally { releaseMutation(); }
  };

  const requestCorrection = async (attributionId) => {
    const draft = correctionDraft[attributionId] || {};
    const reason = (draft.reason || '').trim();
    if (!selectedProgram || !reason) return;
    if (!acquireMutation()) return;
    try {
      await api.post(`/affiliate/${selectedProgram.id}/referral-attributions/${attributionId}/correction-requests`, {
        requestedAction: draft.action || 'reverse',
        targetLinkId: draft.action === 'reassign' ? draft.targetLinkId : undefined,
        reason,
      });
      setCorrectionOpenId(null);
      setCorrectionDraft((d) => ({ ...d, [attributionId]: {} }));
      toast.success(t('affiliateDashboard.toasts.correctionRequested'));
      refreshReferralAttributionData();
    } catch (err) {
      toast.error(err?.response?.status === 409
        ? t('affiliateDashboard.errors.correctionOpen')
        : t('affiliateDashboard.errors.requestCorrection'));
    } finally { releaseMutation(); }
  };

  const claimFingerprint = JSON.stringify([selectedProgram?.id, payoutClaimAll ? 'all' : payoutMonth]);
  const claimPeriodPreview = payoutAttempts.current.get(claimFingerprint) || payoutClaimPeriod(payoutMonth,payoutClaimAll);
  // ── Funnel data ────────────────────────────────────────────────────────
  const currentFunnel = funnel?.current_funnel;
  const funnelStages = currentFunnel ? [
    { label: t('affiliateDashboard.funnel.labels.click'),       count: currentFunnel.stage_click_count,        pct: 100,                                  color: '#f97316' },
    { label: t('affiliateDashboard.funnel.labels.landing'),     count: currentFunnel.stage_landing_count,      pct: currentFunnel.landing_rate || 0,      color: '#fb923c' },
    { label: t('affiliateDashboard.funnel.labels.productView'),  count: currentFunnel.stage_product_view_count, pct: currentFunnel.product_rate || 0,      color: '#fdba74' },
    { label: t('affiliateDashboard.funnel.labels.addToCart'),   count: currentFunnel.stage_add_to_cart_count,  pct: currentFunnel.cart_rate || 0,         color: '#10b981' },
    { label: t('affiliateDashboard.funnel.labels.checkout'),    count: currentFunnel.stage_checkout_count,     pct: currentFunnel.checkout_rate || 0,     color: '#34d399' },
    { label: t('affiliateDashboard.funnel.labels.purchase'),    count: currentFunnel.stage_purchase_count,     pct: currentFunnel.purchase_rate || 0,     color: '#6ee7b7' },
  ] : [];

  // Slice 6a (D-816): static step labels so verify:i18n can see every key.
  const readinessStepLabels = {
    terms: t('affiliateDashboard.readiness.steps.terms'),
    affiliate_id: t('affiliateDashboard.readiness.steps.affiliate_id'),
    identity: t('affiliateDashboard.readiness.steps.identity'),
    tax: t('affiliateDashboard.readiness.steps.tax'),
    payout: t('affiliateDashboard.readiness.steps.payout'),
  };

  if (loading) {
    return (
      <PageShell>
        <PageMeta title={t('affiliateDashboard.pageTitle')} noIndex />
        <div className="affiliate-loading">
          <div role="status" className="affiliate-card">{t('affiliateDashboard.loading')}</div>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageMeta title={t('affiliateDashboard.pageTitle')} noIndex />
      <div className="affiliate-experience">
        <main className="affiliate-main">
          <fieldset className="affiliate-fieldset" disabled={mutationBusy}>

          {/* ── Header ────────────────────────────────────────────────── */}
          <div className="affiliate-hero">
            <div>
              <h1 className="affiliate-heading">{t('affiliateDashboard.title')}</h1>
              <p className="text-fg-gray-muted text-sm">{t('affiliateDashboard.subtitle')}</p>
            </div>
            <div className="affiliate-actions">
              {selectedProgram && !selectedProgram.earningsUnavailable && (
                <Btn variant="secondary" onClick={() => setPayout(true)}>{t('affiliateDashboard.actions.requestPayout')}</Btn>
              )}
              {!loadErrors.overview && !overviewRestricted && (!projectionReady || canCreateProgram) && (
                <Btn onClick={() => setCreate(true)}>
                  <span className="flex items-center gap-1.5"><IcoPlus size={14} cls="text-fg-white" /> {t('affiliateDashboard.actions.newProgram')}</span>
                </Btn>
              )}
            </div>
          </div>

          {/* ── No programs empty state ──────────────────────────────── */}
          {loadErrors.overview && <LoadErrorState message={t('affiliateDashboard.errors.loadOverview')} retryLabel={t('common.retry')} onRetry={loadOverview} />}
          {!loadErrors.overview && programs.length === 0 && (
            <Card className="text-center py-16">
              <IcoAward size={40} cls="text-fg-orange-muted mx-auto mb-4" />
              <h2 className="text-xl font-bold text-fg-white mb-2">{t('affiliateDashboard.empty.title')}</h2>
              <p className="text-fg-gray-muted text-sm mb-6 max-w-md mx-auto">
                {t('affiliateDashboard.empty.description')}
              </p>
              <p className="text-xs text-fg-gray-muted mb-6">
                {t('affiliateDashboard.empty.verification')}
              </p>
              {overviewRestricted || (projectionReady && !canCreateProgram) ? (
                <div className="max-w-md mx-auto">
                  <p className="text-fg-gray-muted text-sm mb-4">{t('affiliateDashboard.partner.inviteOnly')}</p>
                  {partnerRequestLoading ? <p role="status">{t('common.loading')}</p> : partnerRequestError ? (
                    <SectionLoadError compact onRetry={() => setPartnerRequestRetry((n) => n + 1)} />
                  ) : partnerRequest ? (
                    <p className="text-sm font-semibold text-fg-white">{t('affiliateDashboard.partner.pending')}</p>
                  ) : (
                    <Btn onClick={requestPartnerAccess} disabled={partnerRequestBusy}>{t('affiliateDashboard.partner.request')}</Btn>
                  )}
                </div>
              ) : (
                <div className="flex gap-3 justify-center">
                  <Link to="/verify-identity" className="text-xs font-semibold px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray transition">{t('affiliateDashboard.empty.verifyIdentity')}</Link>
                  <Btn onClick={() => setCreate(true)}>{t('affiliateDashboard.empty.createProgram')}</Btn>
                </div>
              )}
            </Card>
          )}

          {programs.length > 0 && !selectedProgram && <Card><p>{t('affiliateDashboard.workspace.selectProgram')}</p><select aria-label={t('affiliateDashboard.workspace.selectProgram')} value="" onChange={e => onProgramChange(e.target.value)}><option value="" disabled>{t('affiliateDashboard.workspace.selectProgram')}</option>{programs.map(p=><option key={p.id} value={p.id}>{p.program_type} #{p.id}</option>)}</select></Card>}
          {programs.length > 0 && selectedProgram && (
            <>
              {/* ── Overview stat tiles ──────────────────────────────── */}
              {loadErrors.overview && (
                <div className="mb-4">
                  <LoadErrorState
                    message={t('affiliateDashboard.errors.loadOverview')}
                    retryLabel={t('common.retry')}
                    onRetry={loadOverview}
                  />
                </div>
              )}
              <p className="affiliate-overview-label">{t('affiliateDashboard.workspace.allPrograms')}</p>
              <div className="affiliate-stats">
                <StatTile label={t('affiliateDashboard.stats.lifetimeEarnings')}  value={fmt$(stats?.lifetime_commission_cents)} icon={IcoDollar} color="text-fg-orange-muted" />
                <StatTile label={t('affiliateDashboard.stats.pendingPayout')}     value={fmt$(stats?.pending_cents)} icon={IcoZap} color="text-fg-yellow-muted" sub={t('affiliateDashboard.workspace.pendingNotGuaranteed')} />
                <StatTile label={t('affiliateDashboard.stats.totalPaidOut')}     value={fmt$(stats?.total_paid_cents)} icon={IcoCheck} color="text-fg-emerald-muted" />
                <StatTile label={t('affiliateDashboard.stats.totalConversions')}  value={fmtNum(stats?.total_conversions)} icon={IcoTrend} color="text-fg-blue-muted" sub={`${fmtNum(stats?.total_programs)} ${stats?.total_programs === 1 ? t('affiliateDashboard.stats.programSingle') : t('affiliateDashboard.stats.programPlural')}`} />
              </div>

              {/* ── Program selector + period picker ─────────────────── */}
              <div className="flex flex-col sm:flex-row gap-3 mb-6">
                <div className="flex-1">
                  <select
                    value={selectedProgram?.id || ''}
                    aria-label={t('affiliateDashboard.workspace.selectProgram')} onChange={(e) => onProgramChange(e.target.value)}
                    className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white focus:border-line-orange-500 focus:outline-none"
                  >
                    {programs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.program_type}: {fmt$(p.total_commission_cents)} lifetime{p.status === 'closed' ? ` — ${t('affiliateDashboard.offboarding.closed')}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex gap-1 bg-surf-gray-800 rounded-lg p-1">
                  {[7, 30, 90].map((d) => (
                    <button key={d} onClick={() => { if (days !== d) { reads.current.invalidate('analytics'); setALoad(true); setDays(d); } }} aria-pressed={days === d}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${days === d ? 'bg-solid-orange text-on-solid' : 'text-fg-gray-muted hover:text-fg-white'}`} data-track="ui.911eb77e84.3">
                      {t('affiliateDashboard.chart.periodButton', { days: d })}
                    </button>
                  ))}
                </div>
              </div>

              <nav className="affiliate-tabs" aria-label={t('affiliateDashboard.workspace.sections')}>
                {['overview','referrals','earnings','fulfillment','catalog','settings'].map(key=><button key={key} type="button" aria-pressed={view === key} onClick={()=>setView(key)} className="affiliate-button affiliate-button-secondary" data-track="ui.911eb77e84.79">{t('affiliateDashboard.workspace.'+key)}</button>)}
              </nav>
              <section className="affiliate-section" hidden={view !== 'overview'} aria-label={t('affiliateDashboard.workspace.overview')}>
              {/* G15-A2 (D-899): an existing program whose type the
                  batch can never pay warns instead of looking ready. */}
              {selectedProgram?.earningsUnavailable && (
                <div className="bg-yellow-500/14 border border-yellow-700/60 rounded-xl px-4 py-3 mb-4">
                  <p className="text-xs font-semibold text-fg-yellow">{t('affiliateDashboard.earningsUnavailable.title')}</p>
                  <p className="text-xs text-fg-yellow-strong/80 mt-1">{t('affiliateDashboard.earningsUnavailable.body')}</p>
                </div>
              )}

              {/* ── Partner readiness checklist (Slice 6a, D-816) ─────────── */}
              {selectedProgram?.provisioning && (
                <Card className="mb-4">
                  <CardHeader icon={IcoCheck} title={t('affiliateDashboard.readiness.title')}
                    right={<Badge text={selectedProgram.provisioning.status === 'ready' ? t('affiliateDashboard.readiness.ready') : t('affiliateDashboard.readiness.provisioning')} color={selectedProgram.provisioning.status === 'ready' ? 'green' : 'yellow'} />}
                  />
                  {selectedProgram.termsReceipt && (
                    <p className="text-xs text-fg-gray-muted mb-3">
                      {t('affiliateDashboard.readiness.receipt', {
                        version: selectedProgram.termsReceipt.version,
                        date: new Date(selectedProgram.termsReceipt.acceptedAt).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language),
                      })}
                    </p>
                  )}
                  <div className="space-y-2.5">
                    {selectedProgram.provisioning.steps.map((step) => (
                      <div key={step.key} className="flex items-center gap-3 py-1.5 border-b border-line-gray-800 last:border-0">
                        <span className={`shrink-0 ${step.state === 'done' ? 'text-fg-emerald-muted' : step.state === 'not_applicable' ? 'text-fg-gray' : 'text-fg-gray-muted'}`}>
                          {step.state === 'done' ? <IcoCheck size={16} /> : <span className="inline-block w-4 h-4 rounded-full border-2 border-current" aria-hidden="true" />}
                        </span>
                        <span className="flex-1 text-xs text-fg-white font-medium">{readinessStepLabels[step.key] || step.key}</span>
                        <span className="text-[11px] text-fg-gray-muted shrink-0">
                          {step.state === 'done'
                            ? t('affiliateDashboard.readiness.stepDone')
                            : step.state === 'not_applicable'
                              ? t('affiliateDashboard.readiness.stepNotApplicable')
                              : t('affiliateDashboard.readiness.stepPending')}
                        </span>
                        {step.state === 'pending' && step.action === 'terms' && (
                          <Btn onClick={() => setShowTerms(true)} disabled={acceptingTerms} data-track="ui.911eb77e84.5">
                            {t('affiliateDashboard.readiness.acceptTerms')}
                          </Btn>
                        )}
                        {step.state === 'pending' && step.action === 'identity' && (
                          <Link to="/verify-identity" className="text-xs font-semibold px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray transition">{t('affiliateDashboard.readiness.verifyIdentity')}</Link>
                        )}
                        {step.state === 'pending' && step.action === 'tax' && (
                          <Link to="/settings" className="text-xs font-semibold px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray transition">{t('affiliateDashboard.readiness.completeTax')}</Link>
                        )}
                        {step.state === 'pending' && step.action === 'payout' && (
                          <Link to="/helper/payouts" className="text-xs font-semibold px-4 py-2 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray transition">{t('affiliateDashboard.readiness.setupPayout')}</Link>
                        )}
                      </div>
                    ))}
                    {selectedProgram.provisioning.steps.some((s) => s.key === 'affiliate_id' && s.state === 'pending') && (
                      <div className="flex items-center gap-3 pt-1">
                        <input
                          value={affiliateIdDraft}
                          onChange={(e) => setAffiliateIdDraft(e.target.value)}
                          placeholder={t('affiliateDashboard.readiness.affiliateIdPlaceholder')}
                          className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                        />
                        <Btn onClick={() => handleSaveAffiliateId(selectedProgram.id)} disabled={savingAffiliateId || !affiliateIdDraft.trim()} data-track="ui.911eb77e84.6">
                          {t('affiliateDashboard.readiness.saveAffiliateId')}
                        </Btn>
                      </div>
                    )}
                  </div>
                </Card>
              )}

              {analyticsLoading && (
                <div className="text-center py-8 text-fg-gray text-sm">{t('affiliateDashboard.loadingAnalytics')}</div>
              )}

              {!analyticsLoading && loadErrors.analytics && <LoadErrorState message={t('affiliateDashboard.errors.loadAnalytics')} retryLabel={t('common.retry')} onRetry={()=>loadAnalytics(selectedProgram.id,days)} />}
              {!analyticsLoading && !loadErrors.analytics && (
                <>
                  {/* ── Earnings sparkline ──────────────────────────── */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
                    <Card>
                      <CardHeader icon={IcoDollar} title={t('affiliateDashboard.chart.commissionEarned', { days })}
                        right={<span className="text-fg-orange-muted text-sm font-bold">
                          {fmt$(affiliateSum(metrics.map(r => usdMajorToMinor(r.commission_earned))))}
                        </span>}
                      />
                      <Sparkline data={metrics} valueKey="commission_earned" color="#f97316" noDataText={t('affiliateDashboard.sparklineNoData')} />
                      <div className="flex justify-between mt-3 text-xs text-fg-gray-muted">
                        <span>{metrics[0]?.metric_date?.slice(0, 10)}</span>
                        <span>{metrics[metrics.length - 1]?.metric_date?.slice(0, 10)}</span>
                      </div>
                    </Card>

                    <Card>
                      <CardHeader icon={IcoTrend} title={t('affiliateDashboard.chart.clicks', { days })}
                        right={<span className="text-fg-blue-muted text-sm font-bold">
                          {fmtNum(affiliateSum(metrics.map(r => r.total_clicks)))}
                        </span>}
                      />
                      <Sparkline data={metrics} valueKey="total_clicks" color="#60a5fa" noDataText={t('affiliateDashboard.sparklineNoData')} />
                      <div className="flex justify-between mt-3 text-xs text-fg-gray-muted">
                        <span>{metrics[0]?.metric_date?.slice(0, 10)}</span>
                        <span>{metrics[metrics.length - 1]?.metric_date?.slice(0, 10)}</span>
                      </div>
                    </Card>
                  </div>

                  {/* ── Conversion funnel + Top products ───────────── */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
                    <Card>
                      <CardHeader icon={IcoZap} title={t('affiliateDashboard.funnel.title')} />
                      {funnelStages.length === 0 ? (
                        <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.funnel.noData')}</p>
                      ) : (
                        <div className="space-y-2.5">
                          {funnelStages.map((s) => (
                            <FunnelBar key={s.label} {...s} />
                          ))}
                        </div>
                      )}
                      {funnel?.averages && (
                        <div className="mt-4 pt-4 border-t border-line-gray-800 grid grid-cols-2 gap-3">
                          {Object.entries(funnel.averages).map(([k, v]) => (
                            <div key={k}>
                              <p className="text-[10px] text-fg-gray uppercase tracking-wide">{t(`affiliateDashboard.funnel.averageLabels.${k}`, { defaultValue: k.replace('avg_', '').replace('_rate', '') })}</p>
                              <p className="text-sm font-semibold text-fg-white">{fmtPct(v)}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>

                    <Card>
                      <CardHeader icon={IcoPackage} title={t('affiliateDashboard.topProducts.title')} />
                      {topProducts.length === 0 ? (
                        <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.topProducts.noData')}</p>
                      ) : (
                        <div className="space-y-2">
                          {topProducts.map((p, i) => (
                            <div key={p.product_id || i} className="flex items-center gap-3 py-2 border-b border-line-gray-800 last:border-0">
                              <span className="text-[11px] text-fg-gray w-4 shrink-0">{p.rank || i + 1}</span>
                              <div className="flex-1 min-w-0">
                                <p className="text-xs text-fg-white font-medium truncate">{p.title || `Product ${p.product_id}`}</p>
                                <p className="text-[10px] text-fg-gray-muted">{fmtNum(p.total_clicks_30d)} clicks · {fmtNum(p.total_conversions_30d)} {t('affiliateDashboard.metrics.convAbbrev')}</p>
                              </div>
                              <div className="text-end shrink-0">
                                <p className="text-xs font-semibold text-fg-emerald-muted">{fmt$(usdMajorToMinor(p.total_commission_30d))}</p>
                                <p className="text-[10px] text-fg-gray-muted">{fmtPct(p.conversion_rate_30d)}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>

                  {/* ── Source breakdown ────────────────────────────── */}
                  {sources && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
                      <Card>
                        <CardHeader icon={IcoTrend} title={t('affiliateDashboard.sources.deviceBreakdown')} />
                        <div className="space-y-3">
                          {sources.device_breakdown?.length === 0 && <p className="text-fg-gray text-xs">{t('affiliateDashboard.sparklineNoData')}</p>}
                          {sources.device_breakdown?.map((d) => {
                            const total = sources.device_breakdown.reduce((s, x) => s + parseInt(x.total_clicks || 0), 0) || 1;
                            const pct = (parseInt(d.total_clicks || 0) / total) * 100;
                            return (
                              <div key={d.device_type} className="flex items-center gap-3">
                                <span className="w-14 text-xs text-fg-gray-muted capitalize shrink-0">{d.device_type}</span>
                                <div className="flex-1 h-3 bg-surf-gray-800 rounded-full overflow-hidden">
                                  <div className="h-full bg-orange-500/70 rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                                <span className="text-xs text-fg-white w-10 text-end shrink-0">{fmtNum(d.total_clicks)}</span>
                              </div>
                            );
                          })}
                        </div>
                      </Card>
                      <Card>
                        <CardHeader icon={IcoLink} title={t('affiliateDashboard.sources.topReferrers')} />
                        {sources.top_referrers?.length === 0 ? (
                          <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.sources.noReferrers')}</p>
                        ) : (
                          <div className="space-y-2">
                            {sources.top_referrers?.map((r, i) => (
                              <div key={i} className="flex items-center justify-between py-1.5 border-b border-line-gray-800 last:border-0">
                                <span className="text-xs text-fg-white truncate max-w-[55%]">{r.referrer_source}</span>
                                <div className="flex items-center gap-3">
                                  <span className="text-[10px] text-fg-gray-muted">{fmtNum(r.session_count)} {t('affiliateDashboard.sources.sessionLabel')}</span>
                                  <Badge text={`${fmtPct(r.conversion_rate)} ${t('affiliateDashboard.metrics.convAbbrev')}`} color="green" />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </Card>
                    </div>
                  )}

                </>
              )}
              </section>
              <section className="affiliate-section" hidden={view !== 'referrals'} aria-label={t('affiliateDashboard.workspace.referrals')}>
                  {/* ── Referral links (Slice 6b, D-817..D-822) ──────────────── */}
                  <Card className="mb-4">
                    <CardHeader icon={IcoLink} title={t('affiliateDashboard.referral.title')}
                      right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.referral.helper')}</span>}
                    />
                    {/* Terms block (760): what a referral earns under this program. */}
                    <div className="bg-surf-gray-800/60 rounded-xl px-4 py-3 mb-3">
                      <p className="text-[10px] text-fg-gray-muted uppercase tracking-wide mb-1">{t('affiliateDashboard.referral.termsTitle')}</p>
                      <p className="text-xs text-fg-gray">
                        {t('affiliateDashboard.referral.commissionRate', { rate: selectedProgram.commission_rate ?? '—' })}
                        {' · '}
                        {selectedProgram.termsReceipt
                          ? t('affiliateDashboard.referral.termsAccepted', { version: selectedProgram.termsReceipt.version, date: new Date(selectedProgram.termsReceipt.acceptedAt).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) })
                          : t('affiliateDashboard.referral.termsNotAccepted')}
                      </p>
                      <p className="text-[11px] text-fg-gray-muted mt-1">{t('affiliateDashboard.referral.payoutNote')}</p>
                    </div>
                    {/* Create a managed link (756/757). */}
                    <div className="flex gap-2 mb-3">
                      <input
                        value={newLinkLabel}
                        onChange={(e) => setNewLinkLabel(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') createReferralLink(); }}
                        placeholder={t('affiliateDashboard.referral.labelPlaceholder')}
                        maxLength={80}
                        aria-label={t('affiliateDashboard.referral.labelPlaceholder')}
                        className="flex-1 min-w-0 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                      />
                      <Btn onClick={createReferralLink} disabled={creatingLink || !newLinkLabel.trim()} data-track="ui.911eb77e84.8">
                        {t('affiliateDashboard.referral.createButton')}
                      </Btn>
                    </div>
                    {previewLoading && (
                      <p className="text-fg-gray text-xs py-1">{t('common.loading')}</p>
                    )}
                    {linksLoading ? (
                      <p className="text-fg-gray text-xs py-2">{t('common.loading')}</p>
                    ) : loadErrors.links ? (
                      <LoadErrorState
                        message={t('affiliateDashboard.errors.loadLinks')}
                        retryLabel={t('common.retry')}
                        onRetry={() => loadReferralLinks(selectedProgram?.id)}
                      />
                    ) : (
                      <div className="space-y-3">
                        {referralLinks.filter((l) => l.status === 'active').length === 0 && (
                          <p className="text-fg-gray text-xs py-2">{t('affiliateDashboard.referral.noLinks')}</p>
                        )}
                        {referralLinks.filter((l) => l.status === 'active').map((l) => (
                          <div key={l.id} className="bg-surf-gray-800/60 rounded-xl px-4 py-3">
                            <div className="flex items-center gap-3">
                              <div className="flex-1 min-w-0">
                                {renamingLinkId === l.id ? (
                                  <span className="flex gap-2">
                                    <input
                                      value={renameDraft}
                                      onChange={(e) => setRenameDraft(e.target.value)}
                                      onKeyDown={(e) => { if (e.key === 'Enter') renameReferralLink(l.id); }}
                                      maxLength={80}
                                      aria-label={t('affiliateDashboard.referral.labelPlaceholder')}
                                      className="flex-1 min-w-0 bg-surf-gray-900 border border-line-gray-600 rounded-lg px-2 py-1 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                    />
                                    <button onClick={() => renameReferralLink(l.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.13">{t('common.save')}</button>
                                    <button onClick={() => setRenamingLinkId(null)} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.14">{t('common.cancel')}</button>
                                  </span>
                                ) : (
                                  <p className="text-xs text-fg-white font-medium truncate">{l.label}</p>
                                )}
                                <p className="text-xs text-fg-gray truncate font-mono mt-0.5">{l.url}</p>
                              </div>
                              <button
                                onClick={() => copyText(l.url)}
                                className="p-2 text-fg-gray-muted hover:text-fg-orange-muted transition rounded-lg hover:bg-surf-gray-700"
                                title={t('affiliateDashboard.referral.copyLink')} data-track="ui.911eb77e84.9"
                              >
                                <IcoCopy size={14} />
                              </button>
                              <button
                                onClick={() => loadLinkPreview(l.id)}
                                className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition"
                                data-track="ui.911eb77e84.10"
                              >
                                {t('affiliateDashboard.referral.previewButton')}
                              </button>
                              <button
                                onClick={() => { setRenamingLinkId(l.id); setRenameDraft(l.label); }}
                                className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition"
                                data-track="ui.911eb77e84.11"
                              >
                                {t('affiliateDashboard.referral.renameButton')}
                              </button>
                              <button
                                onClick={() => archiveReferralLink(l.id)}
                                className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray-muted hover:text-fg-red-muted rounded-lg hover:bg-surf-gray-700 transition"
                                data-track="ui.911eb77e84.12"
                              >
                                {t('affiliateDashboard.referral.archiveButton')}
                              </button>
                            </div>
                            {linkPreview?.link?.id === l.id && (
                              <div className="mt-3 pt-3 border-t border-line-gray-700/86 text-xs text-fg-gray space-y-1">
                                <p>
                                  {linkPreview.attributes
                                    ? t('affiliateDashboard.referral.previewAttributesYes')
                                    : t('affiliateDashboard.referral.previewAttributesNo')}
                                </p>
                                <p className="text-fg-gray-muted">
                                  {t('affiliateDashboard.referral.previewAttributions', { pending: linkPreview.attributions.pending, total: linkPreview.attributions.total })}
                                </p>
                                <p className="text-fg-gray-muted">
                                  {t('affiliateDashboard.referral.previewReferrer', { name: linkPreview.referrerFirstName || '—' })}
                                  {' · '}
                                  {t('affiliateDashboard.referral.previewRate', { rate: linkPreview.program.commissionRate ?? '—' })}
                                </p>
                              </div>
                            )}
                          </div>
                        ))}
                        {referralLinks.some((l) => l.status === 'archived') && (
                          <div>
                            <button
                              onClick={() => setShowArchivedLinks((v) => !v)}
                              className="text-[11px] font-semibold text-fg-gray-muted hover:text-fg-gray-strong" data-track="ui.911eb77e84.15"
                            >
                              {t('affiliateDashboard.referral.archivedTitle', { count: referralLinks.filter((l) => l.status === 'archived').length })}
                            </button>
                            {showArchivedLinks && referralLinks.filter((l) => l.status === 'archived').map((l) => (
                              <div key={l.id} className="flex items-center gap-3 bg-surf-gray-800/40 rounded-xl px-4 py-3 mt-2">
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs text-fg-gray-muted font-medium truncate">{l.label}</p>
                                  <p className="text-xs text-fg-gray truncate font-mono mt-0.5">{l.url}</p>
                                </div>
                                <button
                                  onClick={() => restoreReferralLink(l.id)}
                                  className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition" data-track="ui.911eb77e84.16"
                                >
                                  {t('affiliateDashboard.referral.restoreButton')}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        {/* G15-A18 (D-917): links retired at program close
                            are read-only history — label, URL and a Retired
                            badge, no rename/archive/restore/copy actions.
                            Retired is terminal and retired links attribute
                            nothing new, so no action on them is valid. */}
                        {referralLinks.some((l) => l.status === 'retired') && (
                          <div>
                            <button
                              onClick={() => setShowRetiredLinks((v) => !v)}
                              className="text-[11px] font-semibold text-fg-gray-muted hover:text-fg-gray-strong" data-track="ui.911eb77e84.74"
                            >
                              {t('affiliateDashboard.referral.retiredTitle', { count: referralLinks.filter((l) => l.status === 'retired').length })}
                            </button>
                            {showRetiredLinks && referralLinks.filter((l) => l.status === 'retired').map((l) => (
                              <div key={l.id} className="flex items-center gap-3 bg-surf-gray-800/40 rounded-xl px-4 py-3 mt-2">
                                <div className="flex-1 min-w-0">
                                  <p className="text-xs text-fg-gray-muted font-medium truncate">{l.label}</p>
                                  <p className="text-xs text-fg-gray truncate font-mono mt-0.5">{l.url}</p>
                                </div>
                                <span className="px-2 py-1 text-[11px] font-semibold text-fg-gray-muted bg-surf-gray-700/60 rounded-full shrink-0">
                                  {t('affiliateDashboard.referral.retiredBadge')}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </Card>

                  {/* ── Campaign performance + outcomes (Slice 6c, D-823..D-826) ── */}
                  <Card className="mb-4">
                    <CardHeader icon={IcoLink} title={t('affiliateDashboard.referral.performanceTitle')}
                      right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.referral.performanceHelper')}</span>}
                    />
                    <p className="text-[11px] text-fg-gray-muted mb-3">{t('affiliateDashboard.referral.earnedNote')}</p>
                    {attributionLoading ? <p role="status">{t('affiliateDashboard.loading')}</p> : !referralPerformance ? (
                      loadErrors.attribution ? (
                        <LoadErrorState
                          message={t('affiliateDashboard.errors.loadAttribution')}
                          retryLabel={t('common.retry')}
                          onRetry={() => loadReferralAttributionData(selectedProgram?.id)}
                        />
                      ) : (
                        <p className="text-fg-gray text-xs py-2">{t('common.loading')}</p>
                      )
                    ) : referralPerformance.links.length === 0 ? (
                      <p className="text-fg-gray text-xs py-2">{t('affiliateDashboard.referral.performanceEmpty')}</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <AffiliateTable className="w-full text-xs">
                          <thead>
                            <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.referral.table.campaign')}</th>
                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.referral.table.signups')}</th>
                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.referral.table.pending')}</th>
                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.referral.table.confirmed')}</th>
                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.referral.table.reversed')}</th>
                              <th className="text-start py-2">{t('affiliateDashboard.referral.table.earned')}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line-gray-800">
                            {referralPerformance.links.map((row) => (
                              <Fragment key={row.linkId}>
                                <tr>
                                  <td className="py-2.5 pe-4 text-fg-white font-medium">{row.label}</td>
                                  <td className="py-2.5 pe-4 text-fg-gray">{row.signups}</td>
                                  <td className="py-2.5 pe-4 text-fg-gray">{row.pending}</td>
                                  <td className="py-2.5 pe-4 text-fg-gray">{row.confirmed}</td>
                                  <td className="py-2.5 pe-4 text-fg-gray">{row.reversed}</td>
                                  <td className="py-2.5 pe-4 font-semibold text-fg-white">{fmt$(row.earnedCents)}</td>
                                  <td className="py-2.5 text-end">
                                    <button
                                      onClick={() => setOutcomesLinkId((v) => (String(v) === String(row.linkId) ? null : row.linkId))}
                                      className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition" data-track="ui.911eb77e84.17"
                                    >
                                      {t('affiliateDashboard.referral.outcomesButton')}
                                    </button>
                                  </td>
                                </tr>
                                {String(outcomesLinkId) === String(row.linkId) && (
                                  <tr>
                                    <td colSpan={7} className="py-2">
                                      {referralAttributions.filter((a) => String(a.referralLinkId) === String(row.linkId)).length === 0 ? (
                                        <p className="text-fg-gray text-xs py-1">{t('affiliateDashboard.referral.noOutcomes')}</p>
                                      ) : (
                                        <div className="space-y-2">
                                          {referralAttributions.filter((a) => String(a.referralLinkId) === String(row.linkId)).map((a) => (
                                            <div key={a.id} className="bg-surf-gray-800/60 rounded-xl px-4 py-3">
                                              <div className="flex items-center gap-3">
                                                <div className="flex-1 min-w-0">
                                                  <p className="text-xs text-fg-white font-medium">{a.referredFirstName || '—'} <span className="text-[11px] text-fg-gray-muted">{t(a.sourceKind === 'existing_customer' ? 'affiliateDashboard.referral.sourceExistingCustomer' : 'affiliateDashboard.referral.sourceSignup')}</span></p>
                                                  <p className="text-[11px] text-fg-gray-muted mt-0.5">
                                                    {a.status === 'pending' && t('affiliateDashboard.referral.pendingAge', { days: a.ageDays })}
                                                    {a.status === 'confirmed' && t('affiliateDashboard.referral.firstCommission', { amount: fmt$(a.firstCommissionCents) })}
                                                    {a.status === 'reversed' && a.reversalReason}
                                                  </p>
                                                </div>
                                                <Badge text={t(`affiliateDashboard.referral.status.${a.status}`)} color={a.status === 'confirmed' ? 'green' : a.status === 'reversed' ? 'red' : 'yellow'} />
                                                {a.status !== 'reversed' && (
                                                  <>
                                                    <button
                                                      onClick={() => { setReverseOpenId(a.id); setCorrectionOpenId(null); }}
                                                      className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition" data-track="ui.911eb77e84.18"
                                                    >
                                                      {t('affiliateDashboard.referral.reverseButton')}
                                                    </button>
                                                    <button
                                                      onClick={() => { setCorrectionOpenId(a.id); setReverseOpenId(null); }}
                                                      className="px-2 py-1.5 text-[11px] font-semibold text-fg-gray hover:text-fg-white rounded-lg hover:bg-surf-gray-700 transition" data-track="ui.911eb77e84.20"
                                                    >
                                                      {t('affiliateDashboard.referral.correctionButton')}
                                                    </button>
                                                  </>
                                                )}
                                              </div>
                                              {reverseOpenId === a.id && (
                                                <div className="flex gap-2 mt-3">
                                                  <input
                                                    value={reverseDraft[a.id] || ''}
                                                    onChange={(e) => setReverseDraft((d) => ({ ...d, [a.id]: e.target.value }))}
                                                    placeholder={t('affiliateDashboard.referral.reverseReasonPlaceholder')}
                                                    maxLength={500}
                                                    aria-label={t('affiliateDashboard.referral.reverseReasonPlaceholder')}
                                                    className="flex-1 min-w-0 bg-surf-gray-900 border border-line-gray-600 rounded-lg px-2 py-1 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                                  />
                                                  <button onClick={() => reverseAttribution(a.id)} disabled={!(reverseDraft[a.id] || '').trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.19">{t('common.save')}</button>
                                                  <button onClick={() => setReverseOpenId(null)} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.22">{t('common.cancel')}</button>
                                                </div>
                                              )}
                                              {correctionOpenId === a.id && (
                                                <div className="flex flex-wrap gap-2 mt-3">
                                                  <select
                                                    value={(correctionDraft[a.id] || {}).action || 'reverse'}
                                                    onChange={(e) => setCorrectionDraft((d) => ({ ...d, [a.id]: { ...(d[a.id] || {}), action: e.target.value } }))}
                                                    className="bg-surf-gray-900 border border-line-gray-600 rounded-lg px-2 py-1 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                                  >
                                                    <option value="reverse">{t('affiliateDashboard.referral.correctionReverse')}</option>
                                                    <option value="reassign">{t('affiliateDashboard.referral.correctionReassign')}</option>
                                                  </select>
                                                  {(correctionDraft[a.id] || {}).action === 'reassign' && (
                                                    <select
                                                      value={(correctionDraft[a.id] || {}).targetLinkId || ''}
                                                      onChange={(e) => setCorrectionDraft((d) => ({ ...d, [a.id]: { ...(d[a.id] || {}), targetLinkId: e.target.value } }))}
                                                      className="bg-surf-gray-900 border border-line-gray-600 rounded-lg px-2 py-1 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                                    >
                                                      <option value="">{t('affiliateDashboard.referral.correctionTargetPlaceholder')}</option>
                                                      {referralLinks.filter((l) => l.status === 'active' && String(l.id) !== String(a.referralLinkId)).map((l) => (
                                                        <option key={l.id} value={l.id}>{l.label}</option>
                                                      ))}
                                                    </select>
                                                  )}
                                                  <input
                                                    value={(correctionDraft[a.id] || {}).reason || ''}
                                                    onChange={(e) => setCorrectionDraft((d) => ({ ...d, [a.id]: { ...(d[a.id] || {}), reason: e.target.value } }))}
                                                    placeholder={t('affiliateDashboard.referral.correctionReasonPlaceholder')}
                                                    maxLength={500}
                                                    aria-label={t('affiliateDashboard.referral.correctionReasonPlaceholder')}
                                                    className="flex-1 min-w-0 bg-surf-gray-900 border border-line-gray-600 rounded-lg px-2 py-1 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                                  />
                                                  <button
                                                    onClick={() => requestCorrection(a.id)}
                                                    disabled={!(correctionDraft[a.id] || {}).reason?.trim() || ((correctionDraft[a.id] || {}).action === 'reassign' && !(correctionDraft[a.id] || {}).targetLinkId)}
                                                    className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.21"
                                                  >
                                                    {t('affiliateDashboard.referral.correctionSubmit')}
                                                  </button>
                                                  <button onClick={() => setCorrectionOpenId(null)} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.23">{t('common.cancel')}</button>
                                                </div>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </Fragment>
                            ))}
                            <tr className="font-semibold">
                              <td className="py-2.5 pe-4 text-fg-white">{t('affiliateDashboard.referral.table.total')}</td>
                              <td className="py-2.5 pe-4 text-fg-white">{referralPerformance.totals.signups}</td>
                              <td className="py-2.5 pe-4 text-fg-white">{referralPerformance.totals.pending}</td>
                              <td className="py-2.5 pe-4 text-fg-white">{referralPerformance.totals.confirmed}</td>
                              <td className="py-2.5 pe-4 text-fg-white">{referralPerformance.totals.reversed}</td>
                              <td className="py-2.5 pe-4 text-fg-white">{fmt$(referralPerformance.totals.earnedCents)}</td>
                              <td />
                            </tr>
                          </tbody>
                        </AffiliateTable>
                      </div>
                    )}
                  </Card>
              </section>
              <section className="affiliate-section" hidden={view !== 'earnings'} aria-label={t('affiliateDashboard.workspace.earnings')}>
              {/* ── Payout history ───────────────────────────────────── */}
              <Card>
                <CardHeader icon={IcoDollar} title={t('affiliateDashboard.workspace.recentPayouts')}
                  right={<Btn variant="ghost" disabled={selectedProgram.earningsUnavailable} onClick={() => setPayout(true)}>{t('affiliateDashboard.actions.requestPayout')}</Btn>}
                />
                {payouts.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.payout.emptyState')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.payout.table.period')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.workspace.grossCommission')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.payout.table.method')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.payout.table.status')}</th>
                          <th className="text-start py-2">{t('affiliateDashboard.payout.table.sent')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {payouts.map((p) => (
                          <tr key={p.id}>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              <p>{p.program_type || '—'} #{p.affiliate_program_id}</p>
                              {p.period_start?.slice(0, 10)} → {p.period_end?.slice(0, 10)}
                            </td>
                            <td className="py-2.5 pe-4 font-semibold text-fg-white">{fmt$(p.total_commission_cents)}</td>
                            <td className="py-2.5 pe-4 text-fg-gray-muted capitalize">{p.payout_method || '—'}</td>
                            <td className="py-2.5 pe-4">
                              <Badge text={p.status} color={payoutStatusColor(p.status)} />
                              {/* Slice 6d (D-829): the stored failure reason was never shown to the owner. */}
                              {p.status === 'failed' && p.failed_reason && (
                                <p className="text-[11px] text-fg-red-muted mt-1">{t('affiliateDashboard.statements.failedReason', { reason: failedReasonLabel(p.failed_reason) })}</p>
                              )}
                            </td>
                            <td className="py-2.5 text-fg-gray-muted">{p.sent_at ? new Date(p.sent_at).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) : '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              {/* ── Earnings statements (Slice 6d, D-828..D-829) ─────────────── */}
              <Card>
                <CardHeader icon={IcoDollar} title={t('affiliateDashboard.statements.title')}
                  right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.statements.helper')}</span>}
                />
                <div className="flex items-center gap-2 mb-3">
                  <select
                    value={statementsStatus}
                    onChange={(e) => {reads.current.invalidate('statements');reads.current.invalidate('statementDetail');setStatements([]);setStatementsLoading(true);setExpandedStatementId(null);setStatementDetail(null);setDisputeDescription("");setStatementsStatus(e.target.value);}}
                    className="bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                    aria-label={t('affiliateDashboard.statements.filterAll')}
                  >
                    <option value="">{t('affiliateDashboard.statements.filterAll')}</option>
                    {['pending', 'processing', 'completed', 'failed', 'reversed'].map((s) => (
                      <option key={s} value={s} className="capitalize">{s}</option>
                    ))}
                  </select>
                  <Btn variant="ghost" onClick={downloadApprovedEarnings} disabled={exportBusy}>
                    {t('affiliateDashboard.export.button')}
                  </Btn>
                </div>
                {statementsLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.statements ? (
                  <LoadErrorState
                    message={t('affiliateDashboard.errors.loadStatements')}
                    retryLabel={t('common.retry')}
                    onRetry={() => loadStatements(selectedProgram?.id, statementsStatus)}
                  />
                ) : statements.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.statements.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.period')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.amount')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.payable')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.commissions')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.status')}</th>
                          <th className="text-start py-2">{t('affiliateDashboard.statements.table.reference')}</th>
                          <th className="text-start py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {statements.map((s) => (
                          <Fragment key={s.id}>
                            <tr>
                              <td className="py-2.5 pe-4 text-fg-gray">
                                {s.period_start?.slice(0, 10)} → {s.period_end?.slice(0, 10)}
                              </td>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">{fmt$(s.total_commission_cents)}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{fmt$(s.payable_cents)}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{s.commission_count}</td>
                              <td className="py-2.5 pe-4">
                                <Badge text={s.status} color={payoutStatusColor(s.status)} />
                                {s.status === 'failed' && s.failed_reason && (
                                  <p className="text-[11px] text-fg-red-muted mt-1">{t('affiliateDashboard.statements.failedReason', { reason: failedReasonLabel(s.failed_reason) })}</p>
                                )}
                              </td>
                              <td className="py-2.5 pe-4 text-fg-gray-muted">{s.payout_reference || '—'}</td>
                              <td className="py-2.5 text-end">
                                <Btn variant="ghost" onClick={() => toggleStatementDetail(selectedProgram.id, s.id)}>
                                  {expandedStatementId === String(s.id) ? t('affiliateDashboard.statements.hideDetail') : t('affiliateDashboard.statements.showDetail')}
                                </Btn>
                              </td>
                            </tr>
                            {expandedStatementId === String(s.id) && (
                              <tr>
                                <td colSpan={7} className="py-3">
                                  {statementDetailLoading ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                                  ) : loadErrors.statementDetail ? (
                                    <LoadErrorState
                                      message={t('affiliateDashboard.errors.loadStatementDetail')}
                                      retryLabel={t('common.retry')}
                                      onRetry={() => loadStatementDetail(selectedProgram.id, s.id)}
                                    />
                                  ) : !statementDetail ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.errors.loadAffiliateData')}</p>
                                  ) : (
                                    <div className="bg-surf-gray-800/60 rounded-xl p-4 space-y-3">
                                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.statements.detailTitle')}</p>
                                      <div className="grid grid-cols-2 gap-2 text-xs text-fg-gray">
                                        <span>{t('affiliateDashboard.statements.table.method')}</span>
                                        <span className="capitalize">{statementDetail.statement.payout_method || '—'}</span>
                                        <span>{t('affiliateDashboard.statements.table.sent')}</span>
                                        <span>{statementDetail.statement.sent_at ? new Date(statementDetail.statement.sent_at).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) : '—'}</span>
                                        <span>{t('affiliateDashboard.statements.table.received')}</span>
                                        <span>{statementDetail.statement.received_at ? new Date(statementDetail.statement.received_at).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) : '—'}</span>
                                      </div>
                                      {statementDetail.prorated && (
                                        <p className="text-[11px] text-fg-yellow-muted">{t('affiliateDashboard.statements.proratedNote', { amount: fmt$(statementDetail.proratedCents) })}</p>
                                      )}
                                      {statementDetail.voidedCount > 0 && (
                                        <p className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.statements.voidedNote', { count: statementDetail.voidedCount, amount: fmt$(statementDetail.voidedCents) })}</p>
                                      )}
                                      {/* ── Statement dispute (Slice 6d, D-831) ── */}
                                      {(() => {
                                        const openDispute = disputes.find((d) => String(d.payout_id) === String(s.id) && d.status === 'open');
                                        if (openDispute) {
                                          return (
                                            <p className="text-[11px] text-fg-gray-muted">
                                              {t('affiliateDashboard.disputes.alreadyOpen')} {t(`affiliateDashboard.disputes.reasonLabels.${openDispute.reason}`)} — {openDispute.description}
                                            </p>
                                          );
                                        }
                                        return (
                                          <div className="space-y-2 border-t border-line-gray-700 pt-3">
                                            <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.disputes.formTitle')}</p>
                                            <select
                                              value={disputeReason}
                                              onChange={(e) => setDisputeReason(e.target.value)}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                              aria-label={t('affiliateDashboard.disputes.reasonLabel')}
                                            >
                                              {['wrong_total', 'missing_commission', 'wrong_period', 'other'].map((r) => (
                                                <option key={r} value={r}>{t(`affiliateDashboard.disputes.reasonLabels.${r}`)}</option>
                                              ))}
                                            </select>
                                            <textarea
                                              value={disputeDescription}
                                              onChange={(e) => setDisputeDescription(e.target.value)}
                                              placeholder={t('affiliateDashboard.disputes.descriptionPlaceholder')}
                                              rows={3}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              aria-label={t('affiliateDashboard.disputes.descriptionLabel')}
                                            />
                                            <Btn variant="ghost" onClick={() => submitStatementDispute(selectedProgram.id, s.id)} disabled={disputeSubmitting || !disputeDescription.trim()}>
                                              {t('affiliateDashboard.disputes.submit')}
                                            </Btn>
                                          </div>
                                        );
                                      })()}
                                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.statements.commissionsTitle')}</p>
                                      {statementDetail.commissions.length === 0 ? (
                                        <p className="text-fg-gray text-xs">{t('affiliateDashboard.statements.commissionsEmpty')}</p>
                                      ) : (
                                        <AffiliateTable className="w-full text-xs">
                                          <thead>
                                            <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                                              <th className="text-start py-1 pe-4">{t('affiliateDashboard.statements.order')}</th>
                                              <th className="text-start py-1 pe-4">{t('affiliateDashboard.statements.product')}</th>
                                              <th className="text-start py-1 pe-4">{t('affiliateDashboard.statements.commission')}</th>
                                              <th className="text-start py-1">{t('affiliateDashboard.statements.table.status')}</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-line-gray-800">
                                            {statementDetail.commissions.map((c) => (
                                              <tr key={c.id}>
                                                <td className="py-2 pe-4 text-fg-gray-muted">#{c.order_id}</td>
                                                <td className="py-2 pe-4 text-fg-gray">{c.product_name}</td>
                                                <td className="py-2 pe-4 text-fg-white">{fmt$(c.commission_cents)}</td>
                                                <td className="py-2"><Badge text={c.status} color={payoutStatusColor(c.status)} /></td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </AffiliateTable>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              {/* ── Earnings adjustment history (Slice 6d, D-830) ───────────── */}
              <Card
                header={
                  <CardHeader icon={IcoDollar} title={t('affiliateDashboard.adjustments.title')}
                    right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.adjustments.helper')}</span>}
                  />
                }
              >
                <div className="flex items-center gap-2 mb-3">
                  <select
                    value={adjustmentsKind}
                    onChange={(e) => {reads.current.invalidate('adjustments');setAdjustments([]);setAdjustmentsLoading(true);setAdjustmentsKind(e.target.value);}}
                    className="bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                    aria-label={t('affiliateDashboard.adjustments.filterAll')}
                  >
                    <option value="">{t('affiliateDashboard.adjustments.filterAll')}</option>
                    {['commission_voided', 'payout_failed', 'attribution_reversed', 'correction_decided'].map((k) => (
                      <option key={k} value={k}>{t(`affiliateDashboard.adjustments.kindLabels.${k}`)}</option>
                    ))}
                  </select>
                </div>
                {adjustmentsLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.adjustments ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadAdjustments(selectedProgram.id,adjustmentsKind)} />) : adjustments.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.adjustments.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.adjustments.dateLabel')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.adjustments.reasonLabel')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.adjustments.amountLabel')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {adjustments.map((a) => (
                          <tr key={a.id}>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              {a.occurred_at ? new Date(a.occurred_at).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) : '—'}
                            </td>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              <span className="font-semibold text-fg-white">{t(`affiliateDashboard.adjustments.kindLabels.${a.kind}`)}</span>
                              {a.outcome && <span className="ml-2 capitalize text-fg-gray-muted">({a.outcome})</span>}
                              <span className="block text-[11px] text-fg-gray-muted mt-0.5">{adjustmentReasonLabel(a)}</span>
                              <span className="block text-[11px] text-fg-gray-muted mt-0.5">{a.actor_name || t('affiliateDashboard.adjustments.systemActor')}</span>
                            </td>
                            <td className={`py-2.5 pe-4 font-semibold ${a.amount_cents != null && a.amount_cents < 0 ? 'text-fg-red-muted' : 'text-fg-white'}`}>
                              {a.amount_cents == null ? '—' : fmt$(a.amount_cents)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              {/* ── Statement disputes (Slice 6d, D-831) ─────────────────────── */}
              <Card
                header={
                  <CardHeader icon={IcoDollar} title={t('affiliateDashboard.disputes.title')}
                    right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.disputes.helper')}</span>}
                  />
                }
              >
                {disputesLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.disputes ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadDisputes(selectedProgram.id)} />) : disputes.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.disputes.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.period')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.disputes.reasonLabel')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.statements.table.status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {disputes.map((d) => (
                          <tr key={d.id}>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              {d.period_start?.slice(0, 10)} → {d.period_end?.slice(0, 10)}
                            </td>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              <span className="font-semibold text-fg-white">{t(`affiliateDashboard.disputes.reasonLabels.${d.reason}`)}</span>
                              <span className="block text-[11px] text-fg-gray-muted mt-0.5">{d.description}</span>
                              {d.decision_note && (
                                <span className="block text-[11px] text-fg-gray-muted mt-0.5">{t('affiliateDashboard.disputes.decisionNoteLabel')}: {d.decision_note}</span>
                              )}
                            </td>
                            <td className="py-2.5 pe-4">
                              <Badge text={t(`affiliateDashboard.disputes.statusLabels.${d.status}`)} color={d.status === 'open' ? 'yellow' : d.status === 'resolved' ? 'green' : 'gray'} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              </section>
              <section className="affiliate-section" hidden={view !== 'fulfillment'} aria-label={t('affiliateDashboard.workspace.fulfillment')}>
              {/* ── Supplier orders (Slice 6e, D-833/D-835) ─────────────── */}
              <Card>
                <CardHeader icon={IcoPackage} title={t('affiliateDashboard.supplierOrders.title')}
                  right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.helper')}</span>}
                />
                <div className="flex items-center gap-2 mb-3">
                  <select
                    value={supplierOrdersStatus}
                    onChange={(e) => {reads.current.invalidate('supplierOrders');reads.current.invalidate('supplierOrderDetail');setSupplierOrders([]);setSupplierOrdersLoading(true);setExpandedSupplierOrderId(null);setSupplierOrderDetail(null);setSupplierOrdersStatus(e.target.value);}}
                    className="bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                    aria-label={t('affiliateDashboard.supplierOrders.filterAll')}
                  >
                    <option value="">{t('affiliateDashboard.supplierOrders.filterAll')}</option>
                    {['paid', 'processing', 'completed'].map((s) => (
                      <option key={s} value={s} className="capitalize">{s}</option>
                    ))}
                  </select>
                </div>
                {supplierOrdersLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.supplierOrders ? (
                  <LoadErrorState
                    message={t('affiliateDashboard.errors.loadSupplierOrders')}
                    retryLabel={t('common.retry')}
                    onRetry={() => loadSupplierOrders(selectedProgram?.id, supplierOrdersStatus)}
                  />
                ) : supplierOrders.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.supplierOrders.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.order')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.date')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.items')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.quantity')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.total')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.status')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.decision')}</th>
                          <th className="text-start py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {supplierOrders.map((o) => (
                          <Fragment key={o.id}>
                            <tr>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">#{o.id}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{o.created_at?.slice(0, 10)}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{o.item_count}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{o.total_quantity}</td>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">{fmtProduct(o.program_total_cents,o.currency_code || o.currency)}</td>
                              <td className="py-2.5 pe-4">
                                <Badge text={o.status} color={o.status === 'completed' ? 'green' : o.status === 'processing' ? 'blue' : 'yellow'} />
                                {o.has_open_escalation && (
                                  <span className="block text-[11px] text-fg-yellow-muted mt-1">{t('affiliateDashboard.supplierOrders.escalated')}</span>
                                )}
                              </td>
                              <td className="py-2.5 pe-4">
                                {o.decision ? (
                                  <Badge text={t(`affiliateDashboard.supplierOrders.decision.${o.decision.decision}`)} color={o.decision.decision === 'accepted' ? 'green' : 'red'} />
                                ) : (
                                  <span className="text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.decision.awaiting')}</span>
                                )}
                              </td>
                              <td className="py-2.5 text-end">
                                <button onClick={() => toggleSupplierOrderDetail(selectedProgram.id, o.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.25">
                                  {expandedSupplierOrderId === String(o.id) ? t('affiliateDashboard.supplierOrders.hideDetail') : t('affiliateDashboard.supplierOrders.showDetail')}
                                </button>
                              </td>
                            </tr>
                            {expandedSupplierOrderId === String(o.id) && (
                              <tr>
                                <td colSpan={8} className="py-3">
                                  {supplierOrderDetailLoading ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                                  ) : loadErrors.supplierOrderDetail ? (
                                    <LoadErrorState
                                      message={t('affiliateDashboard.errors.loadSupplierOrderDetail')}
                                      retryLabel={t('common.retry')}
                                      onRetry={() => loadSupplierOrderDetail(selectedProgram.id, o.id)}
                                    />
                                  ) : !supplierOrderDetail ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.errors.loadAffiliateData')}</p>
                                  ) : (
                                    <div className="bg-surf-gray-800/60 rounded-xl p-4 space-y-3">
                                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.supplierOrders.detailTitle')}</p>
                                      <div className="overflow-x-auto">
                                        <AffiliateTable className="w-full text-xs">
                                          <thead>
                                            <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.product')}</th>
                                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.quantity')}</th>
                                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.fulfilled')}</th>
                                              <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierOrders.table.unitPrice')}</th>
                                              <th className="text-start py-2">{t('affiliateDashboard.supplierOrders.table.lineTotal')}</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-line-gray-800">
                                            {supplierOrderDetail.lines.map((line) => (
                                              <tr key={line.id}>
                                                <td className="py-2 pe-4 text-fg-gray">{line.product_name}</td>
                                                <td className="py-2 pe-4 text-fg-gray">{line.quantity}</td>
                                                <td className="py-2 pe-4 text-fg-gray">{t('affiliateDashboard.supplierOrders.fulfilledLine', { fulfilled: line.fulfilled_quantity ?? 0, quantity: line.quantity })}</td>
                                                <td className="py-2 pe-4 text-fg-gray">{fmtProduct(line.unit_price_cents,line.currency_code || supplierOrderDetail?.order?.currency_code)}</td>
                                                <td className="py-2 font-semibold text-fg-white">{fmtProduct(line.total_price_cents,line.currency_code || supplierOrderDetail?.order?.currency_code)}</td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </AffiliateTable>
                                      </div>
                                      {/* ── Fulfillment (Slice 6f, D-840) ── */}
                                      {supplierOrderDetail.decision?.decision === 'accepted' && (
                                        <div className="space-y-2">
                                          {fulfillError && (
                                            <p className="text-xs text-fg-red-muted">{fulfillError}</p>
                                          )}
                                          <p className="text-xs text-fg-gray">
                                            {supplierOrderDetail.order.fulfillment?.status === 'full'
                                              ? t('affiliateDashboard.supplierOrders.fulfillmentFull')
                                              : supplierOrderDetail.order.fulfillment?.status === 'partial'
                                                ? t('affiliateDashboard.supplierOrders.fulfillmentPartial', { fulfilled: supplierOrderDetail.order.fulfillment.fulfilled_quantity, total: supplierOrderDetail.order.fulfillment.total_quantity })
                                                : t('affiliateDashboard.supplierOrders.fulfillmentNone')}
                                          </p>
                                          {supplierOrderDetail.lines.filter((line) => (line.remaining_quantity ?? 0) > 0).map((line) => (
                                            <div key={line.id} className="flex items-center gap-2">
                                              <span className="text-xs text-fg-gray flex-1">{line.product_name}</span>
                                              <input
                                                type="number"
                                                min={1}
                                                max={line.remaining_quantity}
                                                value={fulfillDraft[line.id] ?? ''}
                                                onChange={(e) => setFulfillDraft((d) => ({ ...d, [line.id]: e.target.value }))}
                                                placeholder={t('affiliateDashboard.supplierOrders.fulfillQuantityPlaceholder', { max: line.remaining_quantity })}
                                                className="w-24 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              />
                                            </div>
                                          ))}
                                          {supplierOrderDetail.lines.some((line) => (line.remaining_quantity ?? 0) > 0) && (
                                            <button onClick={() => fulfillSupplierOrderLines(selectedProgram.id, supplierOrderDetail.order.id)} disabled={fulfilling} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.35">
                                              {t('affiliateDashboard.supplierOrders.fulfillLabel')}
                                            </button>
                                          )}
                                        </div>
                                      )}
                                      <div className="grid grid-cols-2 gap-2 text-xs text-fg-gray">
                                        <span>{t('affiliateDashboard.supplierOrders.table.total')}</span>
                                        <span className="text-end font-semibold text-fg-white">{fmtProduct(supplierOrderDetail.order.program_total_cents,supplierOrderDetail.order.currency_code)}</span>
                                        <span>{t('affiliateDashboard.supplierOrders.age')}</span>
                                        <span className="text-end">{t('affiliateDashboard.supplierOrders.ageDays', { days: supplierOrderDetail.order.age_days ?? 0 })}</span>
                                        {supplierOrderDetail.order.fulfillment_method === 'pickup' && (
                                          <>
                                            <span>{t('affiliateDashboard.supplierOrders.fulfillment')}</span>
                                            <span className="text-end">{t('affiliateDashboard.supplierOrders.pickup')}</span>
                                            {supplierOrderDetail.order.pickup_window_start && (
                                              <>
                                                <span>{t('affiliateDashboard.supplierOrders.pickupWindow')}</span>
                                                <span className="text-end">{new Date(supplierOrderDetail.order.pickup_window_start).toLocaleString(i18n.language === 'ht' ? 'fr-HT' : i18n.language, { dateStyle: 'medium', timeStyle: 'short' })} - {new Date(supplierOrderDetail.order.pickup_window_end).toLocaleString(i18n.language === 'ht' ? 'fr-HT' : i18n.language, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                                              </>
                                            )}
                                          </>
                                        )}
                                        {supplierOrderDetail.order.shipping_address && (
                                          <>
                                            <span>{t('affiliateDashboard.supplierOrders.shippingAddress')}</span>
                                            <span className="text-end">{[supplierOrderDetail.order.shipping_address.street, supplierOrderDetail.order.shipping_address.city, supplierOrderDetail.order.shipping_address.state, supplierOrderDetail.order.shipping_address.zip].filter(Boolean).join(', ') || '—'}</span>
                                          </>
                                        )}
                                      </div>
                                      {supplierOrderDetail.commissions.length > 0 && (
                                        <p className="text-[11px] text-fg-gray-muted">
                                          {t('affiliateDashboard.supplierOrders.commissionNote', { count: supplierOrderDetail.commissions.length, cents: fmt$(affiliateSum(supplierOrderDetail.commissions.map(c=>c.commission_cents))) })}
                                        </p>
                                      )}
                                      {/* ── Accept / decline (Slice 6e, D-834) ── */}
                                      {supplierOrderDetail.decision ? (
                                        <div className="text-xs text-fg-gray space-y-1">
                                          <p>{t('affiliateDashboard.supplierOrders.decidedOn', { date: supplierOrderDetail.decision.decided_at?.slice(0, 10) || '' })}: <span className="font-semibold text-fg-white">{t(`affiliateDashboard.supplierOrders.decision.${supplierOrderDetail.decision.decision}`)}</span></p>
                                          {supplierOrderDetail.decision.reason && (
                                            <p><span className="text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.decisionReasonLabel')}: </span>{supplierOrderDetail.decision.reason}</p>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="space-y-2">
                                          {decideError && (
                                            <p className="text-xs text-fg-red-muted">{decideError}</p>
                                          )}
                                          <div className="flex gap-3">
                                            <button onClick={() => decideSupplierOrder(selectedProgram.id, supplierOrderDetail.order.id, 'accept')} disabled={decidingOrder} className="text-xs font-semibold text-fg-emerald-muted hover:text-fg-emerald disabled:text-fg-gray" data-track="ui.911eb77e84.26">{t('affiliateDashboard.supplierOrders.accept')}</button>
                                            <button onClick={() => { setDecideError(''); setDeclineOpenId(String(supplierOrderDetail.order.id)); }} disabled={decidingOrder} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.27">{t('affiliateDashboard.supplierOrders.decline')}</button>
                                          </div>
                                          {declineOpenId === String(supplierOrderDetail.order.id) && (
                                            <div className="space-y-2">
                                              <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.declineReasonLabel')}</label>
                                              <input
                                                value={declineDraft[supplierOrderDetail.order.id] || ''}
                                                onChange={(e) => setDeclineDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: e.target.value }))}
                                                placeholder={t('affiliateDashboard.supplierOrders.declineReasonPlaceholder')}
                                                maxLength={500}
                                                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              />
                                              <div className="flex gap-3">
                                                <button onClick={() => decideSupplierOrder(selectedProgram.id, supplierOrderDetail.order.id, 'decline', declineDraft[supplierOrderDetail.order.id] || '')} disabled={decidingOrder || !(declineDraft[supplierOrderDetail.order.id] || '').trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.28">{t('common.save')}</button>
                                                <button onClick={() => setDeclineOpenId(null)} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.29">{t('common.cancel')}</button>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      {/* ── Shipment (Slice 6f, D-838/D-839) ── */}
                                      {supplierOrderDetail.decision?.decision === 'accepted' && ['paid', 'processing'].includes(supplierOrderDetail.order.status) ? (
                                        <div className="space-y-2">
                                          {shipError && (
                                            <p className="text-xs text-fg-red-muted">{shipError}</p>
                                          )}
                                          {supplierOrderDetail.order.shipped_at && (
                                            <p className="text-xs text-fg-gray">{t('affiliateDashboard.supplierOrders.shippedOn', { date: supplierOrderDetail.order.shipped_at?.slice(0, 10) || '' })}</p>
                                          )}
                                          <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.trackingNumberLabel')}</label>
                                          <input
                                            value={(shipDraft[supplierOrderDetail.order.id] || {}).trackingNumber ?? supplierOrderDetail.order.tracking_number ?? ''}
                                            onChange={(e) => setShipDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), trackingNumber: e.target.value } }))}
                                            placeholder={t('affiliateDashboard.supplierOrders.trackingNumberPlaceholder')}
                                            maxLength={255}
                                            className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                          />
                                          <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.carrierLabel')}</label>
                                          <input
                                            value={(shipDraft[supplierOrderDetail.order.id] || {}).carrier || ''}
                                            onChange={(e) => setShipDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), carrier: e.target.value } }))}
                                            placeholder={t('affiliateDashboard.supplierOrders.carrierPlaceholder')}
                                            maxLength={120}
                                            className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                          />
                                          <div className="flex gap-3">
                                            <button onClick={() => shipSupplierOrder(selectedProgram.id, supplierOrderDetail.order.id)} disabled={shippingOrder} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.34">
                                              {supplierOrderDetail.order.status === 'processing' ? t('affiliateDashboard.supplierOrders.saveTracking') : t('affiliateDashboard.supplierOrders.shipLabel')}
                                            </button>
                                          </div>
                                        </div>
                                      ) : supplierOrderDetail.order.shipped_at ? (
                                        <p className="text-xs text-fg-gray">
                                          {t('affiliateDashboard.supplierOrders.shippedOn', { date: supplierOrderDetail.order.shipped_at?.slice(0, 10) || '' })}
                                          {' · '}
                                          {supplierOrderDetail.order.tracking_number
                                            ? t('affiliateDashboard.supplierOrders.trackingLine', { number: supplierOrderDetail.order.tracking_number })
                                            : t('affiliateDashboard.supplierOrders.noTracking')}
                                        </p>
                                      ) : null}
                                      {/* ── Delay (Slice 6f, D-841) ── */}
                                      {supplierOrderDetail.decision?.decision === 'accepted' && (() => {
                                        const openDelay = (supplierOrderDetail.delays || []).find((d) => d.status === 'open');
                                        if (openDelay) {
                                          return (
                                            <div className="text-xs text-fg-gray space-y-1">
                                              <p><span className="font-semibold text-fg-yellow-muted">{t('affiliateDashboard.supplierOrders.delayOpen')}</span>: {t(`affiliateDashboard.supplierOrders.delayReasonLabels.${openDelay.reason}`)}</p>
                                              <p className="text-fg-gray-muted">{openDelay.message}</p>
                                              <button onClick={() => resolveSupplierOrderDelay(selectedProgram.id, supplierOrderDetail.order.id, openDelay.id)} disabled={delaying} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.37">
                                                {t('affiliateDashboard.supplierOrders.delayResolve')}
                                              </button>
                                              {delayError && (
                                                <p className="text-xs text-fg-red-muted">{delayError}</p>
                                              )}
                                            </div>
                                          );
                                        }
                                        return (
                                          <div className="space-y-2">
                                            {delayError && (
                                              <p className="text-xs text-fg-red-muted">{delayError}</p>
                                            )}
                                            <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.delayReasonLabel')}</label>
                                            <select
                                              value={(delayDraft[supplierOrderDetail.order.id] || {}).reason || 'other'}
                                              onChange={(e) => setDelayDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), reason: e.target.value } }))}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                            >
                                              {['awaiting_stock', 'carrier_delay', 'supplier_delay', 'other'].map((reason) => (
                                                <option key={reason} value={reason}>{t(`affiliateDashboard.supplierOrders.delayReasonLabels.${reason}`)}</option>
                                              ))}
                                            </select>
                                            <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.delayMessageLabel')}</label>
                                            <input
                                              value={(delayDraft[supplierOrderDetail.order.id] || {}).message || ''}
                                              onChange={(e) => setDelayDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), message: e.target.value } }))}
                                              placeholder={t('affiliateDashboard.supplierOrders.delayMessagePlaceholder')}
                                              maxLength={1000}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                            />
                                            <div className="flex gap-3">
                                              <button onClick={() => raiseSupplierOrderDelay(selectedProgram.id, supplierOrderDetail.order.id)} disabled={delaying || !((delayDraft[supplierOrderDetail.order.id] || {}).message || '').trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.36">
                                                {t('affiliateDashboard.supplierOrders.delayRaise')}
                                              </button>
                                            </div>
                                          </div>
                                        );
                                      })()}
                                      {/* ── Fulfillment (Slice 6e, D-836) ── */}
                                      <p className="text-[11px] text-fg-gray-muted">
                                        {t('affiliateDashboard.supplierOrders.noDeadline')}
                                        {supplierOrderDetail.order.awaiting_acceptance ? ` ${t('affiliateDashboard.supplierOrders.awaitingAcceptance')}` : ''}
                                      </p>
                                      {/* ── Escalation (Slice 6e, D-837) ── */}
                                      {(() => {
                                        const openEscalation = (supplierOrderDetail.escalations || []).find((e) => e.status === 'open');
                                        if (openEscalation) {
                                          return (
                                            <div className="text-xs text-fg-gray space-y-1">
                                              <p><span className="font-semibold text-fg-yellow-muted">{t('affiliateDashboard.supplierOrders.escalationOpen')}</span>: {t(`affiliateDashboard.supplierOrders.escalationReasonLabels.${openEscalation.reason}`)}</p>
                                              <p className="text-fg-gray-muted">{openEscalation.description}</p>
                                            </div>
                                          );
                                        }
                                        return (
                                          <div className="space-y-2">
                                            {escalateError && (
                                              <p className="text-xs text-fg-red-muted">{escalateError}</p>
                                            )}
                                            {escalateOpenId === String(supplierOrderDetail.order.id) ? (
                                              <div className="space-y-2">
                                                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.escalationReasonLabel')}</label>
                                                <select
                                                  value={(escalateDraft[supplierOrderDetail.order.id] || {}).reason || 'unaccepted'}
                                                  onChange={(e) => setEscalateDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), reason: e.target.value } }))}
                                                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                                >
                                                  {['unaccepted', 'fulfillment_stuck', 'buyer_reported', 'other'].map((r) => (
                                                    <option key={r} value={r}>{t(`affiliateDashboard.supplierOrders.escalationReasonLabels.${r}`)}</option>
                                                  ))}
                                                </select>
                                                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierOrders.escalationDescriptionLabel')}</label>
                                                <input
                                                  value={(escalateDraft[supplierOrderDetail.order.id] || {}).description || ''}
                                                  onChange={(e) => setEscalateDraft((d) => ({ ...d, [supplierOrderDetail.order.id]: { ...(d[supplierOrderDetail.order.id] || {}), description: e.target.value } }))}
                                                  placeholder={t('affiliateDashboard.supplierOrders.escalationDescriptionPlaceholder')}
                                                  maxLength={2000}
                                                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                                />
                                                <div className="flex gap-3">
                                                  <button onClick={() => raiseSupplierOrderEscalation(selectedProgram.id, supplierOrderDetail.order.id)} disabled={escalating || !((escalateDraft[supplierOrderDetail.order.id] || {}).description || '').trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.31">{t('common.save')}</button>
                                                  <button onClick={() => setEscalateOpenId(null)} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.32">{t('common.cancel')}</button>
                                                </div>
                                              </div>
                                            ) : (
                                              <button onClick={() => { setEscalateError(''); setEscalateOpenId(String(supplierOrderDetail.order.id)); }} disabled={escalating} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.33">{t('affiliateDashboard.supplierOrders.escalate')}</button>
                                            )}
                                          </div>
                                        );
                                      })()}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              {/* ── Supplier returns (Slice 6h, D-867/D-869) ─────────────── */}
              <Card>
                <CardHeader icon={IcoPackage} title={t('affiliateDashboard.supplierReturns.title')}
                  right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.helper')}</span>}
                />
                <div className="flex items-center gap-2 mb-3">
                  <select
                    value={supplierReturnsStatus}
                    onChange={(e) => {reads.current.invalidate('supplierReturns');reads.current.invalidate('supplierReturnDetail');setSupplierReturns([]);setSupplierReturnsLoading(true);setExpandedSupplierReturnId(null);setSupplierReturnDetail(null);setSupplierReturnsStatus(e.target.value);}}
                    className="bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                    aria-label={t('affiliateDashboard.supplierReturns.filterAll')}
                  >
                    <option value="">{t('affiliateDashboard.supplierReturns.filterAll')}</option>
                    {['requested', 'approved', 'declined', 'cancelled', 'return_shipped', 'received', 'replacement_shipped', 'refunded'].map((s) => (
                      <option key={s} value={s}>{t(`affiliateDashboard.supplierReturns.statusLabels.${s}`)}</option>
                    ))}
                  </select>
                </div>
                {supplierReturnsLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.supplierReturns ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadSupplierReturns(selectedProgram.id,supplierReturnsStatus)} />) : supplierReturns.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.supplierReturns.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.return')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.order')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.date')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.items')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.status')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.table.tracking')}</th>
                          <th className="text-start py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {supplierReturns.map((r) => (
                          <Fragment key={r.id}>
                            <tr>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">#{String(r.id).slice(0, 8)}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">#{r.order_id}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{r.created_at?.slice(0, 10)}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">{r.line_count ? t('affiliateDashboard.supplierReturns.lineCount', { count: r.line_count }) : t('affiliateDashboard.supplierReturns.wholeOrder')}</td>
                              <td className="py-2.5 pe-4">
                                <Badge text={t(`affiliateDashboard.supplierReturns.statusLabels.${r.status}`)} color={r.status === 'declined' || r.status === 'cancelled' ? 'red' : r.status === 'refunded' || r.status === 'replacement_shipped' ? 'green' : r.status === 'requested' ? 'yellow' : 'blue'} />
                              </td>
                              <td className="py-2.5 pe-4 text-fg-gray">{t(`affiliateDashboard.supplierReturns.trackingStates.${r.tracking_state}`)}</td>
                              <td className="py-2.5 text-end">
                                <button onClick={() => toggleSupplierReturnDetail(selectedProgram.id, r.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.47">
                                  {expandedSupplierReturnId === String(r.id) ? t('affiliateDashboard.supplierReturns.hideDetail') : t('affiliateDashboard.supplierReturns.showDetail')}
                                </button>
                              </td>
                            </tr>
                            {expandedSupplierReturnId === String(r.id) && (
                              <tr>
                                <td colSpan={7} className="py-3">
                                  {supplierReturnDetailLoading ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                                  ) : loadErrors.supplierReturnDetail ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadSupplierReturnDetail(selectedProgram.id,expandedSupplierReturnId)} />) : !supplierReturnDetail ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.errors.loadAffiliateData')}</p>
                                  ) : (
                                    <div className="bg-surf-gray-800/60 rounded-xl p-4 space-y-3">
                                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.supplierReturns.detailTitle')}</p>
                                      <p className="text-xs text-fg-gray"><span className="font-semibold text-fg-white">{t('affiliateDashboard.supplierReturns.reason')}:</span> {supplierReturnDetail.return.reason}</p>
                                      <div className="text-xs text-fg-gray space-y-1">
                                        <p>{t('affiliateDashboard.supplierReturns.orderStatus')}: {supplierReturnDetail.order?.status || '—'}</p>
                                        <p>{t('affiliateDashboard.supplierReturns.shippedAt')}: {supplierReturnDetail.order?.shipped_at ? supplierReturnDetail.order.shipped_at.slice(0, 10) : '—'}</p>
                                        <p>{t('affiliateDashboard.supplierReturns.deliveredAt')}: {supplierReturnDetail.order?.delivered_at ? supplierReturnDetail.order.delivered_at.slice(0, 10) : '—'}</p>
                                        {supplierReturnDetail.return.return_tracking_number && (
                                          <p>{t('affiliateDashboard.supplierReturns.returnTrackingNumber')}: {supplierReturnDetail.return.return_tracking_number}</p>
                                        )}
                                      </div>
                                      {(supplierReturnDetail.lines || []).length > 0 && (
                                        <div className="overflow-x-auto">
                                          <AffiliateTable className="w-full text-xs">
                                            <thead>
                                              <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.lines.product')}</th>
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.lines.returned')}</th>
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.supplierReturns.lines.fulfilled')}</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-line-gray-800">
                                              {(supplierReturnDetail.lines || []).map((l) => (
                                                <tr key={l.id}>
                                                  <td className="py-2 pe-4 text-fg-gray">{l.product_name}</td>
                                                  <td className="py-2 pe-4 text-fg-gray">{l.quantity}</td>
                                                  <td className="py-2 pe-4 text-fg-gray">{l.fulfilled_quantity}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </AffiliateTable>
                                        </div>
                                      )}
                                      {(supplierReturnDetail.return.supplier_note || supplierReturnDetail.return.admin_note) && (
                                        <p className="text-xs text-fg-gray"><span className="font-semibold text-fg-white">{t('affiliateDashboard.supplierReturns.decisionNote')}:</span> {supplierReturnDetail.return.supplier_note || supplierReturnDetail.return.admin_note}</p>
                                      )}
                                      <div className="space-y-1">
                                        <p className="text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.events')}</p>
                                        {(supplierReturnDetail.events || []).map((e) => (
                                          <p key={e.id} className="text-xs text-fg-gray">
                                            {t(`affiliateDashboard.supplierReturns.eventLabels.${e.event}`)} — {e.created_at?.slice(0, 10)}
                                            {e.note ? `: ${e.note}` : ''}
                                          </p>
                                        ))}
                                      </div>
                                      {/* ── Receive (Slice 6h, D-869) ── */}
                                      {supplierReturnDetail.return.status === 'return_shipped' && (
                                        <div className="space-y-2">
                                          {receiveError && (
                                            <p className="text-xs text-fg-red-muted">{receiveError}</p>
                                          )}
                                          <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.receiveNoteLabel')}</label>
                                          <input
                                            value={(receiveDraft[supplierReturnDetail.return.id] || {}).note || ''}
                                            onChange={(e) => setReceiveDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { note: e.target.value } }))}
                                            placeholder={t('affiliateDashboard.supplierReturns.receiveNotePlaceholder')}
                                            maxLength={1000}
                                            className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                          />
                                          <div className="flex gap-3">
                                            <button onClick={() => receiveSupplierReturn(selectedProgram.id, supplierReturnDetail.return.id)} disabled={receivingReturn} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.56">
                                              {t('affiliateDashboard.supplierReturns.receive')}
                                            </button>
                                          </div>
                                        </div>
                                      )}
                                      {/* ── Replacement (Slice 6h, D-868) ── */}
                                      {supplierReturnDetail.replacement ? (
                                        <div className="space-y-2">
                                          <p className="text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.replacement.title')}</p>
                                          <div className="text-xs text-fg-gray space-y-1">
                                            <p>
                                              <span className="font-semibold text-fg-white">{supplierReturnDetail.replacement.product_name || supplierReturnDetail.replacement.kit_name || t('affiliateDashboard.supplierReturns.replacement.unknown')}</span>
                                              {` × ${supplierReturnDetail.replacement.quantity}`}
                                            </p>
                                            <p>{t('affiliateDashboard.supplierReturns.replacement.status')}: {t(`affiliateDashboard.supplierReturns.replacement.statusLabels.${supplierReturnDetail.replacement.status}`)}</p>
                                            {supplierReturnDetail.replacement.tracking_number && (
                                              <p>{t('affiliateDashboard.supplierReturns.replacement.trackingNumber')}: {supplierReturnDetail.replacement.tracking_number}</p>
                                            )}
                                          </div>
                                          {replacementShipError && (
                                            <p className="text-xs text-fg-red-muted">{replacementShipError}</p>
                                          )}
                                          {supplierReturnDetail.replacement.status === 'pending' && (
                                            <div className="flex flex-col sm:flex-row gap-2">
                                              <input
                                                value={(replacementShipDraft[supplierReturnDetail.return.id] || {}).trackingNumber || ''}
                                                onChange={(e) => setReplacementShipDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { trackingNumber: e.target.value } }))}
                                                placeholder={t('affiliateDashboard.supplierReturns.replacement.trackingPlaceholder')}
                                                className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              />
                                              <button onClick={() => shipSupplierReturnReplacement(selectedProgram.id, supplierReturnDetail.return.id, supplierReturnDetail.replacement.id)} disabled={shippingReplacement} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.54">
                                                {t('affiliateDashboard.supplierReturns.replacement.ship')}
                                              </button>
                                            </div>
                                          )}
                                          {supplierReturnDetail.replacement.status === 'shipped' && (
                                            <button onClick={() => deliverSupplierReturnReplacement(selectedProgram.id, supplierReturnDetail.return.id, supplierReturnDetail.replacement.id)} disabled={deliveringReplacement} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.55">
                                              {t('affiliateDashboard.supplierReturns.replacement.deliver')}
                                            </button>
                                          )}
                                        </div>
                                      ) : supplierReturnDetail.return.status === 'received' ? (
                                        <div className="space-y-2">
                                          <p className="text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.replacement.title')}</p>
                                          {replacementError && (
                                            <p className="text-xs text-fg-red-muted">{replacementError}</p>
                                          )}
                                          <div className="flex flex-col sm:flex-row gap-2">
                                            <select
                                              value={(replacementDraft[supplierReturnDetail.return.id] || {}).type || 'product'}
                                              onChange={(e) => setReplacementDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { ...(d[supplierReturnDetail.return.id] || {}), type: e.target.value } }))}
                                              className="bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                              aria-label={t('affiliateDashboard.supplierReturns.replacement.typeLabel')}
                                            >
                                              <option value="product">{t('affiliateDashboard.supplierReturns.replacement.typeProduct')}</option>
                                              <option value="kit">{t('affiliateDashboard.supplierReturns.replacement.typeKit')}</option>
                                            </select>
                                            <input
                                              type="number"
                                              min={1}
                                              max={(supplierReturnDetail.lines || []).reduce((s, l) => s + Number(l.quantity || 0), 0) || 999}
                                              value={(replacementDraft[supplierReturnDetail.return.id] || {}).quantity ?? ''}
                                              onChange={(e) => setReplacementDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { ...(d[supplierReturnDetail.return.id] || {}), quantity: e.target.value } }))}
                                              placeholder={t('affiliateDashboard.supplierReturns.replacement.quantityPlaceholder')}
                                              className="w-24 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                            />
                                            <button onClick={() => recordSupplierReturnReplacement(selectedProgram.id, supplierReturnDetail.return.id)} disabled={recordingReplacement} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.53">
                                              {t('affiliateDashboard.supplierReturns.replacement.record')}
                                            </button>
                                          </div>
                                          {((replacementDraft[supplierReturnDetail.return.id] || {}).type || 'product') === 'product' ? (
                                            <>
                                              <input
                                                value={(replacementDraft[supplierReturnDetail.return.id] || {}).search || ''}
                                                onChange={(e) => { setReplacementDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { ...(d[supplierReturnDetail.return.id] || {}), search: e.target.value } })); setReplacementPicked(p=>({...p,[supplierReturnDetail.return.id]:null})); searchReplacementProducts(supplierReturnDetail.return.id, e.target.value); }}
                                                placeholder={t('affiliateDashboard.supplierReturns.replacement.searchProductsPlaceholder')}
                                                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              />
                                              {(replacementResults[supplierReturnDetail.return.id] || []).length > 0 && (
                                                <div className="space-y-1">
                                                  {(replacementResults[supplierReturnDetail.return.id] || []).map((p) => (
                                                    <button key={p.id} onClick={() => { setReplacementPicked((prev) => ({ ...prev, [supplierReturnDetail.return.id]: p })); setReplacementDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { ...(d[supplierReturnDetail.return.id] || {}), search: p.name } })); setReplacementResults((r) => ({ ...r, [supplierReturnDetail.return.id]: [] })); }} className={`block w-full text-start text-xs px-3 py-2 rounded-lg ${replacementPicked[supplierReturnDetail.return.id]?.id === p.id ? 'bg-orange-500/20 text-fg-white' : 'bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700'}`} data-track="ui.911eb77e84.52">
                                                      {p.name}{p.price_cents != null ? ` — ${fmtProduct(p.price_cents,p.currency)}` : ''}
                                                    </button>
                                                  ))}
                                                </div>
                                              )}
                                            </>
                                          ) : (
                                            <select
                                              value={(replacementDraft[supplierReturnDetail.return.id] || {}).kitId || ''}
                                              onChange={(e) => setReplacementDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { ...(d[supplierReturnDetail.return.id] || {}), kitId: e.target.value } }))}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                              aria-label={t('affiliateDashboard.supplierReturns.replacement.pickKit')}
                                            >
                                              <option value="">{t('affiliateDashboard.supplierReturns.replacement.pickKit')}</option>
                                              {supplierKits.filter((k) => k.status === 'active').map((k) => (
                                                <option key={k.id} value={k.id}>{k.name}</option>
                                              ))}
                                            </select>
                                          )}
                                        </div>
                                      ) : null}
                                      {supplierReturnDetail.return.status === 'requested' && (
                                        <div className="space-y-2">
                                          {returnDecideError && (
                                            <p className="text-xs text-fg-red-muted">{returnDecideError}</p>
                                          )}
                                          {returnDeclineOpenId === String(supplierReturnDetail.return.id) ? (
                                            <div className="space-y-2">
                                              <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted">{t('affiliateDashboard.supplierReturns.declineNoteLabel')}</label>
                                              <input
                                                value={(returnDeclineDraft[supplierReturnDetail.return.id] || {}).note || ''}
                                                onChange={(e) => setReturnDeclineDraft((d) => ({ ...d, [supplierReturnDetail.return.id]: { note: e.target.value } }))}
                                                placeholder={t('affiliateDashboard.supplierReturns.declineNotePlaceholder')}
                                                maxLength={1000}
                                                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                              />
                                              <div className="flex gap-3">
                                                <button onClick={() => decideSupplierReturn(selectedProgram.id, supplierReturnDetail.return.id, 'decline', (returnDeclineDraft[supplierReturnDetail.return.id] || {}).note)} disabled={decidingReturn || !((returnDeclineDraft[supplierReturnDetail.return.id] || {}).note || '').trim()} className="text-xs font-semibold text-fg-red-muted hover:text-fg-red disabled:text-fg-gray" data-track="ui.911eb77e84.50">
                                                  {t('affiliateDashboard.supplierReturns.decline')}
                                                </button>
                                                <button onClick={() => { setReturnDeclineOpenId(null); setReturnDecideError(''); }} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.51">
                                                  {t('common.cancel')}
                                                </button>
                                              </div>
                                            </div>
                                          ) : (
                                            <div className="flex gap-3">
                                              <button onClick={() => decideSupplierReturn(selectedProgram.id, supplierReturnDetail.return.id, 'approve')} disabled={decidingReturn} className="text-xs font-semibold text-fg-green-muted hover:text-fg-green disabled:text-fg-gray" data-track="ui.911eb77e84.48">
                                                {t('affiliateDashboard.supplierReturns.approve')}
                                              </button>
                                              <button onClick={() => { setReturnDecideError(''); setReturnDeclineOpenId(String(supplierReturnDetail.return.id)); }} disabled={decidingReturn} className="text-xs font-semibold text-fg-red-muted hover:text-fg-red disabled:text-fg-gray" data-track="ui.911eb77e84.49">
                                                {t('affiliateDashboard.supplierReturns.decline')}
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              </section>
              <section className="affiliate-section" hidden={view !== 'catalog'} aria-label={t('affiliateDashboard.workspace.catalog')}>
              {/* ── Supplier kits (Slice 6g, D-860) ─────────────────────── */}
              <Card>
                <CardHeader icon={IcoPackage} title={t('affiliateDashboard.kits.title')}
                  right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.kits.helper')}</span>}
                />
                {kitError && (
                  <p className="text-xs text-fg-red-muted mb-3">{kitError}</p>
                )}
                <div className="flex flex-col sm:flex-row gap-2 mb-3">
                  <input
                    value={newKitName}
                    onChange={(e) => setNewKitName(e.target.value)}
                    placeholder={t('affiliateDashboard.kits.namePlaceholder')}
                    maxLength={120}
                    className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                  />
                  <input
                    value={newKitDescription}
                    onChange={(e) => setNewKitDescription(e.target.value)}
                    placeholder={t('affiliateDashboard.kits.descriptionPlaceholder')}
                    maxLength={2000}
                    className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                  />
                  <button onClick={() => createSupplierKit(selectedProgram.id)} disabled={creatingKit || !newKitName.trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.38">
                    {t('affiliateDashboard.kits.create')}
                  </button>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 mb-3">
                  <input
                    value={newKitFallbackLabel}
                    onChange={(e) => setNewKitFallbackLabel(e.target.value)}
                    placeholder={t('affiliateDashboard.kits.fallback.labelPlaceholder')}
                    maxLength={80}
                    className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                  />
                  <select
                    value={newKitFallbackProgramId}
                    onChange={(e) => setNewKitFallbackProgramId(e.target.value)}
                    className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                  >
                    <option value="">{t('affiliateDashboard.kits.fallback.programNone')}</option>
                    {programs.filter((p) => String(p.id) !== String(selectedProgram.id)).map((p) => (
                      <option key={p.id} value={String(p.id)}>{p.program_type}</option>
                    ))}
                  </select>
                </div>
                {/* G15-781 (D-1931): the skill picker. Typing clears a
                stale pick, so a typed query never posts the wrong skill. */}
                <div className="flex flex-col gap-2 mb-3">
                  <input
                    value={newKitSkillPicked ? newKitSkillPicked.name : newKitSkillSearch}
                    onChange={(e) => { setNewKitSkillPicked(null); setNewKitSkillSearch(e.target.value); searchKitSkills(e.target.value); }}
                    placeholder={t('affiliateDashboard.kits.skill.searchPlaceholder')}
                    className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                  />
                  {newKitSkillSearching && !newKitSkillPicked && (
                    <p className="text-xs text-fg-gray-muted" role="status">{t('affiliateDashboard.kits.skill.searching')}</p>
                  )}
                  {newKitSkillSearchFailed && !newKitSkillPicked && (
                    <p className="text-xs text-fg-red-muted" role="alert">{t('affiliateDashboard.kits.skill.searchFailed')}</p>
                  )}
                  {newKitSkillResults.length > 0 && !newKitSkillPicked && (
                    <div className="space-y-1">
                      {newKitSkillResults.map((s) => (
                        <button key={s.id} onClick={() => { newKitSkillSeqRef.current += 1; if (newKitSkillTimerRef.current) clearTimeout(newKitSkillTimerRef.current); setNewKitSkillSearching(false); setNewKitSkillSearchFailed(false); setNewKitSkillPicked(s); setNewKitSkillSearch(s.name); setNewKitSkillResults([]); }} className="block w-full text-start text-xs px-3 py-2 rounded-lg bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700" data-track="ui.911eb77e84.75">
                          {s.name}{s.category ? ` (${s.category})` : ''}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {supplierKitsLoading ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.supplierKits ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadSupplierKits(selectedProgram.id)} />) : supplierKits.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.kits.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.kit')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.items')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.availability')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.estimatedTotal')}</th>
                          <th className="text-start py-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {supplierKits.map((k) => (
                          <Fragment key={k.id}>
                            <tr>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">
                                {k.name}
                                {k.paused && (<> <Badge text={t('affiliateDashboard.catalog.paused')} color="yellow" /></>)}
                                {k.skillName && (
                                  <span className="block text-[11px] font-normal text-fg-gray-muted mt-0.5">{k.skillName}</span>
                                )}
                              </td>
                              <td className="py-2.5 pe-4 text-fg-gray">{k.availability.totalCount}</td>
                              <td className="py-2.5 pe-4 text-fg-gray">
                                {k.availability.status === 'full'
                                  ? t('affiliateDashboard.kits.availabilityFull')
                                  : k.availability.status === 'partial'
                                    ? t('affiliateDashboard.kits.availabilityPartial', { available: k.availability.availableCount, total: k.availability.totalCount })
                                    : t('affiliateDashboard.kits.availabilityNone')}
                              </td>
                              <td className="py-2.5 pe-4 font-semibold text-fg-white">{kitEstimate(k.items,k.availability.estimatedTotalCents)}</td>
                              <td className="py-2.5 text-end">
                                <button onClick={() => toggleSupplierKitDetail(selectedProgram.id, k.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.39">
                                  {expandedKitId === String(k.id) ? t('affiliateDashboard.kits.hideDetail') : t('affiliateDashboard.kits.showDetail')}
                                </button>
                              </td>
                            </tr>
                            {expandedKitId === String(k.id) && (
                              <tr>
                                <td colSpan={5} className="py-3">
                                  {kitDetailLoading ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                                  ) : loadErrors.kitDetail ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadSupplierKitDetail(selectedProgram.id,expandedKitId)} />) : !kitDetail ? (
                                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.errors.loadAffiliateData')}</p>
                                  ) : (
                                    <div className="bg-surf-gray-800/60 rounded-xl p-4 space-y-3">
                                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.kits.detailTitle')}</p>
                                      {kitDetail.description && (
                                        <p className="text-xs text-fg-gray">{kitDetail.description}</p>
                                      )}
                                      {/* ── Skill (G15-781, D-1931) ── */}
                                      <div className="space-y-2">
                                        <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.kits.skill.title')}</p>
                                        {kitSkillError && (
                                          <p className="text-xs text-fg-red-muted">{kitSkillError}</p>
                                        )}
                                        <p className="text-xs text-fg-gray">
                                          {kitDetail.skillName || t('affiliateDashboard.kits.skill.none')}
                                        </p>
                                        <div className="flex flex-col sm:flex-row gap-2">
                                          <input
                                            value={kitSkillPicked[kitDetail.id]?.name || kitSkillSearch[kitDetail.id] || ''}
                                            onChange={(e) => { setKitSkillPicked((p) => ({ ...p, [kitDetail.id]: null })); setKitSkillSearch((s) => ({ ...s, [kitDetail.id]: e.target.value })); searchKitSkillsForKit(kitDetail.id, e.target.value); }}
                                            placeholder={t('affiliateDashboard.kits.skill.searchPlaceholder')}
                                            className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                          />
                                          <button onClick={() => saveKitSkill(selectedProgram.id, kitDetail.id)} disabled={savingKitSkill || !kitSkillPicked[kitDetail.id]} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.77">
                                            {t('affiliateDashboard.kits.skill.save')}
                                          </button>
                                          {kitDetail.skillId != null && (
                                            <button onClick={() => clearKitSkill(selectedProgram.id, kitDetail.id)} disabled={savingKitSkill} className="text-xs text-fg-gray-muted hover:text-fg-gray disabled:text-fg-gray" data-track="ui.911eb77e84.78">
                                              {t('affiliateDashboard.kits.skill.clear')}
                                            </button>
                                          )}
                                        </div>
                                        {kitSkillSearching[kitDetail.id] && !kitSkillPicked[kitDetail.id] && (
                                          <p className="text-xs text-fg-gray-muted" role="status">{t('affiliateDashboard.kits.skill.searching')}</p>
                                        )}
                                        {kitSkillSearchFailed[kitDetail.id] && !kitSkillPicked[kitDetail.id] && (
                                          <p className="text-xs text-fg-red-muted" role="alert">{t('affiliateDashboard.kits.skill.searchFailed')}</p>
                                        )}
                                        {(kitSkillResults[kitDetail.id] || []).length > 0 && !kitSkillPicked[kitDetail.id] && (
                                          <div className="space-y-1">
                                            {(kitSkillResults[kitDetail.id] || []).map((s) => (
                                              <button key={s.id} onClick={() => { kitSkillSeqRef.current[kitDetail.id] = (kitSkillSeqRef.current[kitDetail.id] || 0) + 1; if (kitSkillTimerRef.current[kitDetail.id]) clearTimeout(kitSkillTimerRef.current[kitDetail.id]); setKitSkillSearching((prev) => ({ ...prev, [kitDetail.id]: false })); setKitSkillSearchFailed((prev) => ({ ...prev, [kitDetail.id]: false })); setKitSkillPicked((prev) => ({ ...prev, [kitDetail.id]: s })); setKitSkillSearch((s2) => ({ ...s2, [kitDetail.id]: s.name })); setKitSkillResults((r) => ({ ...r, [kitDetail.id]: [] })); }} className="block w-full text-start text-xs px-3 py-2 rounded-lg bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700" data-track="ui.911eb77e84.76">
                                                {s.name}{s.category ? ` (${s.category})` : ''}
                                              </button>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                      {/* ── Fallback label + program (Slice 6g, D-862) ── */}
                                      <div className="space-y-2">
                                        <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.kits.fallback.title')}</p>
                                        {kitFallbackError && (
                                          <p className="text-xs text-fg-red-muted">{kitFallbackError}</p>
                                        )}
                                        <p className="text-xs text-fg-gray">
                                          {kitDetail.fallbackLabel
                                            ? kitDetail.fallbackProgram
                                              ? t('affiliateDashboard.kits.fallback.fallsBackTo', { label: kitDetail.fallbackLabel, programType: kitDetail.fallbackProgram.program_type })
                                              : t('affiliateDashboard.kits.fallback.labelOnly', { label: kitDetail.fallbackLabel })
                                            : t('affiliateDashboard.kits.fallback.noFallback')}
                                        </p>
                                        <div className="flex flex-col sm:flex-row gap-2">
                                          <input
                                            value={(kitFallbackDraft[kitDetail.id]?.label ?? kitDetail.fallbackLabel ?? '')}
                                            onChange={(e) => setKitFallbackDraft((d) => ({ ...d, [kitDetail.id]: { ...(d[kitDetail.id] || {}), label: e.target.value } }))}
                                            placeholder={t('affiliateDashboard.kits.fallback.labelPlaceholder')}
                                            maxLength={80}
                                            className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                          />
                                          <select
                                            value={(kitFallbackDraft[kitDetail.id]?.programId ?? (kitDetail.fallbackProgram ? String(kitDetail.fallbackProgram.id) : ''))}
                                            onChange={(e) => setKitFallbackDraft((d) => ({ ...d, [kitDetail.id]: { ...(d[kitDetail.id] || {}), programId: e.target.value } }))}
                                            className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white focus:border-line-orange-500 focus:outline-none"
                                          >
                                            <option value="">{t('affiliateDashboard.kits.fallback.programNone')}</option>
                                            {programs.filter((p) => String(p.id) !== String(selectedProgram.id)).map((p) => (
                                              <option key={p.id} value={String(p.id)}>{p.program_type}</option>
                                            ))}
                                          </select>
                                          <button onClick={() => saveKitFallback(selectedProgram.id, kitDetail.id)} disabled={savingKitFallback} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.45">
                                            {t('affiliateDashboard.kits.fallback.save')}
                                          </button>
                                          {kitDetail.fallbackLabel && (
                                            <button onClick={() => clearKitFallback(selectedProgram.id, kitDetail.id)} disabled={savingKitFallback} className="text-xs text-fg-gray-muted hover:text-fg-gray disabled:text-fg-gray" data-track="ui.911eb77e84.46">
                                              {t('affiliateDashboard.kits.fallback.clear')}
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                      {kitDetail.items.length === 0 ? (
                                        <p className="text-xs text-fg-gray-muted">{t('affiliateDashboard.kits.noItems')}</p>
                                      ) : (
                                        <div className="overflow-x-auto">
                                          <AffiliateTable className="w-full text-xs">
                                            <thead>
                                              <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.product')}</th>
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.quantity')}</th>
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.unitPrice')}</th>
                                                <th className="text-start py-2 pe-4">{t('affiliateDashboard.kits.table.lineTotal')}</th>
                                                <th className="text-start py-2">{t('affiliateDashboard.kits.table.status')}</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-line-gray-800">
                                              {kitDetail.items.map((line) => (
                                                <tr key={line.id}>
                                                  <td className="py-2 pe-4 text-fg-gray">
                                                    {line.name || t('affiliateDashboard.kits.unknownProduct')}
                                                    {/* Slice 7a (D-875): the lead time rides the line; an unset lead time shows nothing. */}
                                                    {line.leadTimeDays != null && (
                                                      <span className="block text-[11px] text-fg-gray-muted mt-0.5">
                                                        {t('affiliateDashboard.catalog.leadTimeDays', { count: line.leadTimeDays })}
                                                      </span>
                                                    )}
                                                  </td>
                                                  <td className="py-2 pe-4 text-fg-gray">{line.quantity}</td>
                                                  {/* G15-B15: the unit price is the effective price the line total is derived from (substitute only when it effectively stands in, pause and stock included), never the substitute's live flag alone. */}
                                                  <td className="py-2 pe-4 text-fg-gray">{line.effectiveUnitPriceCents == null ? '—' : fmtProduct(line.effectiveUnitPriceCents,line.effectiveCurrency)}</td>
                                                  <td className="py-2 pe-4 font-semibold text-fg-white">{line.effectiveLineTotalCents == null ? '—' : fmtProduct(line.effectiveLineTotalCents,line.effectiveCurrency)}</td>
                                                  <td className="py-2 text-fg-gray">
                                                    {/* Slice 7a (D-876): a paused line reads as paused, never silently unavailable. */}
                                                    {line.paused
                                                      ? <Badge text={t('affiliateDashboard.catalog.paused')} color="yellow" />
                                                      : line.effectiveAvailable
                                                        ? <Badge text={t('affiliateDashboard.kits.available')} color="green" />
                                                        : <Badge text={t('affiliateDashboard.kits.unavailable')} color="red" />}
                                                  </td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </AffiliateTable>
                                        </div>
                                      )}
                                      {/* ── Inventory (Slice 6g, D-863) ── */}
                                      {kitInventoryLoading ? (
                                        <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                                      ) : loadErrors.kitInventory ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadSupplierKitInventory(selectedProgram.id,expandedKitId)} />) : kitInventory ? (
                                        <div className="space-y-2">
                                          <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.kits.inventory.title')}</p>
                                          <p className="text-xs text-fg-gray">
                                            {t('affiliateDashboard.kits.inventory.summary', {
                                              available: kitInventory.summary.availableLines,
                                              substituted: kitInventory.summary.substitutedLines,
                                              unavailable: kitInventory.summary.unavailableLines,
                                              total: kitInventory.summary.totalLines,
                                            })}
                                            {' — '}
                                            {kitEstimate(kitDetail?.items,kitInventory.summary.estimatedTotalCents)}
                                          </p>
                                          {kitInventory.lines.length === 0 ? (
                                            <p className="text-xs text-fg-gray-muted">{t('affiliateDashboard.kits.noItems')}</p>
                                          ) : (
                                            <div className="space-y-1">
                                              {kitInventory.lines.map((invLine) => (
                                                <div key={invLine.itemId} className="flex items-center justify-between gap-2 text-xs">
                                                  <span className="text-fg-gray">
                                                    {invLine.name || t('affiliateDashboard.kits.unknownProduct')} × {invLine.quantity}
                                                    {invLine.stockState === 'substituted' && invLine.substitution ? ` → ${invLine.substitution.name || t('affiliateDashboard.kits.unknownProduct')}` : ''}
                                                  </span>
                                                  <span className="flex items-center gap-2 shrink-0">
                                                    <span className="font-semibold text-fg-white">{invLine.effectiveLineTotalCents == null ? '—' : fmtProduct(invLine.effectiveLineTotalCents,kitDetail?.items?.find(item=>String(item.id)===String(invLine.itemId))?.effectiveCurrency)}</span>
                                                    <Badge text={t(`affiliateDashboard.kits.inventory.stockStates.${invLine.stockState}`)} color={{ available: 'green', substituted: 'blue', unavailable: 'red', missing: 'gray', paused: 'yellow', out_of_stock: 'red' }[invLine.stockState] || 'gray'} />
                                                  </span>
                                                </div>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      ) : null}
                                      {kitDetail.status === 'active' && (
                                        <div className="space-y-2">
                                          {kitItemError && (
                                            <p className="text-xs text-fg-red-muted">{kitItemError}</p>
                                          )}
                                          <div className="flex flex-col sm:flex-row gap-2">
                                            <input
                                              value={kitItemSearch[kitDetail.id] || ''}
                                              onChange={(e) => { setKitItemSearch((s) => ({ ...s, [kitDetail.id]: e.target.value })); setKitItemPicked(p=>({...p,[kitDetail.id]:null})); searchKitProducts(kitDetail.id, e.target.value); }}
                                              placeholder={t('affiliateDashboard.kits.searchProductsPlaceholder')}
                                              className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                            />
                                            <input
                                              type="number"
                                              min={1}
                                              max={999}
                                              value={kitItemQuantity[kitDetail.id] ?? ''}
                                              onChange={(e) => setKitItemQuantity((q) => ({ ...q, [kitDetail.id]: e.target.value }))}
                                              placeholder={t('affiliateDashboard.kits.quantityPlaceholder')}
                                              className="w-24 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                            />
                                            <button onClick={() => addSupplierKitItem(selectedProgram.id, kitDetail.id)} disabled={addingKitItem || !kitItemPicked[kitDetail.id]} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.40">
                                              {t('affiliateDashboard.kits.addItem')}
                                            </button>
                                          </div>
                                          {(kitItemResults[kitDetail.id] || []).length > 0 && (
                                            <div className="space-y-1">
                                              {(kitItemResults[kitDetail.id] || []).map((p) => (
                                                <button key={p.id} onClick={() => { setKitItemPicked((prev) => ({ ...prev, [kitDetail.id]: p })); setKitItemSearch((s) => ({ ...s, [kitDetail.id]: p.name })); setKitItemResults((r) => ({ ...r, [kitDetail.id]: [] })); }} className={`block w-full text-start text-xs px-3 py-2 rounded-lg ${kitItemPicked[kitDetail.id]?.id === p.id ? 'bg-orange-500/20 text-fg-white' : 'bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700'}`} data-track="ui.911eb77e84.43">
                                                  {p.name}{p.price_cents != null ? ` — ${fmtProduct(p.price_cents,p.currency)}` : ''}
                                                </button>
                                              ))}
                                            </div>
                                          )}
                                        </div>
                                      )}
                                      {/* ── Substitutions (Slice 6g, D-861) ── */}
                                      {kitDetail.items.some((line) => !line.available || line.substitution) && (
                                        <div className="space-y-3">
                                          <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.kits.substitution.title')}</p>
                                          {kitSubError && (
                                            <p className="text-xs text-fg-red-muted">{kitSubError}</p>
                                          )}
                                          {kitDetail.items.filter((line) => !line.available || line.substitution).map((line) => (
                                            <div key={line.id} className="space-y-2">
                                              {line.substitution ? (
                                                <div className="text-xs text-fg-gray space-y-1">
                                                  <p>
                                                    <span className="font-semibold text-fg-white">{line.name || t('affiliateDashboard.kits.unknownProduct')}</span>
                                                    {' → '}
                                                    <span className="font-semibold text-fg-white">{line.substitution.name || t('affiliateDashboard.kits.unknownProduct')}</span>
                                                    {line.substitution.unitPriceCents != null ? ` — ${fmtProduct(line.substitution.unitPriceCents,line.substitution.currency)} × ${line.substitution.quantity}` : ''}
                                                  </p>
                                                  <p className="text-fg-gray-muted">{line.substitution.reason}</p>
                                                  {kitDetail.status === 'active' && (
                                                    <button onClick={() => supersedeKitSubstitution(selectedProgram.id, kitDetail.id, line.id, line.substitution.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.44">
                                                      {t('affiliateDashboard.kits.substitution.supersede')}
                                                    </button>
                                                  )}
                                                </div>
                                              ) : kitDetail.status === 'active' ? (
                                                <div className="space-y-2">
                                                  <p className="text-xs text-fg-gray">
                                                    {t('affiliateDashboard.kits.substitution.unavailableLine', { name: line.name || t('affiliateDashboard.kits.unknownProduct') })}
                                                  </p>
                                                  <div className="flex flex-col sm:flex-row gap-2">
                                                    <input
                                                      value={kitSubSearch[line.id] || ''}
                                                      onChange={(e) => { setKitSubSearch((s) => ({ ...s, [line.id]: e.target.value })); setKitSubPicked(p=>({...p,[line.id]:null})); searchKitSubProducts(line.id, e.target.value); }}
                                                      placeholder={t('affiliateDashboard.kits.searchProductsPlaceholder')}
                                                      className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                                    />
                                                    <input
                                                      value={kitSubReason[line.id] || ''}
                                                      onChange={(e) => setKitSubReason((r) => ({ ...r, [line.id]: e.target.value }))}
                                                      placeholder={t('affiliateDashboard.kits.substitution.reasonPlaceholder')}
                                                      maxLength={500}
                                                      className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                                    />
                                                    <button onClick={() => recordKitSubstitution(selectedProgram.id, kitDetail.id, line.id)} disabled={recordingSub || !kitSubPicked[line.id] || !(kitSubReason[line.id] || '').trim()} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.43">
                                                      {t('affiliateDashboard.kits.substitution.record')}
                                                    </button>
                                                  </div>
                                                  {(kitSubResults[line.id] || []).length > 0 && (
                                                    <div className="space-y-1">
                                                      {(kitSubResults[line.id] || []).map((p) => (
                                                        <button key={p.id} onClick={() => { setKitSubPicked((prev) => ({ ...prev, [line.id]: p })); setKitSubSearch((s) => ({ ...s, [line.id]: p.name })); setKitSubResults((r) => ({ ...r, [line.id]: [] })); }} className={`block w-full text-start text-xs px-3 py-2 rounded-lg ${kitSubPicked[line.id]?.id === p.id ? 'bg-orange-500/20 text-fg-white' : 'bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700'}`} data-track="ui.911eb77e84.45">
                                                          {p.name}{p.price_cents != null ? ` — ${fmtProduct(p.price_cents,p.currency)}` : ''}
                                                        </button>
                                                      ))}
                                                    </div>
                                                  )}
                                                </div>
                                              ) : null}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                      {/* ── Kit pause (Slice 7a, D-876) ── */}
                                      {kitDetail.status === 'active' && (
                                        <div className="space-y-2">
                                          <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.kitPause.title')}</p>
                                          {kitDetail.paused ? (
                                            <p className="text-xs text-fg-gray">
                                              {kitDetail.pauseReason
                                                ? t('affiliateDashboard.catalog.kitPause.pausedWithReason', { reason: kitDetail.pauseReason })
                                                : t('affiliateDashboard.catalog.kitPause.paused')}
                                            </p>
                                          ) : (
                                            <input
                                              value={kitPauseReasonDraft}
                                              onChange={(e) => setKitPauseReasonDraft(e.target.value)}
                                              placeholder={t('affiliateDashboard.catalog.pauseReasonPlaceholder')}
                                              maxLength={500}
                                              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                            />
                                          )}
                                          <button onClick={() => setKitPaused(selectedProgram.id, kitDetail.id, !kitDetail.paused)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.57">
                                            {kitDetail.paused ? t('affiliateDashboard.catalog.kitPause.resume') : t('affiliateDashboard.catalog.kitPause.pause')}
                                          </button>
                                        </div>
                                      )}
                                      <div className="flex gap-3">
                                        {kitDetail.status === 'active' ? (
                                          <button onClick={() => setSupplierKitArchived(selectedProgram.id, kitDetail.id, true)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.41">
                                            {t('affiliateDashboard.kits.archive')}
                                          </button>
                                        ) : (
                                          <button onClick={() => setSupplierKitArchived(selectedProgram.id, kitDetail.id, false)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.42">
                                            {t('affiliateDashboard.kits.restore')}
                                          </button>
                                        )}
                                      </div>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        ))}
                      </tbody>
                    </AffiliateTable>
                  </div>
                )}
              </Card>

              {/* ── Catalog (Slice 7a, D-872..D-877) ─────────────────────── */}
              <Card>
                <CardHeader icon={IcoPackage} title={t('affiliateDashboard.catalog.title')}
                  right={<span className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.catalog.helper')}</span>}
                />
                {catalogQualityLoading ? (
                  <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.catalogQuality ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadCatalogQuality(selectedProgram.id)} />) : catalogQuality ? (
                  <div className="space-y-2 mb-4">
                    <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.quality.title')}</p>
                    <p className="text-xs text-fg-gray">
                      {catalogQuality.summary.total === 0
                        ? t('affiliateDashboard.catalog.quality.clean')
                        : t('affiliateDashboard.catalog.quality.summary', { attention: catalogQuality.summary.attention, info: catalogQuality.summary.info, total: catalogQuality.summary.total })}
                    </p>
                    {catalogQuality.checks.length > 0 && (
                      <div className="space-y-1">
                        {catalogQuality.checks.map((check, idx) => (
                          <div key={`${check.type}-${check.productId || check.kitId || idx}`} className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-fg-gray">
                              {t(`affiliateDashboard.catalog.quality.types.${check.type}`, {
                                product: check.productName || t('affiliateDashboard.kits.unknownProduct'),
                                kit: check.kitName || '',
                              })}
                            </span>
                            <span className="flex items-center gap-2 shrink-0">
                              <Badge text={t(`affiliateDashboard.catalog.quality.severities.${check.severity}`)} color={check.severity === 'attention' ? 'red' : 'blue'} />
                              {check.productId && (
                                <button onClick={() => loadCatalogProfile(selectedProgram.id, check.productId)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.58">
                                  {t('affiliateDashboard.catalog.quality.viewItem')}
                                </button>
                              )}
                              {!check.productId && check.kitId && (
                                <button onClick={() => toggleSupplierKitDetail(selectedProgram.id, check.kitId)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.59">
                                  {t('affiliateDashboard.catalog.quality.viewKit')}
                                </button>
                              )}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
                {catalogLoading ? (
                  <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.catalog ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadCatalogItems(selectedProgram.id)} />) : catalogItems.length === 0 ? (
                  <p className="text-fg-gray text-xs py-4">{t('affiliateDashboard.catalog.empty')}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <AffiliateTable className="w-full text-xs">
                      <thead>
                        <tr className="text-fg-gray uppercase tracking-wide text-[10px]">
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.catalog.table.item')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.catalog.table.price')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.catalog.table.stock')}</th>
                          <th className="text-start py-2 pe-4">{t('affiliateDashboard.catalog.table.leadTime')}</th>
                          <th className="text-start py-2">{t('affiliateDashboard.catalog.table.status')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-gray-800">
                        {catalogItems.map((item) => (
                          <tr key={item.productId}>
                            <td className="py-2.5 pe-4 text-fg-gray">
                              <button onClick={() => loadCatalogProfile(selectedProgram.id, item.productId)} className="font-semibold text-fg-white hover:text-fg-orange text-start" data-track="ui.911eb77e84.60">
                                {item.name}
                              </button>
                            </td>
                            <td className="py-2.5 pe-4 text-fg-gray">{item.unitPriceCents == null ? '—' : fmtProduct(item.unitPriceCents,item.currency)}</td>
                            <td className="py-2.5 pe-4 text-fg-gray">{item.program.stockQuantity == null ? '—' : item.program.stockQuantity}</td>
                            <td className="py-2.5 pe-4 text-fg-gray">{item.program.leadTimeDays == null ? '—' : t('affiliateDashboard.catalog.leadTimeDays', { count: item.program.leadTimeDays })}</td>
                            <td className="py-2.5 text-fg-gray">
                              {item.program.paused
                                ? <Badge text={t('affiliateDashboard.catalog.paused')} color="yellow" />
                                : item.effectiveAvailable
                                  ? <Badge text={t('affiliateDashboard.kits.available')} color="green" />
                                  : <Badge text={t('affiliateDashboard.kits.unavailable')} color="red" />}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </AffiliateTable>
                    <p className="text-[11px] text-fg-gray-muted mt-2">{t('affiliateDashboard.catalog.total', { total: catalogTotal })}</p>
                  </div>
                )}
                {catalogProfileLoading ? (
                  <p className="text-fg-gray text-xs mt-3">{t('affiliateDashboard.loading')}</p>
                ) : loadErrors.catalogProfile ? (<LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>loadCatalogProfile(selectedProgram.id,catalogProfileId)} />) : selectedCatalogItem ? (
                  <div className="bg-surf-gray-800/60 rounded-xl p-4 space-y-3 mt-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-fg-white">{selectedCatalogItem.name}</p>
                      <button onClick={() => { reads.current.invalidate('catalogProfile');setCatalogProfileId(null);setSelectedCatalogItem(null); }} className="text-xs text-fg-gray-muted hover:text-fg-gray" data-track="ui.911eb77e84.61">
                        {t('affiliateDashboard.catalog.close')}
                      </button>
                    </div>
                    <p className="text-xs text-fg-gray">
                      {selectedCatalogItem.unitPriceCents == null ? '—' : fmtProduct(selectedCatalogItem.unitPriceCents,selectedCatalogItem.currency)}
                      {' — '}
                      {selectedCatalogItem.effectiveAvailable ? t('affiliateDashboard.kits.available') : t('affiliateDashboard.kits.unavailable')}
                      {selectedCatalogItem.marketplaceQuantityAvailable != null ? ` — ${t('affiliateDashboard.catalog.marketplaceStock', { count: selectedCatalogItem.marketplaceQuantityAvailable })}` : ''}
                    </p>
                    {selectedCatalogItem.description && (
                      <p className="text-xs text-fg-gray-muted">{selectedCatalogItem.description}</p>
                    )}
                    {catalogError && (
                      <p className="text-xs text-fg-red-muted">{catalogError}</p>
                    )}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.stock.title')}</p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="number" min="0" max="999999"
                          value={stockDraft}
                          onChange={(e) => setStockDraft(e.target.value)}
                          placeholder={t('affiliateDashboard.catalog.stock.placeholder')}
                          className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                        />
                        <button onClick={() => saveCatalogStock(selectedProgram.id, selectedCatalogItem.productId)} disabled={savingCatalogItem} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.62">
                          {t('affiliateDashboard.catalog.stock.save')}
                        </button>
                        {selectedCatalogItem.program.stockQuantity != null && (
                          <button onClick={() => clearCatalogStock(selectedProgram.id, selectedCatalogItem.productId)} disabled={savingCatalogItem} className="text-xs text-fg-gray-muted hover:text-fg-gray disabled:text-fg-gray" data-track="ui.911eb77e84.63">
                            {t('affiliateDashboard.catalog.stock.clear')}
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.catalog.stock.helper')}</p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.leadTime.title')}</p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="number" min="0" max="90"
                          value={leadTimeDraft}
                          onChange={(e) => setLeadTimeDraft(e.target.value)}
                          placeholder={t('affiliateDashboard.catalog.leadTime.placeholder')}
                          className="flex-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                        />
                        <button onClick={() => saveCatalogLeadTime(selectedProgram.id, selectedCatalogItem.productId)} disabled={savingCatalogItem} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.64">
                          {t('affiliateDashboard.catalog.leadTime.save')}
                        </button>
                        {selectedCatalogItem.program.leadTimeDays != null && (
                          <button onClick={() => clearCatalogLeadTime(selectedProgram.id, selectedCatalogItem.productId)} disabled={savingCatalogItem} className="text-xs text-fg-gray-muted hover:text-fg-gray disabled:text-fg-gray" data-track="ui.911eb77e84.65">
                            {t('affiliateDashboard.catalog.leadTime.clear')}
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.catalog.leadTime.helper')}</p>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.pause.title')}</p>
                      {selectedCatalogItem.program.paused ? (
                        <p className="text-xs text-fg-gray">
                          {selectedCatalogItem.program.pauseReason
                            ? t('affiliateDashboard.catalog.pause.pausedWithReason', { reason: selectedCatalogItem.program.pauseReason })
                            : t('affiliateDashboard.catalog.pause.paused')}
                        </p>
                      ) : (
                        <input
                          value={pauseReasonDraft}
                          onChange={(e) => setPauseReasonDraft(e.target.value)}
                          placeholder={t('affiliateDashboard.catalog.pauseReasonPlaceholder')}
                          maxLength={500}
                          className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                        />
                      )}
                      <button onClick={() => setCatalogItemPaused(selectedProgram.id, selectedCatalogItem.productId, !selectedCatalogItem.program.paused)} disabled={savingCatalogItem} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange disabled:text-fg-gray" data-track="ui.911eb77e84.66">
                        {selectedCatalogItem.program.paused ? t('affiliateDashboard.catalog.pause.resume') : t('affiliateDashboard.catalog.pause.pause')}
                      </button>
                    </div>
                    {selectedCatalogItem.kitsUsing.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.kitsUsing.title')}</p>
                        {selectedCatalogItem.kitsUsing.map((k) => (
                          <p key={k.kitId} className="text-xs text-fg-gray">
                            {k.kitName} × {k.quantity}
                            {k.substitution ? ` → ${k.substitution.name || t('affiliateDashboard.kits.unknownProduct')}` : ''}
                          </p>
                        ))}
                      </div>
                    )}
                    {selectedCatalogItem.events.length > 0 && (
                      <div className="space-y-1">
                        <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.catalog.history.title')}</p>
                        {selectedCatalogItem.events.map((e) => (
                          <p key={e.id} className="text-xs text-fg-gray-muted">
                            {t(`affiliateDashboard.catalog.history.eventTypes.${e.eventType}`)}
                            {e.createdByName ? ` — ${e.createdByName}` : ''}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null}
              </Card>

              </section>
              <section className="affiliate-section" hidden={view !== 'settings'} aria-label={t('affiliateDashboard.workspace.settings')}>
              {/* ── Partner offboarding (Slice 7b, 796-800, D-878..D-882) ──── */}
              {selectedProgram && (
                <Card className="mb-4">
                  <CardHeader icon={IcoX} title={t('affiliateDashboard.offboarding.title')}
                    right={offboarding?.status === 'closed' ? <Badge text={t('affiliateDashboard.offboarding.closed')} color="gray" /> : null}
                  />
                  {offboardingLoading ? (
                    <p className="text-fg-gray text-xs">{t('affiliateDashboard.loading')}</p>
                  ) : offboardingError ? (
                    <div className="space-y-2">
                      <p className="text-xs text-fg-red-muted">{t('affiliateDashboard.offboarding.loadFailed')}</p>
                      <button onClick={() => loadOffboarding(selectedProgram.id)} className="text-xs font-semibold text-fg-orange-muted hover:text-fg-orange" data-track="ui.911eb77e84.67">
                        {t('affiliateDashboard.offboarding.retry')}
                      </button>
                    </div>
                  ) : offboarding ? (
                    <>
                      <p className="text-xs text-fg-gray-muted mb-3">{t('affiliateDashboard.offboarding.description')}</p>
                      {offboarding.status === 'closed' && offboarding.closure ? (
                        <div className="space-y-2">
                          <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.offboarding.receiptTitle')}</p>
                          <p className="text-xs text-fg-gray">{t('affiliateDashboard.offboarding.closedOn', { date: new Date(offboarding.closure.closedAt).toLocaleDateString(i18n.language === 'ht' ? 'fr-HT' : i18n.language) })}</p>
                          <p className="text-xs text-fg-gray">{t('affiliateDashboard.offboarding.receiptReason', { reason: offboarding.closure.reason })}</p>
                          <p className="text-xs text-fg-gray">{t('affiliateDashboard.offboarding.handoffs', { count: offboarding.closure.handoffCount })}</p>
                          <p className="text-xs text-fg-gray">{t('affiliateDashboard.offboarding.retiredLinks', { count: offboarding.closure.retiredLinkCount })}</p>
                          {offboarding.closure.openItems?.length > 0 ? (
                            <div className="space-y-1 pt-1">
                              <p className="text-xs font-semibold text-fg-white">{t('affiliateDashboard.offboarding.openItemsAcknowledged')}</p>
                              {offboarding.closure.openItems.map((item) => (
                                <p key={item.type} className="text-xs text-fg-gray-muted">
                                  {t(`affiliateDashboard.offboarding.checks.${item.type}`)} — {item.count}
                                </p>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-fg-gray-muted">{t('affiliateDashboard.offboarding.noOpenItems')}</p>
                          )}
                          <p className="text-[11px] text-fg-gray-muted pt-1">{t('affiliateDashboard.offboarding.statementsNote')}</p>
                        </div>
                      ) : (
                        <>
                          <div className="space-y-2.5">
                            {offboarding.checks.map((check) => (
                              <div key={check.type} className="flex items-start gap-3 py-1.5 border-b border-line-gray-800 last:border-0">
                                <span className={`shrink-0 mt-0.5 ${check.count === 0 ? 'text-fg-emerald-muted' : 'text-fg-gray-muted'}`}>
                                  {check.count === 0 ? <IcoCheck size={16} /> : <span className="inline-block w-4 h-4 rounded-full border-2 border-current" aria-hidden="true" />}
                                </span>
                                <span className="flex-1 min-w-0">
                                  <span className="block text-xs text-fg-white font-medium">{t(`affiliateDashboard.offboarding.checks.${check.type}`)}</span>
                                  <span className="block text-[11px] text-fg-gray-muted mt-0.5">{t(`affiliateDashboard.offboarding.dispositions.${check.disposition}`)}</span>
                                  {check.type === 'open_orders' && check.count > 0 && check.breakdown && (
                                    <span className="block text-[11px] text-fg-gray-muted mt-0.5">
                                      {t('affiliateDashboard.offboarding.openOrdersBreakdown', {
                                        unaccepted: check.breakdown.unaccepted,
                                        acceptedUnshipped: check.breakdown.acceptedUnshipped,
                                        shippedUndelivered: check.breakdown.shippedUndelivered,
                                      })}
                                    </span>
                                  )}
                                  {check.type === 'unpaid_commissions' && check.count > 0 && (
                                    <span className="block text-[11px] text-fg-gray-muted mt-0.5">
                                      {t('affiliateDashboard.offboarding.unpaidAmount', { amount: fmt$(check.cents) })}
                                    </span>
                                  )}
                                </span>
                                <span className="text-xs text-fg-gray-muted shrink-0">
                                  {check.count === 0 ? t('affiliateDashboard.readiness.stepDone') : check.count}
                                </span>
                              </div>
                            ))}
                          </div>
                          {offboarding.summary.open === 0 && (
                            <p className="text-xs text-fg-emerald-muted mt-3">{t('affiliateDashboard.offboarding.clear')}</p>
                          )}
                          {offboarding.canClose && (
                            <div className="space-y-3 mt-4">
                              <p className="text-[11px] text-fg-gray-muted">{t('affiliateDashboard.offboarding.irreversible')}</p>
                              {offboarding.acknowledgementRequired && (
                                <label className="flex items-start gap-2 text-xs text-fg-gray cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={closeAck}
                                    onChange={(e) => setCloseAck(e.target.checked)}
                                    className="mt-0.5 accent-orange-500" data-track="ui.911eb77e84.68"
                                  />
                                  {t('affiliateDashboard.offboarding.acknowledgement')}
                                </label>
                              )}
                              <div>
                                <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{t('affiliateDashboard.offboarding.reasonLabel')}</label>
                                <textarea
                                  value={closeReason}
                                  onChange={(e) => setCloseReason(e.target.value)}
                                  placeholder={t('affiliateDashboard.offboarding.reasonPlaceholder')}
                                  maxLength={500}
                                  rows={2}
                                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-xs text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
                                />
                              </div>
                              {closeError && (
                                <p className="text-xs text-fg-red-muted">{closeError}</p>
                              )}
                              {closeConfirmOpen ? (
                                <div className="flex gap-3 pt-1">
                                  <Btn variant="secondary" onClick={() => setCloseConfirmOpen(false)} disabled={closingProgram} className="flex-1" data-track="ui.911eb77e84.69">
                                    {t('affiliateDashboard.offboarding.cancelClose')}
                                  </Btn>
                                  <Btn onClick={() => handleCloseProgram(selectedProgram.id)} disabled={closingProgram} className="flex-1" data-track="ui.911eb77e84.70">
                                    {closingProgram ? t('affiliateDashboard.offboarding.closing') : t('affiliateDashboard.offboarding.confirmClose')}
                                  </Btn>
                                </div>
                              ) : (
                                <Btn onClick={() => setCloseConfirmOpen(true)} data-track="ui.911eb77e84.71">
                                  {t('affiliateDashboard.offboarding.reviewClose')}
                                </Btn>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </>
                  ) : null}
                </Card>
              )}
              </section>
            </>
          )}
          </fieldset>
        </main>
      </div>

      {/* ── Create program modal ──────────────────────────────────────── */}
      <Modal open={showCreateModal} busy={mutationBusy} onClose={() => setCreate(false)} title={t('affiliateDashboard.create.title')}>
        <div className="space-y-4">
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{t('affiliateDashboard.create.programTypeLabel')}</label>
            <select
              value={createForm.program_type}
              onChange={(e) => { reads.current.invalidate('eligibility');setEligibility(null);setEligibilityLoading(true);setTermsAccepted(false);setCreateForm(f=>({...f,program_type:e.target.value})); }} disabled={mutationBusy}
              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white focus:border-line-orange-500 focus:outline-none"
            >
              <option value="custom">{t('affiliateDashboard.create.programTypes.custom')}</option>
              <option value="home_depot">{t('affiliateDashboard.create.programTypes.homeDepot')}</option>
            </select>
          </div>
          {/* G15-A1 (D-898): the rate is set by OxSteed, never by the
              enrollee. The eligibility read carries the configured rate
              for the chosen type; nothing here takes a rate input. */}
          <div className="bg-surf-gray-800/60 rounded-xl px-4 py-3">
            <p className="text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1">{t('affiliateDashboard.create.commissionRateLabel')}</p>
            {eligibilityLoading ? (
              <p className="text-xs text-fg-gray">{t('affiliateDashboard.loading')}</p>
            ) : loadErrors.eligibility ? <LoadErrorState message={t('affiliateDashboard.errors.loadAffiliateData')} retryLabel={t('common.retry')} onRetry={()=>setEligibilityRetry(n=>n+1)} /> : eligibility?.rateConfigured ? (
              <p className="text-xs text-fg-gray">{t('affiliateDashboard.create.configuredRate', { rate: eligibility.commissionRate })}</p>
            ) : (
              <p className="text-xs text-fg-yellow-muted">{t('affiliateDashboard.create.rateNotConfigured')}</p>
            )}
          </div>
          <div>
            <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{t('affiliateDashboard.create.affiliateIdLabel')}</label>
            <input
              disabled={mutationBusy} value={createForm.affiliate_id || ''}
              onChange={(e) => setCreateForm((f) => ({ ...f, affiliate_id: e.target.value }))}
              placeholder={t('affiliateDashboard.create.affiliateIdPlaceholder')}
              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none"
            />
          </div>
          {/* ── Program terms + eligibility (Slice 6a, D-812/D-813/D-815) ── */}
          <div>
            <p className="text-xs font-semibold text-fg-white mb-1">{t('affiliateDashboard.enrollment.termsTitle')}</p>
            <p className="text-xs text-fg-gray-muted mb-1.5">{t('affiliateDashboard.enrollment.termsSummary')}</p>
            <p className="text-[11px] text-fg-gray-muted mb-2">{t('affiliateDashboard.enrollment.termsVersion', { version: PARTNER_PROGRAM_TERMS_VERSION })}</p>
            <label className="flex items-start gap-2 text-xs text-fg-gray cursor-pointer">
              <input
                type="checkbox"
                checked={termsAccepted} disabled={mutationBusy}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 accent-orange-500" data-track="ui.911eb77e84.7"
              />
              {t('affiliateDashboard.enrollment.termsAccept')}
            </label>
          </div>
          {eligibilityLoading ? (
            <p className="text-xs text-fg-gray">{t('affiliateDashboard.loading')}</p>
          ) : eligibility && (
            <div className="bg-surf-gray-800/60 rounded-xl p-4">
              <p className="text-[10px] text-fg-gray-muted uppercase tracking-wide mb-2">{t('affiliateDashboard.enrollment.eligibilityTitle')}</p>
              <p className="text-xs text-fg-gray mb-2">
                {eligibility.eligible ? t('affiliateDashboard.enrollment.eligible') : t('affiliateDashboard.enrollment.notEligible')}
              </p>
              <div className="space-y-1.5">
                {eligibility.steps.map((s) => (
                  <div key={s.key} className="flex items-center gap-2 text-xs">
                    <span className={s.state === 'done' ? 'text-fg-emerald-muted' : 'text-fg-gray-muted'}>
                      {s.state === 'done' ? <IcoCheck size={14} /> : <span className="inline-block w-3.5 h-3.5 rounded-full border-2 border-current" aria-hidden="true" />}
                    </span>
                    <span className="text-fg-gray">{readinessStepLabels[s.key] || s.key}</span>
                    <span className="text-fg-gray-muted ml-auto">
                      {s.state === 'done' ? t('affiliateDashboard.readiness.stepDone') : t('affiliateDashboard.readiness.stepPending')}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-fg-gray-muted mt-2">{t('affiliateDashboard.enrollment.eligibilityNote')}</p>
            </div>
          )}
          <div className="flex gap-3 pt-2">
            <Btn variant="secondary" onClick={() => setCreate(false)} disabled={mutationBusy} className="flex-1">{t('affiliateDashboard.actions.cancel')}</Btn>
            <Btn onClick={handleCreate} disabled={creating || !termsAccepted || eligibilityLoading || eligibility?.program_type !== createForm.program_type || !eligibility?.rateConfigured || (projectionReady && !canCreateProgram)} className="flex-1">{creating ? t('affiliateDashboard.create.creating') : t('affiliateDashboard.create.submit')}</Btn>
          </div>
        </div>
      </Modal>

      <Modal open={showTermsModal && !!selectedProgram} onClose={()=>setShowTerms(false)} busy={mutationBusy} title={t('affiliateDashboard.enrollment.termsTitle')}>
        <p className="affiliate-muted">{t('affiliateDashboard.enrollment.termsSummary')}</p>
        <p className="affiliate-muted">{t('affiliateDashboard.enrollment.termsVersion',{version:PARTNER_PROGRAM_TERMS_VERSION})}</p>
        <div className="affiliate-actions"><Btn variant="secondary" disabled={mutationBusy} onClick={()=>setShowTerms(false)}>{t('affiliateDashboard.actions.cancel')}</Btn><Btn disabled={mutationBusy} onClick={()=>handleAcceptTerms(selectedProgram.id)}>{t('affiliateDashboard.readiness.acceptTerms')}</Btn></div>
      </Modal>

      {/* ── Request payout modal ──────────────────────────────────────── */}
      <Modal open={showPayoutModal && !!selectedProgram} busy={mutationBusy} onClose={() => setPayout(false)} title={t('affiliateDashboard.payout.requestTitle')}>
        <div className="space-y-4">
          <p className="text-sm text-fg-gray-muted">
            {t('affiliateDashboard.payout.description')}
          </p>
          {selectedProgram && (
            <div className="bg-surf-gray-800/60 rounded-xl p-4">
              <p className="text-[10px] text-fg-gray-muted uppercase tracking-wide mb-1">{t('affiliateDashboard.payout.selectedProgram')}</p>
              <p className="text-sm text-fg-white font-semibold">{selectedProgram.program_type}</p>
              <p className="text-xs text-fg-yellow-muted mt-1">{`${t('affiliateDashboard.payout.pendingLabel')}: ${fmt$(selectedProgram.pending_cents)}`}</p>
            </div>
          )}
          <div>
            <label htmlFor="payout-month" className="block text-xs text-fg-gray-muted mb-1">{t('affiliateDashboard.payout.periodMonth')}</label>
            <input
              id="payout-month"
              type="month"
              value={payoutMonth}
              disabled={payoutClaimAll || mutationBusy}
              onChange={(e) => setPayoutMonth(e.target.value)}
              className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white disabled:opacity-85"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-fg-gray cursor-pointer">
            <input
              type="checkbox"
              checked={payoutClaimAll} disabled={mutationBusy}
              onChange={(e) => setPayoutClaimAll(e.target.checked)}
              className="accent-yellow-400" data-track="ui.911eb77e84.72"
            />
            {t('affiliateDashboard.payout.claimAll')}
          </label>
          {claimPeriodPreview && <p className="affiliate-muted">{t('affiliateDashboard.workspace.periodPreview',{from:claimPeriodPreview.periodStart.slice(0,10),to:claimPeriodPreview.periodEnd.slice(0,10)})}</p>}
          {/* G15-B13 (D-1930): claiming now forfeits the share of any
          fulfillment recorded after the claim, so the modal says so
          before the owner claims instead of after. */}
          <p className="text-xs text-fg-amber-muted bg-amber-500/10 border border-line-amber-500/65 rounded-lg px-3 py-2">{t('affiliateDashboard.payout.partialFulfillmentWarning')}</p>
          <p className="text-xs text-fg-gray">{t('affiliateDashboard.payout.note')}</p>
          <div className="flex gap-3 pt-2">
            <Btn variant="secondary" onClick={() => setPayout(false)} disabled={mutationBusy} className="flex-1">{t('affiliateDashboard.actions.cancel')}</Btn>
            <Btn onClick={handleRequestPayout} disabled={requestingPayout || selectedProgram?.earningsUnavailable || !claimPeriodPreview} className="flex-1">{requestingPayout ? t('affiliateDashboard.payout.calculating') : t('affiliateDashboard.actions.requestPayout')}</Btn>
          </div>
        </div>
      </Modal>

    </PageShell>
  );
}
