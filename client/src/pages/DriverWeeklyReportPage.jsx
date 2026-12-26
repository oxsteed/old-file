// DriverWeeklyReportPage.jsx
//
// Group 9 Slice F (item 495): the driver's weekly work report —
// jobs completed, distance/pieces, earnings accrued/paid, adjustments,
// exceptions, hours/availability — generated every Monday for the
// week that just ended, only for weeks with activity (D-86). Read-only
// here: generation is the Monday sweep, and the PDF download renders
// the stored report.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import {
  listMyWeeklyReports, getMyWeeklyReport, downloadMyWeeklyReport,
  deliveryMoney, deliveryDate, deliveryError,
} from '../api/delivery';
import { useAuth } from '../context/AuthContext';
import { CalendarClock, Download, RefreshCw } from 'lucide-react';
import '../styles/DeliveryPage.css';
import '../styles/LogisticsExperience.css';
import '../styles/DriverParcelExperience.css';

export default function DriverWeeklyReportPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const scope = user?.id || '';
  const activeScope = useRef(scope); activeScope.current = scope;
  const requestRef = useRef(0);
  const detailRef = useRef(0);
  const [loadedScope, setLoadedScope] = useState(null);
  const [readError, setReadError] = useState('');
  const [reports, setReports] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (activeScope.current !== scope) return;
    const requestId = ++requestRef.current;
    setLoading(true);
    setReadError('');
    setError('');
    try {
      const data = await listMyWeeklyReports();
      if (activeScope.current !== scope || requestId !== requestRef.current) return;
      if (!Array.isArray(data?.reports)) throw new Error('Missing reports');
      setLoadedScope(scope);
      setReports(data.reports);
    } catch (failure) {
      if (activeScope.current !== scope || requestId !== requestRef.current) return;
      setLoadedScope(scope);
      setReadError(deliveryError(failure, t, 'delivery.weeklyReport.loadFailed'));
    } finally {
      if (activeScope.current === scope && requestId === requestRef.current) setLoading(false);
    }
  }, [t, scope]);

  useEffect(() => { setSelected(null); setBusy(false); detailRef.current += 1; }, [scope]);
  useEffect(() => { load(); return () => { requestRef.current += 1; }; }, [load]);
  const ready = loadedScope === scope && !loading && !readError;

  const open = async (id) => {
    if (!ready || busy) return;
    const detailId = ++detailRef.current;
    setSelected(null);
    setBusy(true);
    setError('');
    try {
      const data = await getMyWeeklyReport(id);
      if (activeScope.current !== scope || detailId !== detailRef.current) return;
      if (!data?.report || String(data.report.id) !== String(id)) throw new Error('Missing report');
      setSelected(data.report);
    } catch (failure) {
      if (activeScope.current === scope && detailId === detailRef.current) setError(deliveryError(failure, t, 'delivery.weeklyReport.loadFailed'));
    } finally {
      if (activeScope.current === scope && detailId === detailRef.current) setBusy(false);
    }
  };

  const money = (cents) => deliveryMoney(cents, i18n.language, 'USD');
  const date = (value) => deliveryDate(value, i18n.language);
  const payload = selected?.payload || {};
  const jobs = Array.isArray(payload.jobs) ? payload.jobs : [];

  return (
    <PageShell>
      <PageMeta title={t('delivery.weeklyReport.title')} description={t('delivery.weeklyReport.subtitle')} />
      <div className="delivery-page logistics-experience logistics-driver dpx-page dpx-weekly" dir={i18n.dir()}>
        <header className="delivery-hero">
          <div>
            <Link className="delivery-back-link" to="/delivery/payouts">{t('delivery.detail.back')}</Link>
            <h1>{t('delivery.weeklyReport.title')}</h1>
            <p>{t('delivery.weeklyReport.subtitle')}</p>
          </div>
          <nav className="logistics-toolbar"><Link className="delivery-button delivery-button--secondary" to="/delivery/shifts">{t('delivery.shift.link')}</Link><button type="button" className="delivery-button delivery-button--secondary" onClick={load} disabled={loading || busy} data-track-private><RefreshCw size={16} aria-hidden="true" /> {t('common.refresh')}</button></nav>
        </header>
        {error && <p className="delivery-alert delivery-alert--error" role="alert">{error}</p>}
        {(loading || loadedScope !== scope) && <p role="status" className="logistics-panel dpx-loading">{t('delivery.weeklyReport.loading')}</p>}
        {!loading && loadedScope === scope && readError && <div className="logistics-panel dpx-error" role="alert"><p>{readError}</p><button className="delivery-button delivery-button--secondary" type="button" onClick={load} data-track-private>{t('common.retry')}</button></div>}
        {ready && reports.length === 0 && <p>{t('delivery.weeklyReport.empty')}</p>}
        {ready && reports.length > 0 && (
          <section className="delivery-panel"><h2>{t('delivery.weeklyReport.listTitle')}</h2>
            <div className="delivery-extra-list">{reports.map((report) => (
              <div key={report.id}>
                <span><CalendarClock size={18} aria-hidden="true" /> {t('delivery.weeklyReport.week', { start: report.week_start, end: report.week_end })}</span>
                <strong>{t('delivery.weeklyReport.jobsCompleted', { count: report.jobs_completed })} · {money(report.earnings_accrued_cents)} <small>USD</small></strong>
                <button type="button" className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => open(report.id)} data-track="ui.5027cae717.1">{t('delivery.weeklyReport.view')}</button>
                <button type="button" className="delivery-button delivery-button--secondary" disabled={busy} onClick={() => downloadMyWeeklyReport(report.id, report.week_start)} data-track="ui.5027cae717.2"><Download size={16} aria-hidden="true" /> {t('delivery.weeklyReport.download')}</button>
              </div>
            ))}</div>
          </section>
        )}
        {ready && selected && reports.some(report => String(report.id) === String(selected.id)) && (
          <section className="delivery-panel"><h2>{t('delivery.weeklyReport.week', { start: selected.week_start, end: selected.week_end })}</h2>
            <p>{t('delivery.weeklyReport.timezone', { timezone: selected.timezone })}</p>
            <dl className="delivery-breakdown dpx-metric-grid">
              <div><dt>{t('delivery.weeklyReport.jobsCompletedLabel')}</dt><dd>{selected.jobs_completed ?? '—'}</dd></div>
              <div><dt>{t('delivery.weeklyReport.jobsCancelledLabel')}</dt><dd>{selected.jobs_cancelled ?? '—'}</dd></div>
              <div><dt>{t('delivery.weeklyReport.distanceLabel')}</dt><dd>{selected.distance_miles == null ? '—' : Number(selected.distance_miles)} mi</dd></div>
              <div><dt>{t('delivery.weeklyReport.piecesLabel')}</dt><dd>{selected.pieces ?? '—'}</dd></div>
              <div><dt>{t('delivery.weeklyReport.workedLabel')}</dt><dd>{selected.worked_minutes == null ? '—' : t('delivery.weeklyReport.workedMinutes', { count: selected.worked_minutes })}</dd></div>
              <div><dt>{t('delivery.weeklyReport.earningsAccruedLabel')}</dt><dd>{money(selected.earnings_accrued_cents)} <small>USD</small></dd></div>
              <div><dt>{t('delivery.weeklyReport.earningsPaidLabel')}</dt><dd>{money(selected.earnings_paid_cents)} <small>USD</small></dd></div>
              <div><dt>{t('delivery.weeklyReport.adjustmentsLabel')}</dt><dd>{selected.adjustments_count ?? '—'}</dd></div>
              <div><dt>{t('delivery.weeklyReport.adjustmentsNetLabel')}</dt><dd>{money(payload.adjustmentsNetCents)} <small>USD</small></dd></div>
              <div><dt>{t('delivery.weeklyReport.exceptionsLabel')}</dt><dd>{selected.exceptions_count ?? '—'}</dd></div>
              {payload.availability && (payload.availability.availableFrom || payload.availability.availableUntil) && (
                <div><dt>{t('delivery.weeklyReport.availabilityLabel')}</dt><dd>{payload.availability.availableFrom ? date(payload.availability.availableFrom) : '…'} – {payload.availability.availableUntil ? date(payload.availability.availableUntil) : '…'}</dd></div>
              )}
            </dl>
            <h3>{t('delivery.weeklyReport.payoutsByStatusTitle')}</h3>
            {!(payload.payoutsByStatus || []).length && <p>{t('delivery.weeklyReport.payoutsByStatusEmpty')}</p>}
            {(payload.payoutsByStatus || []).map((row) => (
              <p key={row.status}>
                {t(`delivery.weeklyReport.payoutStatuses.${row.status}`)}
                {' · '}{t('delivery.weeklyReport.payoutStatusCount', { count: row.count })}
                {' · '}{money(row.cents)}
              </p>
            ))}
            <h3>{t('delivery.weeklyReport.jobsTitle')}</h3>
            {!jobs.length && <p>{t('delivery.weeklyReport.jobsEmpty')}</p>}
            {jobs.map((job) => (
              <p key={job.id}>
                <Link to={`/delivery/jobs/${job.id}`}>{job.reference}</Link>
                {' · '}{job.originCity || ''} → {job.destinationCity || ''}
                {' · '}{job.distanceMiles ?? '—'} mi · {job.pieces} {t('delivery.weeklyReport.piecesLabel')}
                {' · '}{money(job.driverPayoutCents)} · {job.deliveredAt ? date(job.deliveredAt) : ''}
              </p>
            ))}
          </section>
        )}
      </div>
    </PageShell>
  );
}
