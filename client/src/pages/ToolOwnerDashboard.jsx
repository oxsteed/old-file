// client/src/pages/ToolOwnerDashboard.jsx
//
// First-screen experience for users in the `tool_owner` mode. Operator view
// over the tool-rental listings you own and the bookings they generate.
//
// Backend endpoints used (all already in /api/tool-rentals):
//   GET  /tool-rentals/me                    listings I own
//   GET  /tool-rentals/bookings/owner        bookings on listings I own
//   GET  /tool-rentals/:id/analytics         per-tool views/conversions
//
// Pending booking requests, upcoming pickups/returns this week, last-30-day
// gross earnings, and average rating are all derived client-side from the
// bookings list to avoid needing new server endpoints.

import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { currencyCode, formatMajorExact, formatDateExact, majorHundredths, hundredthsToMajor } from '../lib/creditCustomerRead';
import { appLocale } from '../lib/lifeMoney';
import { EquipmentOwnerWorkspace } from '../components/EquipmentOperations';
import ToolOwnerMaintainPanel from '../components/ToolOwnerMaintainPanel';
import Navbar from '../components/Navbar';
import SectionLoadError from '../components/SectionLoadError';
import Footer from '../components/Footer';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import { deriveToolOwnerStats, upcomingToolOwnerHandoffs } from '../utils/toolOwnerDashboard';
import { activationStatus, activationStatusLabelKey, activationStatusTone, activationReasonLabelKey } from '../utils/toolListingStatus';
import {
  Wrench, Package, Clock, DollarSign, Star, TrendingUp,
  CheckCircle2, AlertCircle, Plus, ArrowRight,
} from 'lucide-react';

