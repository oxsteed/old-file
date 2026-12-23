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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import api from '../api/axios';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import { EquipmentOwnerWorkspace } from '../components/EquipmentOperations';
import ToolOwnerMaintainPanel from '../components/ToolOwnerMaintainPanel';
import Navbar from '../components/Navbar';
import SectionLoadError from '../components/SectionLoadError';
import Footer from '../components/Footer';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import { deriveToolOwnerStats, upcomingToolOwnerHandoffs } from '../utils/toolOwnerDashboard';
import { formatRentalMoney } from '../utils/toolRentalMoney';
import { activationStatus, activationStatusLabelKey, activationStatusTone, activationReasonLabelKey } from '../utils/toolListingStatus';
import {
  Wrench, Package, Clock, DollarSign, Star, TrendingUp,
  CheckCircle2, AlertCircle, Plus, ArrowRight,
} from 'lucide-react';

// G11R-A2/B4: amounts wear their stamped currency, never the owner's
// preferred currency. No stamp (or a mixed aggregate) renders plain.
function fmtCurrency(cents, currency) {
  if (cents == null || isNaN(cents)) return '—';
  return formatRentalMoney(cents / 100, currency, { fractionDigits: 0 });
}

// Group 11 item 574: pickup appointment time (TIME "HH:MM:SS" from the
// booking row) rendered in the owner's locale.
function fmtPickupTime(value) {
  if (!value) return '';
  const [h, m] = String(value).split(':').map(Number);
  if (!Number.isFinite(h)) return String(value);
  return new Date(2000, 0, 1, h, m || 0).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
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
      className="rounded-xl border p-4"
      style={{
        borderColor: accent ? 'rgba(249,115,22,0.4)' : 'var(--color-border, #1f2937)',
        background: accent ? 'rgba(249,115,22,0.08)' : 'var(--color-surface, rgba(17,24,39,0.6))',
      }}
    >
      <div className="flex items-center gap-2 text-xs uppercase tracking-wide" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
        {icon}
        {label}
      </div>
      <div className="mt-2 text-2xl font-bold" style={{ color: 'var(--color-text, #f3f4f6)' }}>{value}</div>
      {hint && <div className="text-[11px] mt-0.5" style={{ color: 'var(--color-text-muted)' }}>{hint}</div>}
    </div>
  );
}

