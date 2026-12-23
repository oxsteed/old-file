import { useState, useEffect, useCallback } from 'react';
import useLiveRefresh from '../hooks/useLiveRefresh';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import api from '../api/axios';
import AssignedJobsPanel from '../components/jobs/AssignedJobsPanel';
import { cancelBookingRequest } from '../api/bookings';
import { useUndo } from '../hooks/useUndo';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import CustomerCalendarView from '../components/calendar/CustomerCalendarView';
import { QuickPostEntry } from '../components/quick/QuickPostFlow';

// 'matched' = has at least one bid but is still open for more bids; displayed as "Open"
const OPEN_STATUSES = ['open', 'published', 'matched'];
const STATUS_FILTERS = ['all', 'open', 'published', 'in_progress', 'completed', 'cancelled'];

const STATUS_COLORS = {
  open:        'bg-emerald-500/15 text-fg-emerald-muted',
  published:   'bg-emerald-500/15 text-fg-emerald-muted',
  matched:     'bg-emerald-500/15 text-fg-emerald-muted',
  in_progress: 'bg-blue-500/15 text-fg-blue-muted',
  completed:   'bg-gray-500/15 text-fg-gray-muted',
  cancelled:   'bg-red-500/15 text-fg-red-muted',
};

function useJobStatusLabel() {
  const { t } = useTranslation();

  return useCallback((status) => {
    switch (status) {
      case 'open':
      case 'published':
      case 'matched':
        return t('myJobs.statusOpen');
      case 'in_progress':
        return t('myJobs.statusInProgress');
      case 'completed':
        return t('myJobs.statusCompleted');
      case 'cancelled':
        return t('myJobs.statusCancelled');
      case 'pending':
        return t('myJobs.statusPending');
      case 'accepted':
        return t('myJobs.statusAccepted');
      case 'declined':
        return t('myJobs.statusDeclined');
      case 'expired':
        return t('myJobs.statusExpired');
      case 'counter_proposed':
        return t('myJobs.statusCounterProposed', { defaultValue: 'New time proposed' });
      default:
        return t('myJobs.statusUnknown');
    }
  }, [t]);
}

function StatusBadge({ status }) {
  const getStatusLabel = useJobStatusLabel();
  const label = getStatusLabel(status);
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${STATUS_COLORS[status] || 'bg-surf-gray-700 text-fg-gray-muted'}`}>
      {label}
    </span>
  );
}

function BidCountBadge({ count }) {
  const { t } = useTranslation();
  if (!count && count !== 0) return null;
  return (
    <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
      count > 0 ? 'bg-orange-500/15 text-fg-orange-muted' : 'bg-surf-gray-700/40 text-fg-gray-muted'
    }`}>
      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0" />
      </svg>
      {count > 0
        ? t('myJobs.bids', { count, defaultValue: '{{count}} bid(s)' })
        : t('myJobs.noBids', { defaultValue: 'No bids yet' })}
    </span>
  );
}