// Keep the legacy booking eligibility rules; present each stamped
// currency on its own, never a raw sum of unlike currencies. Decimal
// total_price is major units (the reservation schema stores hundredths).
function bookingAmountGroups(rows, locale) {
  if(!rows.length)return [];
  const groups = new Map();
  for(const row of rows){
    const code=currencyCode(row.currency),amount=majorHundredths(row.total_price);
    if(!code || amount===null)return null;
    groups.set(code,(groups.get(code)||0n)+amount);
  }
  return [...groups].map(([code,total])=>formatMajorExact(hundredthsToMajor(total),code,locale));
}
// Group 11 item 574: pickup appointment time (TIME "HH:MM:SS" from the
// booking row) rendered in the owner's locale.
function fmtPickupTime(value, locale) {
  if (!value) return '';
  const [h, m] = String(value).split(':').map(Number);
  if (!Number.isFinite(h)) return String(value);
  return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

// 552: readiness checklist labels, in display order. Kept distinct from
// the activation status above (D-262): readiness is completeness.
const READINESS_CHECK_LABELS = Object.freeze({
  photos: 'toolRentals.readinessPhotos',
  specs: 'toolRentals.readinessSpecs',
  pricing: 'toolRentals.readinessPricing',
  fulfillment: 'toolRentals.readinessFulfillment',
  paymentMethod: 'toolRentals.readinessPaymentMethod',
});

function StatTile({ icon, label, value, hint, accent = false }) {
  return (
    <div
      className="ox-account-panel ox-dashboard-stat"
      style={{
        borderColor: accent ? 'rgba(249,115,22,0.4)' : 'var(--color-border, #1f2937)',
        background: accent ? 'rgba(249,115,22,0.08)' : 'var(--color-surface, rgba(17,24,39,0.6))',
      }}
    >
      <div className="ox-dashboard-meta flex items-center gap-2" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
        {icon}
        {label}
      </div>
      <div className="ox-dashboard-stat-value mt-2" style={{ color: 'var(--color-text, #f3f4f6)' }}>{value}</div>
      {hint && <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{hint}</div>}
    </div>
  );
}

export default function ToolOwnerDashboard() {
  const {user}=useAuth();
  return user?.id ? <ToolOwnerDashboardContent key={`${user.id}:${currentAuthEpoch()}`}/> : null;
}
function ToolOwnerDashboardContent() {
  const { t,i18n } = useTranslation();
  const epoch=currentAuthEpoch(),mounted=useRef(false),listingRead=useRef(0),bookingRead=useRef(0),moreLock=useRef(false);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;listingRead.current++;bookingRead.current++;};},[]);
  const current=()=>mounted.current&&isCurrentAuthEpoch(epoch);
  const locale=appLocale(i18n.language);
  const editorAvailable=LAUNCH_VISIBILITY.personalLifeDashboard===true;
  const editHref=editorAvailable?'/dashboard?tab=skills':'/tool-rentals/analytics';
  const editLabel=editorAvailable?t('dashboards.toolOwner.listTool'):t('toolRentals.analytics');

  const [listings, setListings] = useState([]);
  const [listingsHasMore, setListingsHasMore] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [listingsState,setListingsState]=useState('loading'),[bookingsState,setBookingsState]=useState('loading');
  const [visibleListings,setVisibleListings]=useState(6),[loadingMore,setLoadingMore]=useState(false);
  // D-3080: listings and bookings settle independently. A failed read
  // is named with retry and keeps stale rows; it never renders as no
  // listings, no pending requests, or zero earnings.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));

  const loadListings = useCallback(async () => {
    if(!current())return;
    const token=++listingRead.current;setListingsState('loading');setVisibleListings(6);clearSectionError('listings');
    try {
      const {data:l}=await api.get('/tool-rentals/me?limit=30');
      if(!current()||token!==listingRead.current)return;
      const rows=Array.isArray(l?.tools)?l.tools:Array.isArray(l)?l:null;
      if(!rows)throw new Error('Invalid listing response');
      setListings(rows);
      setListingsHasMore(l?.hasMore===true || (l?.hasMore==null&&rows.length>=30));
      setListingsState('ready');
    }catch{if(current()&&token===listingRead.current){markSectionError('listings');setListingsState('error');}}
  },[epoch]);
  const loadBookings = useCallback(async () => {
    if(!current())return;
    const token=++bookingRead.current;setBookingsState('loading');clearSectionError('bookings');
    try {
      const {data:b}=await api.get('/tool-rentals/bookings/owner?limit=100');
      if(!current()||token!==bookingRead.current)return;
      const rows=Array.isArray(b?.bookings)?b.bookings:Array.isArray(b)?b:null;
      if(!rows)throw new Error('Invalid bookings response');
      setBookings(rows);setBookingsState('ready');
    }catch{if(current()&&token===bookingRead.current){markSectionError('bookings');setBookingsState('error');}}
  },[epoch]);
  useEffect(()=>{loadListings();loadBookings();},[loadListings,loadBookings]);

  // Reveal every fetched listing before advancing the API offset. The
  // former fixed slice(0,6) never revealed the additional fetched pages.
  const loadMoreListings = async () => {
    if(!current()||listingsState!=='ready'||moreLock.current)return;
    if(visibleListings<listings.length){setVisibleListings(n=>n+6);return;}
    if(!listingsHasMore)return;
    moreLock.current=true;setLoadingMore(true);const token=listingRead.current;
    try{
      const {data:page}=await api.get(`/tool-rentals/me?limit=30&offset=${listings.length}`);
      if(!current()||token!==listingRead.current)return;
      if(!Array.isArray(page?.tools))throw new Error('Invalid listings page');
      setListings(prev=>[...prev,...page.tools]);setListingsHasMore(page.hasMore===true);
      setVisibleListings(n=>n+6);clearSectionError('loadMore');
    }catch{if(current()&&token===listingRead.current)markSectionError('loadMore');}
    finally{moreLock.current=false;if(current())setLoadingMore(false);}
  };

  const stats = useMemo(() => deriveToolOwnerStats(listings, bookings), [listings, bookings]);
  const listingsReady=listingsState==='ready', bookingsReady=bookingsState==='ready', bookingsPartial=bookings.length>=100;
  const thirtyDaysAgo=Date.now()-30*86400000;
  const earnings=bookingsReady&&!bookingsPartial?bookingAmountGroups(bookings.filter(b=>['completed','paid'].includes(b.status)&&new Date(b.completed_at||b.end_date||b.created_at).getTime()>=thirtyDaysAgo),locale):null;
  const invoiced=bookingsReady&&!bookingsPartial?bookingAmountGroups(bookings.filter(b=>b.status==='invoice_sent'),locale):null;
  const count=(value,ready,partial)=>ready?(partial?(value>0?`≥${value}`:'—'):value):'—';
  const bookingLink='/my-bookings?tab=my-tools';

  const pendingRequests = useMemo(
    () => bookings.filter(b => b.status === 'pending' || b.status === 'requested').slice(0, 5),
    [bookings],
  );
  const upcomingHandoffs = useMemo(() => upcomingToolOwnerHandoffs(bookings), [bookings]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <Navbar />
      <main className="ox-account-container ox-dashboard-body ox-tool-dashboard flex-1 flex flex-col gap-5 py-6">
        <section className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="ox-account-heading">
              {t('dashboards.toolOwner.title')}
            </h1>
            <p className="ox-account-lead" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
              {t('dashboards.toolOwner.subtitle')}
            </p>
          </div>
          <Link
            to={editHref}
            className="ox-account-action ox-account-action--primary"
          >
            <Plus size={16} /> {editLabel}
          </Link>
        </section>
        <AccountDashboardIntro />
        {(listingsState==='loading'||bookingsState==='loading')&&<p role="status" className="ox-account-state">{t('common.loading')}</p>}
        {(listingsReady&&listingsHasMore||bookingsReady&&bookingsPartial)&&<p role="status" className="ox-account-state">{t('dashboards.toolOwner.partialHistory')}</p>}
        {sectionErrors.bookings && <SectionLoadError compact onRetry={loadBookings} />}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatTile icon={<Package size={14} />} label={t('dashboards.toolOwner.activeListings')} value={count(stats.activeListings,listingsReady,listingsHasMore)} />
          <StatTile
            icon={<AlertCircle size={14} />}
            label={t('dashboards.toolOwner.pending')}
            value={count(stats.pending,bookingsReady,bookingsPartial)}
            accent={bookingsReady&&stats.pending > 0}
            hint={bookingsReady&&stats.pending > 0 ? t('dashboards.toolOwner.pendingHint') : null}
          />
          <StatTile
            icon={<Clock size={14} />}
            label={t('dashboards.toolOwner.thisWeek')}
            value={count(stats.upcomingPickups+stats.upcomingReturns,bookingsReady,bookingsPartial)}
            hint={bookingsReady&&!bookingsPartial ? `${t('dashboards.toolOwner.pickup')}: ${stats.upcomingPickups} · ${t('dashboards.toolOwner.return')}: ${stats.upcomingReturns}`:null}
          />
          <StatTile
            icon={<DollarSign size={14} />}
            label={t('dashboards.toolOwner.earnings30')}
            value={earnings==null?'—':earnings.length?<span className="ox-dashboard-money-lines">{earnings.map(line=><span key={line}>{line}</span>)}</span>:0}
            // G11-B14 (D-633): invoices sent but not paid are invoiced,
            // not earnings. The hint names the invoiced total so the
            // owner never mistakes it for money in hand.
            hint={!bookingsReady||bookingsPartial?null:earnings==null||invoiced==null?t('dashboards.toolOwner.currencyUnavailable')
              :invoiced.length?t('dashboards.toolOwner.invoicedHint',{amount:invoiced.join(' · ')}):t('dashboards.toolOwner.earningsHint')}
          />
        </div>

        {listingsReady && !listingsHasMore && stats.avgRating != null && (
          <div className="rounded-xl border p-4 flex items-center gap-3" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <Star size={20} className="text-fg-orange-muted" />
            <div className="flex-1">
              <div className="text-sm font-semibold">{stats.avgRating.toFixed(1)} / 5</div>
              <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                {t('dashboards.toolOwner.avgRating')}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-xl border" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <header className="px-5 pt-4 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="text-fg-orange-muted" />
                <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.pendingRequests')}</h3>
              </div>
              {bookingsReady && bookings.filter(b => b.status === 'pending').length > 0 && (
                <Link to={bookingLink} className="ox-account-action ox-account-action--tertiary">
                  {t('common.viewAll')}
                </Link>
              )}
            </header>
            <div className="px-5 pb-5">
              {!bookingsReady ? <p className="ox-dashboard-meta">{t(bookingsState==='loading'?'common.loading':'common.sectionLoadFailed')}</p> : pendingRequests.length === 0 ? (
                <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {bookingsPartial?t('dashboards.toolOwner.partialHistory'):t('dashboards.toolOwner.noPending')}
                </div>
              ) : (
                <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                  {pendingRequests.map((b) => (
                    <li key={b.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{b.name || b.tool_name || b.tool_title || String(b.id)}</div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                          {b.start_date ? formatDateExact(b.start_date,locale) : ''}
                          {b.end_date ? ` → ${formatDateExact(b.end_date,locale)}` : ''}
                          {(b.renter_name || [b.first_name,b.last_name].filter(Boolean).join(' ')) ? ` · ${b.renter_name || [b.first_name,b.last_name].filter(Boolean).join(' ')}` : ''}
                        </div>
                      </div>
                      <Link
                        to={bookingLink}
                        className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold flex-shrink-0"
                      >
                        {t('common.review')}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="rounded-xl border" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <header className="px-5 pt-4 pb-2 flex items-center gap-2">
              <Clock size={16} className="text-fg-orange-muted" />
              <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.upcomingHandoffs')}</h3>
            </header>
            <div className="px-5 pb-5">
              {!bookingsReady ? <p className="ox-dashboard-meta">{t(bookingsState==='loading'?'common.loading':'common.sectionLoadFailed')}</p> : upcomingHandoffs.length===0 ? (
                <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {bookingsPartial?t('dashboards.toolOwner.partialHistory'):t('dashboards.toolOwner.noHandoffs')}
                </div>
              ) : (
                <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                  {upcomingHandoffs.map((b) => {
                    // G11-A10/B1 (D-622): return-ness comes from the
                    // util's date derivation (_handoffKind), not from
                    // the status — the old status-based test was dead
                    // (no such status exists) and every handoff
                    // rendered as a pickup.
                    const isReturn = b._handoffKind === 'return';
                    const when = b._handoffWhen || (isReturn ? (b.end_date || b.end_at) : (b.start_date || b.start_at));
                    return (
                      <li key={b.id} className="py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium truncate">
                            <span className={`text-[10px] uppercase tracking-wider mr-2 ${isReturn ? 'text-fg-blue-muted' : 'text-fg-green-muted'}`}>
                              {isReturn ? t('dashboards.toolOwner.return') : t('dashboards.toolOwner.pickup')}
                            </span>
                            {b.tool_name || b.tool_title || `#${b.id}`}
                          </div>
                          <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                            {when ? (
                              // Group 11 item 574: a pickup with an
                              // appointment time shows the date + the real
                              // time, not the midnight the date-only
                              // start_date would otherwise render as.
                              // Group 11 item 576: same for a return with
                              // a return time.
                              (!isReturn && b.pickup_time) || (isReturn && b.return_time)
                                ? `${formatDateExact(when,locale)} · ${fmtPickupTime(isReturn ? b.return_time : b.pickup_time,locale)}`
                                : formatDateExact(when,locale)
                            ) : ''}
                            {isReturn && b.return_reschedule_status === 'proposed' ? ` · ${t('dashboards.toolOwner.returnRescheduleProposed')}` : ''}
                            {b.renter_name ? ` · ${b.renter_name}` : ''}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>

        <section className="rounded-xl border" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
          <header className="px-5 pt-4 pb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Wrench size={16} className="text-fg-orange-muted" />
              <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.yourListings')}</h3>
            </div>
            <Link to="/profile/tool-rentals" className="text-xs text-fg-orange-muted hover:text-fg-orange">
              {t('common.manage')}
            </Link>
          </header>
          <div className="px-5 pb-5">
            {sectionErrors.listings && <div className="mb-3"><SectionLoadError compact onRetry={loadListings} /></div>}
            {sectionErrors.loadMore && <div className="mb-3"><SectionLoadError compact onRetry={loadMoreListings} /></div>}
            {!listingsReady ? <p className="ox-dashboard-meta">{t(listingsState==='loading'?'common.loading':'common.sectionLoadFailed')}</p> : listings.length === 0 ? (
              <div className="text-xs flex items-center gap-3 py-4" style={{ color: 'var(--color-text-muted)' }}>
                <span>{t('dashboards.toolOwner.noListings')}</span>
                <Link to={editHref} className="ox-account-action ox-account-action--tertiary">
                  {editorAvailable?t('dashboards.toolOwner.listFirst'):t('toolRentals.analytics')} <ArrowRight size={12} />
                </Link>
              </div>
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {listings.slice(0, visibleListings).map((l) => (
                  <li key={l.id} className="rounded-lg border p-3 hover:bg-orange-500/5 transition" style={{ borderColor: 'var(--color-border)' }}>
                    <div className="text-sm font-semibold truncate">{l.title || l.name}</div>
                    {/* 555: activation status — published, or why unpublished. */}
                    <div className="mt-1 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 shrink-0 rounded-full"
                        style={{ background: activationStatusTone(activationStatus(l)) }}
                      />
                      <span>{t(activationStatusLabelKey(activationStatus(l)))}</span>
                    </div>
                    {/* G11R-A7: the exact reason browse hides it. */}
                    {activationReasonLabelKey(l.activation_reason) && (
                      <p className="mt-0.5 text-[11px] text-fg-gray-muted">
                        {t(activationReasonLabelKey(l.activation_reason))}
                      </p>
                    )}
                    {/* G11R-A4: no payment method means not bookable. */}
                    {l.owner_payment_configured === false && (
                      <p className="mt-1 text-[11px]">
                        {t('toolRentals.paymentMethodSetupPrompt')}{' '}
                        <Link to="/settings?tab=toolRentals" className="text-fg-orange-muted hover:text-fg-orange">
                          {t('toolRentals.paymentMethodSetupLink')}
                        </Link>
                      </p>
                    )}
                    {/* 552: readiness checklist — distinct from activation status. */}
                    {l.readiness && (
                      <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--color-border)' }}>
                        <p className="text-[11px] font-semibold">{t('toolRentals.readinessTitle')}</p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-[11px]">
                          {l.readiness.ready
                            ? <><CheckCircle2 size={12} className="text-fg-green-muted" aria-hidden="true" /> {t('toolRentals.readinessReady')}</>
                            : <><AlertCircle size={12} className="text-fg-amber-muted" aria-hidden="true" /> {t('toolRentals.readinessNotReady')}</>}
                        </p>
                        {!l.readiness.ready && (
                          <ul className="mt-1 space-y-0.5 text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                            {Object.keys(READINESS_CHECK_LABELS).map((key) => (
                              <li key={key} className="flex items-center gap-1.5">
                                {l.readiness.checks?.[key]
                                  ? <CheckCircle2 size={11} className="shrink-0 text-fg-green-muted" aria-hidden="true" />
                                  : <AlertCircle size={11} className="shrink-0 text-fg-amber-muted" aria-hidden="true" />}
                                <span>{t(READINESS_CHECK_LABELS[key])}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                    <div className="text-[11px] mt-1 flex items-center gap-2" style={{ color: 'var(--color-text-muted)' }}>
                      {/* The listing's persisted daily_rate is in major units. */}
                      {l.daily_rate != null && <span>{formatMajorExact(l.daily_rate,l.currency,locale)} {t('toolRentals.perDay')}</span>}
                      {l.avg_rating != null && l.review_count > 0 && (
                        <span className="flex items-center gap-0.5">
                          <Star size={11} className="text-fg-orange-muted" />
                          {Number(l.avg_rating).toFixed(1)}
                        </span>
                      )}
                    </div>
                    <Link to={editHref} className="ox-account-action ox-account-action--tertiary">
                      {editorAvailable?t('common.edit'):t('toolRentals.analytics')} <ArrowRight size={11} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {sectionErrors.loadMore && <SectionLoadError compact onRetry={loadMoreListings} />}
            {listingsReady&&(listingsHasMore||visibleListings<listings.length) && (
              <button
                type="button"
                onClick={loadMoreListings} disabled={loadingMore}
                className="mt-3 ox-account-action ox-account-action--secondary"
                style={{ borderColor: 'var(--color-border)', color: 'var(--color-text)' }} data-track="ui.a977a2bee6.1"
              >
                {t(loadingMore?'common.loading':'toolRentals.loadMore')}
              </button>
            )}
          </div>
        </section>
        {listingsReady && <><EquipmentOwnerWorkspace tools={listings}/><ToolOwnerMaintainPanel tools={listings}/></>}
      </main>

      <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6 lg:px-8">
        <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.toolOwner} />
      </div>
      <Footer />
    </div>
  );
}