export default function ToolOwnerDashboard() {
  const {user}=useAuth();
  return user?.id ? <ToolOwnerDashboardContent key={`${user.id}:${currentAuthEpoch()}`}/> : null;
}
function ToolOwnerDashboardContent() {
  const { t } = useTranslation();
  const { user } = useAuth();

  const [listings, setListings] = useState([]);
  const [listingsHasMore, setListingsHasMore] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [loaded, setLoaded] = useState(false);
  // D-3080: listings and bookings settle independently. A failed read
  // is named with retry and keeps stale rows; it never renders as no
  // listings, no pending requests, or zero earnings.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: false }));

  const loadListings = useCallback(async () => {
    try {
      // G11-A12 (D-624): the owner list is paged (30/page).
      const { data: l } = await api.get('/tool-rentals/me?limit=30');
      setListings(Array.isArray(l?.tools) ? l.tools : (Array.isArray(l) ? l : []));
      setListingsHasMore(l?.hasMore === true);
      clearSectionError('listings');
    } catch { markSectionError('listings'); }
  }, []);
  const loadBookings = useCallback(async () => {
    try {
      // G11-A12 (D-624): bookings at the 100 cap because the stats
      // (pending, handoffs, 30-day earnings) are derived from it.
      const { data: b } = await api.get('/tool-rentals/bookings/owner?limit=100');
      setBookings(Array.isArray(b?.bookings) ? b.bookings : (Array.isArray(b) ? b : []));
      clearSectionError('bookings');
    } catch { markSectionError('bookings'); }
  }, []);
  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([loadListings(), loadBookings()]).then(() => { if (!cancelled) setLoaded(true); });
    return () => { cancelled = true; };
  }, [loadListings, loadBookings]);

  // G11-A12 (D-624): load the next page of listings (the maintain
  // panel and workspace selects see every loaded listing).
  const loadMoreListings = async () => {
    try {
      const { data: page } = await api.get(`/tool-rentals/me?limit=30&offset=${listings.length}`);
      setListings((prev) => [...prev, ...(Array.isArray(page.tools) ? page.tools : [])]);
      setListingsHasMore(page.hasMore === true);
      clearSectionError('loadMore');
    } catch { markSectionError('loadMore'); }
  };

  const stats = useMemo(() => deriveToolOwnerStats(listings, bookings), [listings, bookings]);

  const pendingRequests = useMemo(
    () => bookings.filter(b => b.status === 'pending' || b.status === 'requested').slice(0, 5),
    [bookings],
  );
  const upcomingHandoffs = useMemo(() => upcomingToolOwnerHandoffs(bookings), [bookings]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <Navbar />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
        <EquipmentOwnerWorkspace tools={listings}/>
        {/* Group 11 Slice 2e: maintenance calendar (591), safety docs
            (594), return-to-availability checklist (595), repeat renters
            (600). */}
        <ToolOwnerMaintainPanel tools={listings} />
        <section className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">
              {t('dashboards.toolOwner.title', { defaultValue: 'Tool rentals' })}
            </h1>
            <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
              {t('dashboards.toolOwner.subtitle', { defaultValue: 'Manage your listings, approve bookings, track pickups & returns.' })}
            </p>
          </div>
          <Link
            to="/dashboard?tab=skills"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold transition"
          >
            <Plus size={16} /> {t('dashboards.toolOwner.listTool', { defaultValue: 'List a new tool' })}
          </Link>
        </section>

        {sectionErrors.bookings && <SectionLoadError compact onRetry={loadBookings} />}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatTile icon={<Package size={14} />} label={t('dashboards.toolOwner.activeListings', { defaultValue: 'Active listings' })} value={sectionErrors.listings && listings.length === 0 ? '—' : stats.activeListings} />
          <StatTile
            icon={<AlertCircle size={14} />}
            label={t('dashboards.toolOwner.pending', { defaultValue: 'Pending requests' })}
            value={sectionErrors.bookings && bookings.length === 0 ? '—' : stats.pending}
            accent={stats.pending > 0}
            hint={stats.pending > 0 ? t('dashboards.toolOwner.pendingHint', { defaultValue: 'Approve or decline' }) : null}
          />
          <StatTile
            icon={<Clock size={14} />}
            label={t('dashboards.toolOwner.thisWeek', { defaultValue: 'This week' })}
            value={sectionErrors.bookings && bookings.length === 0 ? '—' : stats.upcomingPickups + stats.upcomingReturns}
            hint={sectionErrors.bookings && bookings.length === 0 ? null : `${stats.upcomingPickups} pickups · ${stats.upcomingReturns} returns`}
          />
          <StatTile
            icon={<DollarSign size={14} />}
            label={t('dashboards.toolOwner.earnings30')}
            value={sectionErrors.bookings && bookings.length === 0 ? '—' : fmtCurrency(stats.earnings30, stats.earningsCurrency)}
            // G11-B14 (D-633): invoices sent but not paid are invoiced,
            // not earnings. The hint names the invoiced total so the
            // owner never mistakes it for money in hand.
            hint={stats.invoiced > 0
              ? t('dashboards.toolOwner.invoicedHint', { amount: fmtCurrency(stats.invoiced, stats.invoicedCurrency) })
              : t('dashboards.toolOwner.earningsHint')}
          />
        </div>

        {stats.avgRating != null && (
          <div className="rounded-xl border p-4 flex items-center gap-3" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <Star size={20} className="text-fg-orange-muted" />
            <div className="flex-1">
              <div className="text-sm font-semibold">{stats.avgRating.toFixed(1)} / 5</div>
              <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                {t('dashboards.toolOwner.avgRating', { defaultValue: 'Average rating across your listings' })}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-xl border" style={{ borderColor: 'var(--color-border)', background: 'var(--color-surface)' }}>
            <header className="px-5 pt-4 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertCircle size={16} className="text-fg-orange-muted" />
                <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.pendingRequests', { defaultValue: 'Pending requests' })}</h3>
              </div>
              {bookings.filter(b => b.status === 'pending').length > 0 && (
                <Link to="/dashboard?tab=skills" className="text-xs text-fg-orange-muted hover:text-fg-orange">
                  {t('common.viewAll', { defaultValue: 'View all' })}
                </Link>
              )}
            </header>
            <div className="px-5 pb-5">
              {pendingRequests.length === 0 && !sectionErrors.bookings ? (
                <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {loaded
                    ? t('dashboards.toolOwner.noPending', { defaultValue: 'No pending requests right now.' })
                    : t('common.loading', { defaultValue: 'Loading...' })}
                </div>
              ) : (
                <ul className="divide-y" style={{ borderColor: 'var(--color-border)' }}>
                  {pendingRequests.map((b) => (
                    <li key={b.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium truncate">{b.tool_name || b.tool_title || `Booking #${b.id}`}</div>
                        <div className="text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
                          {b.start_date ? new Date(b.start_date).toLocaleDateString() : ''}
                          {b.end_date ? ` → ${new Date(b.end_date).toLocaleDateString()}` : ''}
                          {b.renter_name ? ` · ${b.renter_name}` : ''}
                        </div>
                      </div>
                      <Link
                        to={"/dashboard?tab=skills"}
                        className="text-xs px-2.5 py-1.5 rounded-md bg-solid-orange hover:bg-solid-orange-hover text-on-solid font-semibold flex-shrink-0"
                      >
                        {t('common.review', { defaultValue: 'Review' })}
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
              <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.upcomingHandoffs', { defaultValue: 'Upcoming pickups & returns' })}</h3>
            </header>
            <div className="px-5 pb-5">
              {upcomingHandoffs.length === 0 && !sectionErrors.bookings ? (
                <div className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                  {loaded
                    ? t('dashboards.toolOwner.noHandoffs', { defaultValue: 'Nothing scheduled in the next 7 days.' })
                    : t('common.loading', { defaultValue: 'Loading...' })}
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
                              {isReturn ? t('dashboards.toolOwner.return', { defaultValue: 'Return' }) : t('dashboards.toolOwner.pickup', { defaultValue: 'Pickup' })}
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
                                ? `${new Date(when).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })} · ${fmtPickupTime(isReturn ? b.return_time : b.pickup_time)}`
                                : new Date(when).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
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
              <h3 className="text-sm font-semibold">{t('dashboards.toolOwner.yourListings', { defaultValue: 'Your listings' })}</h3>
            </div>
            <Link to="/profile/tool-rentals" className="text-xs text-fg-orange-muted hover:text-fg-orange">
              {t('common.manage', { defaultValue: 'Manage' })}
            </Link>
          </header>
          <div className="px-5 pb-5">
            {sectionErrors.listings && <div className="mb-3"><SectionLoadError compact onRetry={loadListings} /></div>}
            {sectionErrors.loadMore && <div className="mb-3"><SectionLoadError compact onRetry={loadMoreListings} /></div>}
            {listings.length === 0 && !sectionErrors.listings ? (
              <div className="text-xs flex items-center gap-3 py-4" style={{ color: 'var(--color-text-muted)' }}>
                <span>{loaded ? t('dashboards.toolOwner.noListings', { defaultValue: "You haven't listed any tools yet." }) : t('common.loading', { defaultValue: 'Loading...' })}</span>
                <Link to="/dashboard?tab=skills" className="text-fg-orange-muted hover:text-fg-orange inline-flex items-center gap-1">
                  {t('dashboards.toolOwner.listFirst', { defaultValue: 'List your first tool' })} <ArrowRight size={12} />
                </Link>
              </div>
            ) : (
              <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {listings.slice(0, 6).map((l) => (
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
                      {/* G11-A10/B1 (D-622): GET /tool-rentals/me returns
                          daily_rate in dollars; fmtCurrency takes cents,
                          so the old cents-field read was always
                          undefined and the card showed no rate. */}
                      {l.daily_rate != null && <span>{fmtCurrency(Math.round(Number(l.daily_rate) * 100), l.currency)} / day</span>}
                      {l.avg_rating != null && l.review_count > 0 && (
                        <span className="flex items-center gap-0.5">
                          <Star size={11} className="text-fg-orange-muted" />
                          {Number(l.avg_rating).toFixed(1)}
                        </span>
                      )}
                    </div>
                    <Link to={"/dashboard?tab=skills"} className="text-[11px] text-fg-orange-muted hover:text-fg-orange inline-flex items-center gap-1 mt-2">
                      {t('common.edit', { defaultValue: 'Edit' })} <ArrowRight size={11} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {listingsHasMore && (
              <button
                type="button"
                onClick={loadMoreListings}
                className="mt-3 text-xs px-3 py-1.5 rounded-md border font-semibold"
                style={{ borderColor: 'var(--color-border)', color: 'var(--color-text)' }} data-track="ui.a977a2bee6.1"
              >
                {t('toolRentals.loadMore')}
              </button>
            )}
          </div>
        </section>
      </main>

      <div className="mx-auto w-full max-w-6xl px-4 pb-6 sm:px-6 lg:px-8">
        <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.toolOwner} />
      </div>
      <Footer />
    </div>
  );
}