export default function MyJobsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const getStatusLabel = useJobStatusLabel();

  const [jobs, setJobs] = useState([]);
  const [bookingRequests, setBookingRequests] = useState([]);
  const [bidCounts, setBidCounts] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [filter, setFilter] = useState('all');
  const [activeTab, setActiveTab] = useState('jobs'); // 'jobs', 'bookings', or 'calendar'
  const [calendarViewMode, setCalendarViewMode] = useState('month');
  const [calendarSelectedDate, setCalendarSelectedDate] = useState(new Date());
  const [selectedEvent, setSelectedEvent] = useState(null);

  // Cancellation modal state
  const [cancelModal, setCancelModal] = useState({ type: null, id: null, isOpen: false }); // type: 'job' or 'booking'
  const [cancelReason, setCancelReason] = useState('');

  // Delayed-execution undo for cancellations: the cancel request only fires
  // after a 5s undo window, because cancelling notifies the other party and
  // cannot be reversed on the server.
  const notifyUndo = useCallback(
    ({ message, undoLabel, onUndo, durationMs }) => {
      const id = toast(message, {
        duration: durationMs,
        action: { label: undoLabel, onClick: onUndo },
      });
      return () => toast.dismiss(id);
    },
    [],
  );
  const { scheduleUndo } = useUndo({ notify: notifyUndo });
  const undoLabel = t('undoToast.undo', { defaultValue: 'Undo' });

  const fetchJobs = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setLoading(true);
      setError(false);
    }
    try {
      const [jobsRes, bookingsRes] = await Promise.all([
        api.get('/jobs/me/list'),
        api.get('/bookings/')
      ]);

      const jobsData = Array.isArray(jobsRes.data) ? jobsRes.data : (jobsRes.data?.jobs || []);
      setJobs(jobsData);

      // Booking requests from { success: true, data: [...] }
      const bookingsData = Array.isArray(bookingsRes.data?.data) ? bookingsRes.data.data : [];
      setBookingRequests(bookingsData);

      // Fetch bid counts for all open jobs in parallel (best effort)
      // 'matched' = has bids but still accepting more — treat as open
      const openIds = jobsData
        .filter(j => OPEN_STATUSES.includes(j.status) || j.status === 'in_progress')
        .map(j => j.id);

      if (openIds.length > 0) {
        const results = await Promise.allSettled(
          openIds.map(id => api.get(`/bids/job/${id}`))
        );
        const counts = {};
        results.forEach((r, idx) => {
          if (r.status === 'fulfilled') {
            const bids = Array.isArray(r.value.data) ? r.value.data : (r.value.data?.bids || []);
            counts[openIds[idx]] = bids.length;
          }
        });
        setBidCounts(counts);
      }
    } catch (err) {
      console.error('MyJobsPage: failed to load jobs', err);
      if (!silent) setError(true);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { fetchJobs(); }, [fetchJobs]);

  // C-10: new bids, hires, bookings and job progress show up without a reload.
  useLiveRefresh(() => fetchJobs({ silent: true }), { events: ['bid:created', 'bid:updated'], notificationTypes: ['bid_*', 'job_*', 'booking_*'] });

  const handleCancelJob = useCallback(() => {
    if (!cancelModal.id || cancelModal.type !== 'job') return;
    const jobId = cancelModal.id;
    const reason = cancelReason;
    const snapshot = jobs;
    setCancelModal({ type: null, id: null, isOpen: false });
    setCancelReason('');
    scheduleUndo({
      key: `job-cancel-${jobId}`,
      message: t('undoToast.jobCancelling', { defaultValue: 'Cancelling job…' }),
      undoLabel,
      onOptimistic: () =>
        setJobs((p) => p.map((j) => (j.id === jobId ? { ...j, status: 'cancelled' } : j))),
      onRestore: () => setJobs(snapshot),
      onFinalize: () => api.post(`/jobs/${jobId}/cancel`, { reason }),
      onFinalized: () => {
        toast.success(t('myJobs.jobCancelled', { defaultValue: 'Job cancelled successfully' }));
        fetchJobs();
      },
      onError: (err) => {
        const message = err.response?.data?.error || t('myJobs.cancelError', { defaultValue: 'Failed to cancel job' });
        toast.error(message);
      },
    });
  }, [cancelModal, cancelReason, jobs, scheduleUndo, fetchJobs, t, undoLabel]);

  const handleCancelBooking = useCallback(() => {
    if (!cancelModal.id || cancelModal.type !== 'booking') return;
    const bookingId = cancelModal.id;
    const snapshot = bookingRequests;
    setCancelModal({ type: null, id: null, isOpen: false });
    setCancelReason('');
    scheduleUndo({
      key: `booking-cancel-${bookingId}`,
      message: t('undoToast.bookingCancelling', { defaultValue: 'Cancelling booking…' }),
      undoLabel,
      onOptimistic: () =>
        setBookingRequests((p) => p.map((b) => (b.id === bookingId ? { ...b, status: 'cancelled' } : b))),
      onRestore: () => setBookingRequests(snapshot),
      onFinalize: () => cancelBookingRequest(bookingId),
      onFinalized: () => {
        toast.success(t('myJobs.bookingCancelled', { defaultValue: 'Booking request cancelled' }));
        fetchJobs();
      },
      onError: (err) => {
        const message = err.response?.data?.error || t('myJobs.cancelError', { defaultValue: 'Failed to cancel booking' });
        toast.error(message);
      },
    });
  }, [cancelModal, bookingRequests, scheduleUndo, fetchJobs, t, undoLabel]);

  const handleCounterRespond = useCallback(async (bookingId, action) => {
    try {
      await api.post(`/bookings/${bookingId}/counter-propose/respond`, { action });
      toast.success(
        action === 'accept'
          ? t('myJobs.counterAccepted', { defaultValue: 'Proposed time accepted.' })
          : t('myJobs.counterDeclined', { defaultValue: 'Proposed time declined.' }),
      );
      fetchJobs();
    } catch (err) {
      console.error('counter respond failed', err);
      toast.error(
        err.response?.data?.error
          || t('myJobs.errorCounterRespond', { defaultValue: 'Failed to respond to the proposed time' }),
      );
    }
  }, [fetchJobs, t]);

  const isOpenStatus = (status) => OPEN_STATUSES.includes(status);

  const displayed = filter === 'all'
    ? jobs
    : jobs.filter(j => j.status === filter || (filter === 'open' && isOpenStatus(j.status)));

  const counts = STATUS_FILTERS.reduce((acc, s) => {
    acc[s] = s === 'all'
      ? jobs.length
      : jobs.filter(j => j.status === s || (s === 'open' && isOpenStatus(j.status))).length;
    return acc;
  }, {});

  const getFilterLabel = useCallback((status) => {
    if (status === 'all') return t('dashboard.jobs.all', { defaultValue: 'All' });
    return getStatusLabel(status);
  }, [getStatusLabel, t]);

  return (
    <div className="min-h-screen flex flex-col bg-surf-gray-950">
      <PageMeta title={t('dashboard.myJobs')} noIndex />
      <Navbar />
      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-8">

        {/* Header with Tabs */}
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-fg-white">{t('dashboard.myJobs')}</h1>
            <p className="text-sm text-fg-gray-muted mt-0.5">
              {activeTab === 'assigned'
                ? t('myJobs.assignedSubtitle')
                : activeTab === 'jobs'
                ? t('myJobs.subtitle', { defaultValue: 'Jobs you have posted' })
                : t('myJobs.bookingRequests', { defaultValue: 'Your booking requests' })}
            </p>
          </div>
          <Link
            to="/post-job"
            className="flex items-center gap-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold px-4 py-2 rounded-xl transition"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
            </svg>
            {t('dashboard.postJob')}
          </Link>
        </div>

        {activeTab === 'jobs' && (
          <QuickPostEntry onStart={(text) => navigate('/post-job?flow=quick', { state: text ? { quickSeed: text } : undefined })} />
        )}

        {/* Tab Navigation */}
        <div className="flex gap-2 mb-6 border-b border-line-gray-700/70">
          <button
            onClick={() => setActiveTab('jobs')}
            className={`px-4 py-3 text-sm font-semibold transition border-b-2 ${
              activeTab === 'jobs'
                ? 'text-fg-white border-line-orange-500'
                : 'text-fg-gray-muted border-transparent hover:text-fg-gray'
            }`} data-track="ui.d96328887d.1"
          >
            {t('dashboard.myJobs')} ({jobs.length})
          </button>
          <button
            onClick={() => setActiveTab('bookings')}
            className={`px-4 py-3 text-sm font-semibold transition border-b-2 ${
              activeTab === 'bookings'
                ? 'text-fg-white border-line-orange-500'
                : 'text-fg-gray-muted border-transparent hover:text-fg-gray'
            }`} data-track="ui.d96328887d.2"
          >
            {t('myJobs.bookingRequests', { defaultValue: 'Booking Requests' })} ({bookingRequests.length})
          </button>
          <button
            onClick={() => setActiveTab('calendar')}
            className={`px-4 py-3 text-sm font-semibold transition border-b-2 ${
              activeTab === 'calendar'
                ? 'text-fg-white border-line-orange-500'
                : 'text-fg-gray-muted border-transparent hover:text-fg-gray'
            }`} data-track="ui.d96328887d.3"
          >
            {t('myJobs.calendar', { defaultValue: 'Calendar' })}
          </button>
          <button
            onClick={() => setActiveTab('assigned')}
            className={`px-4 py-3 text-sm font-semibold transition border-b-2 ${
              activeTab === 'assigned'
                ? 'text-fg-white border-line-orange-500'
                : 'text-fg-gray-muted border-transparent hover:text-fg-gray'
            }`} data-track="ui.d96328887d.4"
          >
            {t('myJobs.assignedTab')}
          </button>
        </div>

        {activeTab === 'assigned' && <AssignedJobsPanel />}

        {/* Status filter tabs - only show for jobs tab */}
        {activeTab === 'jobs' && (
          <div className="flex gap-2 mb-6 overflow-x-auto pb-1">
            {STATUS_FILTERS.map(s => (
              <button
                key={s}
                onClick={() => setFilter(s)}
                className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  filter === s
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-700'
                }`} data-track="ui.d96328887d.5"
              >
                {s === 'all'
                  ? `${t('dashboard.jobs.all', { defaultValue: 'All' })} (${counts.all})`
                  : s === 'open'
                    ? `${getFilterLabel(s)} (${counts.open})`
                    : s === 'published'
                      ? null  // merged into "open" tab
                      : `${getFilterLabel(s)} (${counts[s] || 0})`
                }
              </button>
            )).filter(Boolean)}
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="mb-4 p-3 bg-red-500/10 border border-line-red-500/55 rounded-xl text-sm text-fg-red-muted flex items-center justify-between">
            <span>{t('myJobs.loadError', { defaultValue: 'Failed to load jobs.' })}</span>
            <button onClick={fetchJobs} className="text-fg-orange-muted hover:text-fg-orange font-medium" data-track="ui.d96328887d.6">
              {t('dashboard.pulse.retry')}
            </button>
          </div>
        )}

        {/* Loading skeletons */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="bg-surf-gray-900/60 border border-line-gray-700/70 rounded-2xl p-5 animate-pulse">
                <div className="h-4 bg-surf-gray-800 rounded w-2/5 mb-3" />
                <div className="h-3 bg-surf-gray-800 rounded w-3/5" />
              </div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && !error && (
          <>
            {activeTab === 'jobs' && displayed.length === 0 && (
              <div className="bg-surf-gray-900/50 border border-line-gray-700/70 rounded-2xl p-12 text-center">
                <svg className="w-12 h-12 text-gray-700 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <rect x="2" y="7" width="20" height="14" rx="2" strokeWidth={1.5}/>
                  <path d="M16 7V5a2 2 0 00-2-2h-4a2 2 0 00-2 2v2" strokeWidth={1.5}/>
                </svg>
                <p className="text-fg-gray-muted text-sm mb-4">
                  {filter === 'all'
                    ? t('dashboard.jobs.noJobs')
                    : t('myJobs.noJobsInStatus', { status: getFilterLabel(filter) })}
                </p>
                {filter === 'all' && (
                  <Link
                    to="/post-job"
                    className="inline-flex items-center gap-1.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold px-4 py-2 rounded-xl transition"
                  >
                    {t('dashboard.jobs.postFirst')}
                  </Link>
                )}
              </div>
            )}

            {activeTab === 'bookings' && bookingRequests.length === 0 && (
              <div className="bg-surf-gray-900/50 border border-line-gray-700/70 rounded-2xl p-12 text-center">
                <svg className="w-12 h-12 text-gray-700 mx-auto mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
                </svg>
                <p className="text-fg-gray-muted text-sm">
                  {t('myJobs.noBookingRequests', { defaultValue: 'No booking requests yet' })}
                </p>
              </div>
            )}
          </>
        )}

        {/* Job list */}
        {!loading && activeTab === 'jobs' && displayed.length > 0 && (
          <div className="space-y-3">
            {displayed.map(job => {
              const isOpen = isOpenStatus(job.status);
              const bidCount = bidCounts[job.id];
              const hasBids = bidCount > 0;
              return (
                <div
                  key={job.id}
                  className="bg-surf-gray-900/50 border border-line-gray-700/70 rounded-2xl p-5 hover:border-line-gray-600 transition group"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <StatusBadge status={job.status} />
                        {isOpen && <BidCountBadge count={bidCount} />}
                        {job.is_urgent && (
                          <span className="bg-red-500/15 text-fg-red-muted text-[11px] font-semibold px-2.5 py-0.5 rounded-full">
                            {t('jobs.urgent', { defaultValue: 'Urgent' })}
                          </span>
                        )}
                      </div>
                      <h2 className="text-fg-white font-semibold text-base group-hover:text-fg-orange-muted transition truncate">
                        {job.title}
                      </h2>
                      <p className="text-xs text-fg-gray-muted mt-0.5">
                        {[job.category_name, job.location_city, job.location_state].filter(Boolean).join(' · ')}
                        {job.scheduled_date && (
                          <span> · {new Date(job.scheduled_date).toLocaleDateString()}</span>
                        )}
                      </p>
                      {job.budget_type && (job.budget_min || job.budget_max) && (
                        <p className="text-xs text-fg-emerald-muted mt-1">
                          {job.budget_type === 'fixed'
                            ? `$${job.budget_max || job.budget_min}`
                            : job.budget_min && job.budget_max
                              ? `$${job.budget_min} – $${job.budget_max}`
                              : `$${job.budget_min || job.budget_max}`}
                        </p>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col gap-2 flex-shrink-0">
                      <Link
                        to={`/jobs/${job.id}`}
                        className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray hover:text-fg-white transition text-center"
                      >
                        {t('common.view', { defaultValue: 'View' })}
                      </Link>
                      {!isOpen && (
                        <Link
                          to={`/post-job?flow=quick&repost=${encodeURIComponent(job.id)}`}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-orange-500/15 hover:bg-orange-500/25 text-fg-orange transition text-center"
                        >
                          {t('quickPost.postAgain')}
                        </Link>
                      )}
                      {isOpen && hasBids && (
                        <Link
                          to={`/jobs/${job.id}`}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid transition text-center"
                        >
                          {t('myJobs.reviewBids', { defaultValue: 'Review Bids' })}
                        </Link>
                      )}
                      {(isOpen || job.status === 'in_progress') && (
                        <button
                          onClick={() => setCancelModal({ type: 'job', id: job.id, isOpen: true })}
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-fg-red-muted transition text-center" data-track="ui.d96328887d.7"
                        >
                          {t('myJobs.cancel', { defaultValue: 'Cancel' })}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Assigned helper */}
                  {job.assigned_helper_id && job.preferred_helper_name && (
                    <div className="mt-3 pt-3 border-t border-line-gray-700/70 flex items-center gap-2">
                      <div className="w-5 h-5 rounded-full bg-blue-500/16 flex items-center justify-center flex-shrink-0 text-[10px] font-bold text-fg-blue">
                        {job.preferred_helper_name.charAt(0).toUpperCase()}
                      </div>
                      <p className="text-xs text-fg-gray-muted">
                        {t('myJobs.assignedTo', { defaultValue: 'Assigned to' })}{' '}
                        <span className="text-fg-gray font-medium">{job.preferred_helper_name}</span>
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Calendar Tab */}
        {activeTab === 'calendar' && (
          <div>
            {/* View Mode Controls */}
            <div className="flex gap-2 mb-4">
              <button
                onClick={() => setCalendarViewMode('month')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  calendarViewMode === 'month'
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-700'
                }`} data-track="ui.d96328887d.8"
              >
                {t('calendar.month', { defaultValue: 'Month' })}
              </button>
              <button
                onClick={() => setCalendarViewMode('week')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  calendarViewMode === 'week'
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-700'
                }`} data-track="ui.d96328887d.9"
              >
                {t('calendar.week', { defaultValue: 'Week' })}
              </button>
              <button
                onClick={() => setCalendarViewMode('day')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  calendarViewMode === 'day'
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-700'
                }`} data-track="ui.d96328887d.10"
              >
                {t('calendar.day', { defaultValue: 'Day' })}
              </button>
              <button
                onClick={() => setCalendarViewMode('agenda')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  calendarViewMode === 'agenda'
                    ? 'bg-solid-orange text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-700'
                }`} data-track="ui.d96328887d.11"
              >
                {t('calendar.agenda', { defaultValue: 'Agenda' })}
              </button>
            </div>

            {/* Legend */}
            <div className="mb-4 p-3 bg-surf-gray-900/40 border border-line-gray-700/70 rounded-xl">
              <p className="text-xs font-semibold text-fg-gray mb-2">{t('calendar.legend', { defaultValue: 'Legend' })}:</p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-blue-500" />
                  <span className="text-fg-gray-muted">{t('myJobs.postedJob', { defaultValue: 'Posted Job' })}</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-purple-500" />
                  <span className="text-fg-gray-muted">{t('myJobs.directBooking', { defaultValue: 'Direct Booking' })}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-fg-green-muted font-bold">■</span>
                  <span className="text-fg-gray-muted">{t('myJobs.statusOpen')}</span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-fg-orange-muted font-bold">■</span>
                  <span className="text-fg-gray-muted">{t('myJobs.statusAccepted')}</span>
                </div>
              </div>
            </div>

            {/* Calendar Component */}
            <div className="bg-surf-gray-900/50 border border-line-gray-700/70 rounded-2xl p-5">
              <CustomerCalendarView
                viewMode={calendarViewMode}
                selectedDate={calendarSelectedDate}
                onDateChange={setCalendarSelectedDate}
                onEventClick={setSelectedEvent}
              />
            </div>

            {/* Event Details Modal */}
            {selectedEvent && (
              <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
                <div className="bg-surf-gray-900 border border-line-gray-700 rounded-2xl max-w-md w-full p-6">
                  <div className="flex items-start justify-between mb-4">
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          selectedEvent.type === 'job'
                            ? 'bg-blue-500/15 text-fg-blue-muted'
                            : 'bg-purple-500/15 text-fg-purple-muted'
                        }`}>
                          {selectedEvent.type === 'job'
                            ? t('myJobs.postedJob', { defaultValue: 'Posted Job' })
                            : t('myJobs.directBooking', { defaultValue: 'Direct Booking' })}
                        </span>
                      </div>
                      <h3 className="text-fg-white font-semibold text-lg">{selectedEvent.title}</h3>
                    </div>
                    <button
                      onClick={() => setSelectedEvent(null)}
                      className="text-fg-gray-muted hover:text-fg-white transition" data-track="ui.d96328887d.12"
                    >
                      ✕
                    </button>
                  </div>

                  <div className="space-y-3 mb-5">
                    <div className="text-sm">
                      <p className="text-fg-gray-muted text-xs mb-1">{t('myJobs.status', { defaultValue: 'Status' })}</p>
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        selectedEvent.status === 'open' || selectedEvent.status === 'published' || selectedEvent.status === 'matched'
                          ? 'bg-emerald-500/15 text-fg-emerald-muted'
                          : selectedEvent.status === 'in_progress'
                            ? 'bg-blue-500/15 text-fg-blue-muted'
                            : selectedEvent.status === 'completed'
                              ? 'bg-gray-500/15 text-fg-gray-muted'
                              : 'bg-red-500/15 text-fg-red-muted'
                      }`}>
                        {getStatusLabel(selectedEvent.status)}
                      </span>
                    </div>

                    <div className="text-sm">
                      <p className="text-fg-gray-muted text-xs mb-1">{t('myJobs.dateTime', { defaultValue: 'Date & Time' })}</p>
                      <p className="text-fg-gray">
                        {new Date(selectedEvent.scheduled_start_time).toLocaleDateString(undefined, {
                          weekday: 'long',
                          month: 'long',
                          day: 'numeric',
                        })}
                      </p>
                      <p className="text-fg-gray-muted text-sm">
                        {new Date(selectedEvent.scheduled_start_time).toLocaleTimeString(undefined, {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                        {' – '}
                        {new Date(selectedEvent.scheduled_end_time).toLocaleTimeString(undefined, {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>
                    </div>

                    {selectedEvent.price && (
                      <div className="text-sm">
                        <p className="text-fg-gray-muted text-xs mb-1">{t('myJobs.price', { defaultValue: 'Price' })}</p>
                        <p className="text-fg-emerald-muted font-semibold">${selectedEvent.price}</p>
                      </div>
                    )}

                    <div className="text-sm">
                      <p className="text-fg-gray-muted text-xs mb-1">{t('myJobs.helper', { defaultValue: 'Helper' })}</p>
                      <p className="text-fg-gray">{selectedEvent.helper_name}</p>
                    </div>
                  </div>

                  <div className="flex gap-2">
                    <Link
                      to={selectedEvent.type === 'job' ? `/jobs/${selectedEvent.job_id}` : '/my-bookings'}
                      className="flex-1 bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-sm font-semibold px-4 py-2 rounded-xl transition text-center"
                    >
                      {t('common.view', { defaultValue: 'View' })}
                    </Link>
                    <button
                      onClick={() => setSelectedEvent(null)}
                      className="px-4 py-2 bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray font-semibold rounded-xl transition" data-track="ui.d96328887d.13"
                    >
                      {t('common.close', { defaultValue: 'Close' })}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Booking Requests List */}
        {!loading && activeTab === 'bookings' && bookingRequests.length > 0 && (
          <div className="space-y-3">
            {bookingRequests.map(booking => {
              const statusColor = booking.status === 'pending'
                ? 'bg-yellow-500/15 text-fg-yellow-muted'
                : booking.status === 'counter_proposed'
                  ? 'bg-orange-500/15 text-fg-orange-muted'
                : booking.status === 'accepted'
                  ? 'bg-emerald-500/15 text-fg-emerald-muted'
                  : booking.status === 'completed'
                    ? 'bg-blue-500/15 text-fg-blue-muted'
                    : booking.status === 'declined' || booking.status === 'cancelled'
                      ? 'bg-red-500/15 text-fg-red-muted'
                      : booking.status === 'expired'
                        ? 'bg-gray-500/15 text-fg-gray-muted'
                        : 'bg-surf-gray-700/15 text-fg-gray-muted';

              const startDate = new Date(booking.start_time || booking.requested_date);
              const endDate = new Date(booking.end_time || booking.requested_end_time);
              const createdDate = new Date(booking.created_at);

              return (
                <div
                  key={booking.id}
                  className="bg-surf-gray-900/50 border border-line-gray-700/70 rounded-2xl p-5 hover:border-line-gray-600 transition"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusColor}`}>
                          {getStatusLabel(booking.status)}
                        </span>
                      </div>
                      <h2 className="text-fg-white font-semibold text-base truncate">
                        {booking.service_name || t('myJobs.serviceRequest', { defaultValue: 'Service Request' })}
                      </h2>
                      <p className="text-xs text-fg-gray-muted mt-0.5">
                        {t('myJobs.requestedOn', { defaultValue: 'Requested on' })} {createdDate.toLocaleDateString()}
                      </p>

                      {/* Booking Details */}
                      <div className="mt-3 space-y-1.5">
                        <p className="text-xs text-fg-gray-muted">
                          📅 {startDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                          {' '}
                          {startDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                          {' – '}
                          {endDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                        </p>
                        {booking.service_location && (
                          <p className="text-xs text-fg-gray-muted">
                            📍 {booking.service_location}
                          </p>
                        )}
                        {booking.price && (
                          <p className="text-xs text-fg-emerald-muted font-medium">
                            💰 ${booking.price}
                          </p>
                        )}
                      </div>

                      {booking.description && (
                        <p className="text-xs text-fg-gray-muted mt-2 line-clamp-2">
                          {booking.description}
                        </p>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col items-end gap-2 flex-shrink-0">
                      {booking.status === 'pending' && booking.expires_at && (
                        <span className="text-xs text-fg-gray-muted">
                          {new Date(booking.expires_at) > new Date()
                            ? t('myJobs.expiresIn', {
                                days: Math.ceil((new Date(booking.expires_at) - new Date()) / (1000 * 60 * 60 * 24))
                              })
                            : t('myJobs.statusExpired')}
                        </span>
                      )}
                      <div className="flex gap-2 flex-wrap justify-end">
                        <Link
                          to="/my-bookings"
                          className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray hover:text-fg-white transition"
                        >
                          {t('common.view', { defaultValue: 'View' })}
                        </Link>
                        {(booking.status === 'counter_proposed'
                          || booking.canCustomerRespond
                          || booking.can_customer_respond) && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleCounterRespond(booking.id, 'accept')}
                              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-fg-emerald-muted transition" data-track="ui.d96328887d.14"
                            >
                              {t('myJobs.acceptCounter', { defaultValue: 'Accept time' })}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCounterRespond(booking.id, 'decline')}
                              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-fg-red-muted transition" data-track="ui.d96328887d.15"
                            >
                              {t('myJobs.declineCounter', { defaultValue: 'Decline time' })}
                            </button>
                          </>
                        )}
                        {(booking.status === 'pending' || booking.status === 'accepted') && (
                          <button
                            onClick={() => setCancelModal({ type: 'booking', id: booking.id, isOpen: true })}
                            className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-fg-red-muted transition" data-track="ui.d96328887d.16"
                          >
                            {t('myJobs.cancel', { defaultValue: 'Cancel' })}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Cancellation Modal */}
        {cancelModal.isOpen && (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
            <div className="bg-surf-gray-900 border border-line-gray-700 rounded-2xl max-w-md w-full p-6">
              <h3 className="text-lg font-semibold text-fg-white mb-4">
                {cancelModal.type === 'job'
                  ? t('myJobs.cancelJobTitle', { defaultValue: 'Cancel Job?' })
                  : t('myJobs.cancelBookingTitle', { defaultValue: 'Cancel Booking Request?' })}
              </h3>

              <p className="text-sm text-fg-gray-muted mb-2">
                {cancelModal.type === 'job'
                  ? t('myJobs.cancelJobDesc', { defaultValue: 'This will remove your job posting. Helpers won\'t be able to bid anymore.' })
                  : t('myJobs.cancelBookingDesc', { defaultValue: 'This will cancel your booking request with the helper.' })}
              </p>
              <p className="text-xs text-fg-gray-muted mb-4">
                {t('myJobs.cancelUndoNote', { defaultValue: 'You will have 5 seconds to undo after confirming.' })}
              </p>

              {cancelModal.type === 'job' && (
                <div className="mb-4">
                  <label className="block text-xs font-semibold text-fg-gray mb-2">
                    {t('myJobs.cancelReasonLabel', { defaultValue: 'Reason (optional)' })}
                  </label>
                  <textarea
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder={t('myJobs.cancelReasonPlaceholder', { defaultValue: 'Tell us why you\'re cancelling...' })}
                    className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 resize-none"
                    rows="3"
                  />
                </div>
              )}

              <div className="flex gap-3">
                <button
                  onClick={() => {
                    setCancelModal({ type: null, id: null, isOpen: false });
                    setCancelReason('');
                  }}
                  className="flex-1 px-4 py-2 bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray font-semibold rounded-lg transition" data-track="ui.d96328887d.17"
                >
                  {t('common.keepCancel', { defaultValue: 'Keep it' })}
                </button>
                <button
                  onClick={cancelModal.type === 'job' ? handleCancelJob : handleCancelBooking}
                  className="flex-1 px-4 py-2 bg-solid-red hover:bg-solid-red-hover text-on-solid font-semibold rounded-lg transition" data-track="ui.d96328887d.18"
                >
                  {t('myJobs.confirmCancel', { defaultValue: 'Yes, cancel' })}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  );
}
