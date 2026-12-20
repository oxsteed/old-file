/**
 * LearnCohortsAdmin.jsx
 * Admin management for learner cohorts: create cohorts, run the
 * group schedule, mark attendance, post announcements, and read
 * the completion roster.
 * Route: /admin/learn/cohorts
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Trash2, Plus } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';

const ATTENDANCE_OPTIONS = ['present', 'late', 'absent', 'excused'];

export default function LearnCohortsAdmin() {
  const { t } = useTranslation();
  const [cohorts, setCohorts] = useState([]);
  const [programs, setPrograms] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [programId, setProgramId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [capacity, setCapacity] = useState(10);
  const [formError, setFormError] = useState('');
  const [formOk, setFormOk] = useState('');
  const [saving, setSaving] = useState(false);
  const [enrollments, setEnrollments] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [announcements, setAnnouncements] = useState([]);
  const [roster, setRoster] = useState([]);
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const [sessionTitle, setSessionTitle] = useState('');
  const [sessionAt, setSessionAt] = useState('');
  const [sessionDuration, setSessionDuration] = useState(60);
  const [sessionMode, setSessionMode] = useState('online');
  const [sessionLocation, setSessionLocation] = useState('');
  const [sessionFacilitator, setSessionFacilitator] = useState('');
  const [sessionBusy, setSessionBusy] = useState(null);
  const [cancelReasons, setCancelReasons] = useState({});
  const [attendanceSessionId, setAttendanceSessionId] = useState('');
  const [attendanceRows, setAttendanceRows] = useState([]);
  const [attendanceMarks, setAttendanceMarks] = useState({});
  const [attendanceBusy, setAttendanceBusy] = useState(false);
  const [attendanceErrors, setAttendanceErrors] = useState([]);
  const [announcementTitle, setAnnouncementTitle] = useState('');
  const [announcementBody, setAnnouncementBody] = useState('');
  const [announcementBusy, setAnnouncementBusy] = useState(false);
  const [announcementResult, setAnnouncementResult] = useState('');

  const { data: cohortsData, error: cohortsError, loading: cohortsLoading, reload: reloadCohorts } =
    useAbortableFetch(async (signal) => {
      const { data } = await adminApi.get('/learn/admin/cohorts', { signal });
      return { cohorts: data.cohorts ?? [] };
    }, []);

  const { data: programsData } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/learn/programs', { signal });
    return { programs: data.programs ?? [] };
  }, []);

  useEffect(() => {
    if (cohortsData) setCohorts(cohortsData.cohorts);
  }, [cohortsData]);

  useEffect(() => {
    if (programsData) setPrograms(programsData.programs);
  }, [programsData]);

  const loadDetail = async (cohortId) => {
    setDetailLoading(true);
    setDetailError('');
    try {
      const [enrollmentsRes, sessionsRes, announcementsRes, rosterRes] = await Promise.all([
        adminApi.get(`/learn/admin/cohorts/${cohortId}/enrollments?status=all`),
        adminApi.get(`/learn/admin/cohorts/${cohortId}/sessions`),
        adminApi.get(`/learn/admin/cohorts/${cohortId}/announcements`),
        adminApi.get(`/learn/admin/cohorts/${cohortId}/roster`),
      ]);
      setEnrollments(enrollmentsRes.data?.enrollments ?? []);
      setSessions(sessionsRes.data?.sessions ?? []);
      setAnnouncements(announcementsRes.data?.announcements ?? []);
      setRoster(rosterRes.data?.roster ?? []);
      setAttendanceSessionId('');
      setAttendanceRows([]);
      setAttendanceMarks({});
      setAttendanceErrors([]);
    } catch {
      setDetailError(t('adminLearnCohorts.loadError'));
    } finally {
      setDetailLoading(false);
    }
  };

  const selectCohort = (cohortId) => {
    setSelectedId(cohortId);
    loadDetail(cohortId);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    setFormOk('');
    try {
      const { data } = await adminApi.post('/learn/admin/cohorts', {
        program_id: programId,
        name: name.trim(),
        description: description.trim() || null,
        starts_on: startsOn,
        ends_on: endsOn,
        capacity: Number(capacity),
      });
      setFormOk(t('adminLearnCohorts.created'));
      setName('');
      setDescription('');
      setStartsOn('');
      setEndsOn('');
      setCapacity(10);
      setProgramId('');
      reloadCohorts();
      if (data?.cohort?.id) selectCohort(data.cohort.id);
    } catch (err) {
      setFormError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handleStatus = async (cohortId, action) => {
    try {
      await adminApi.post(`/learn/admin/cohorts/${cohortId}/${action}`);
      reloadCohorts();
      loadDetail(cohortId);
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    }
  };

  const handleCreateSession = async (e) => {
    e.preventDefault();
    if (!selectedId) return;
    setSessionBusy('create');
    setDetailError('');
    try {
      await adminApi.post(`/learn/admin/cohorts/${selectedId}/sessions`, {
        title: sessionTitle.trim(),
        scheduled_at: new Date(sessionAt).toISOString(),
        duration_minutes: Number(sessionDuration),
        mode: sessionMode,
        location: sessionLocation.trim() || null,
        facilitator_id: sessionFacilitator.trim() || null,
      });
      setSessionTitle('');
      setSessionAt('');
      setSessionLocation('');
      setSessionFacilitator('');
      loadDetail(selectedId);
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    } finally {
      setSessionBusy(null);
    }
  };

  const handleSessionAction = async (sessionId, action) => {
    setSessionBusy(sessionId);
    setDetailError('');
    try {
      const body = action === 'cancel'
        ? { cancelled_reason: (cancelReasons[sessionId] || '').trim() }
        : {};
      await adminApi.post(`/learn/admin/cohorts/sessions/${sessionId}/${action}`, body);
      loadDetail(selectedId);
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    } finally {
      setSessionBusy(null);
    }
  };

  const loadAttendance = async (sessionId) => {
    setAttendanceSessionId(sessionId);
    setAttendanceBusy(true);
    setAttendanceErrors([]);
    try {
      const { data } = await adminApi.get(`/learn/admin/cohorts/sessions/${sessionId}/attendance`);
      setAttendanceRows(data?.attendance ?? []);
      const marks = {};
      for (const enrollment of enrollments.filter((e) => e.status === 'enrolled')) {
        const existing = (data?.attendance ?? []).find((a) => a.learnerId === enrollment.learnerId);
        marks[enrollment.learnerId] = existing ? existing.status : 'present';
      }
      setAttendanceMarks(marks);
    } catch {
      setDetailError(t('adminLearnCohorts.loadError'));
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleSaveAttendance = async () => {
    if (!attendanceSessionId) return;
    setAttendanceBusy(true);
    setDetailError('');
    try {
      const marks = enrollments.filter((e) => e.status === 'enrolled').map((enrollment) => ({
        learner_id: enrollment.learnerId,
        status: attendanceMarks[enrollment.learnerId] || 'present',
      }));
      const { data } = await adminApi.post(`/learn/admin/cohorts/sessions/${attendanceSessionId}/attendance`, { marks });
      setAttendanceRows(data?.attendance ?? []);
      // G16-B14: the batch commits the good marks and reports the bad
      // learners; surface each one inline instead of failing the save.
      setAttendanceErrors(data?.errors ?? []);
      setFormOk(t('adminLearnCohorts.attendanceSaved'));
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    } finally {
      setAttendanceBusy(false);
    }
  };

  const handleCreateAnnouncement = async (e) => {
    e.preventDefault();
    if (!selectedId) return;
    setAnnouncementBusy(true);
    setDetailError('');
    try {
      const { data } = await adminApi.post(`/learn/admin/cohorts/${selectedId}/announcements`, {
        title: announcementTitle.trim(),
        body: announcementBody.trim(),
      });
      const n = data?.notifications || data?.announcement?.notifications;
      if (n) {
        setAnnouncementResult(t('adminLearnCohorts.announcementResult', {
          sent: n.sent ?? 0, attempted: n.attempted ?? 0, failed: n.failed ?? 0,
        }) + (n.complete === false ? ` ${t('adminLearnCohorts.announcementPartial')}` : ''));
      }
      setAnnouncementTitle('');
      setAnnouncementBody('');
      loadDetail(selectedId);
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    } finally {
      setAnnouncementBusy(false);
    }
  };

  const handleDeleteAnnouncement = async (announcementId) => {
    try {
      await adminApi.delete(`/learn/admin/cohorts/${selectedId}/announcements/${announcementId}`);
      loadDetail(selectedId);
    } catch (err) {
      setDetailError(err?.response?.data?.error || t('adminLearnCohorts.saveError'));
    }
  };

  const selected = cohorts.find((c) => c.id === selectedId) || null;
  // G16-B16(i): the enrollments list shows withdrawn learners too;
  // attendance still marks only currently enrolled learners.
  const activeEnrollments = enrollments.filter((e) => e.status === 'enrolled');

  return (
    <div className="admin-page">
      <h1>{t('adminLearnCohorts.title')}</h1>
      <p>{t('adminLearnCohorts.subtitle')}</p>
      {cohortsError && <AdminErrorState error={cohortsError} onRetry={reloadCohorts} />}
      {detailError && <p className="admin-error">{detailError}</p>}
      {formOk && <p className="admin-ok">{formOk}</p>}

      <form onSubmit={handleCreate} className="admin-form">
        <h2>{t('adminLearnCohorts.createTitle')}</h2>
        <label>
          {t('adminLearnCohorts.programLabel')}
          <select value={programId} onChange={(e) => setProgramId(e.target.value)} required>
            <option value="">{t('adminLearnCohorts.programPlaceholder')}</option>
            {programs.map((p) => (
              <option key={p.id} value={p.id}>{p.slug} — {p.category}</option>
            ))}
          </select>
        </label>
        <label>
          {t('adminLearnCohorts.nameLabel')}
          <input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder={t('adminLearnCohorts.namePlaceholder')} required />
        </label>
        <label>
          {t('adminLearnCohorts.descriptionLabel')}
          <input value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} placeholder={t('adminLearnCohorts.descriptionPlaceholder')} />
        </label>
        <label>
          {t('adminLearnCohorts.startsLabel')}
          <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} required />
        </label>
        <label>
          {t('adminLearnCohorts.endsLabel')}
          <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} required />
        </label>
        <label>
          {t('adminLearnCohorts.capacityLabel')}
          <input type="number" min={1} max={1000} value={capacity} onChange={(e) => setCapacity(e.target.value)} required />
        </label>
        {formError && <p className="admin-error">{formError}</p>}
        <button type="submit" disabled={saving}>
          <Plus size={16} /> {t('adminLearnCohorts.createSubmit')}
        </button>
      </form>

      <h2>{t('adminLearnCohorts.cohortsTitle')}</h2>
      {cohortsLoading && <p>{t('common.loading')}</p>}
      {cohorts.length === 0 && !cohortsLoading && <p>{t('adminLearnCohorts.noCohorts')}</p>}
      <ul className="admin-list">
        {cohorts.map((cohort) => (
          <li key={cohort.id}>
            <button type="button" onClick={() => selectCohort(cohort.id)}>
              {cohort.name} — {cohort.programSlug} · {cohort.startsOn} → {cohort.endsOn} ·{' '}
              {t('adminLearnCohorts.enrolledLabel', { count: cohort.enrolledCount ?? 0, capacity: cohort.capacity })} ·{' '}
              {cohort.status === 'open' ? t('adminLearnCohorts.statusOpen') : t('adminLearnCohorts.statusClosed')}
            </button>
          </li>
        ))}
      </ul>

      {selected && (
        <div className="admin-detail">
          <h2>{selected.name}</h2>
          {detailLoading && <p>{t('common.loading')}</p>}
          <button type="button" onClick={() => handleStatus(selected.id, selected.status === 'open' ? 'close' : 'reopen')}>
            {selected.status === 'open' ? t('adminLearnCohorts.close') : t('adminLearnCohorts.reopen')}
          </button>
          <button type="button" onClick={() => loadDetail(selected.id)}>
            <RefreshCw size={16} /> {t('common.refresh')}
          </button>

          <h3>{t('adminLearnCohorts.enrollmentsTitle')}</h3>
          {enrollments.length === 0 && <p>{t('adminLearnCohorts.noEnrollments')}</p>}
          <ul className="admin-list">
            {enrollments.map((enrollment) => (
              <li key={enrollment.id}>
                {enrollment.learnerName} — {new Date(enrollment.enrolledAt).toLocaleDateString()} ·{' '}
                {t(`adminLearnCohorts.enrollmentStatus_${enrollment.status}`)}
                {enrollment.status === 'withdrawn' && enrollment.withdrawnAt
                  ? ` · ${t('adminLearnCohorts.withdrawnOn', { date: new Date(enrollment.withdrawnAt).toLocaleDateString() })}`
                  : ''}
              </li>
            ))}
          </ul>

          <h3>{t('adminLearnCohorts.sessionsTitle')}</h3>
          {sessions.length === 0 && <p>{t('adminLearnCohorts.noSessions')}</p>}
          <ul className="admin-list">
            {sessions.map((session) => (
              <li key={session.id}>
                <div>
                  {session.title} — {new Date(session.scheduledAt).toLocaleString()} · {session.durationMinutes} min · {session.mode} · {session.status}
                  {session.facilitatorName ? ` · ${session.facilitatorName}` : ''}
                  {session.recordedAfterSession ? ` · ${t('adminLearnCohorts.recordedAfterSession')}` : ''}
                </div>
                {session.status === 'scheduled' && (
                  <div>
                    <button type="button" disabled={sessionBusy === session.id} onClick={() => handleSessionAction(session.id, 'complete')}>
                      {t('adminLearnCohorts.completeSession')}
                    </button>
                    <input
                      value={cancelReasons[session.id] || ''}
                      maxLength={500}
                      onChange={(e) => setCancelReasons((prev) => ({ ...prev, [session.id]: e.target.value }))}
                      placeholder={t('adminLearnCohorts.cancelReasonPlaceholder')}
                    />
                    <button
                      type="button"
                      disabled={sessionBusy === session.id || !(cancelReasons[session.id] || '').trim()}
                      onClick={() => handleSessionAction(session.id, 'cancel')}
                    >
                      {t('adminLearnCohorts.cancelSession')}
                    </button>
                    <button type="button" onClick={() => loadAttendance(session.id)}>
                      {t('adminLearnCohorts.attendanceTitle')}
                    </button>
                  </div>
                )}
                {session.status === 'completed' && (
                  <button type="button" onClick={() => loadAttendance(session.id)}>
                    {t('adminLearnCohorts.attendanceTitle')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form onSubmit={handleCreateSession} className="admin-form">
            <h4>{t('adminLearnCohorts.createSessionTitle')}</h4>
            <label>
              {t('adminLearnCohorts.sessionTitleLabel')}
              <input value={sessionTitle} maxLength={200} onChange={(e) => setSessionTitle(e.target.value)} placeholder={t('adminLearnCohorts.sessionTitlePlaceholder')} required />
            </label>
            <label>
              {t('adminLearnCohorts.scheduledLabel')}
              <input type="datetime-local" value={sessionAt} onChange={(e) => setSessionAt(e.target.value)} required />
            </label>
            <label>
              {t('adminLearnCohorts.durationLabel')}
              <input type="number" min={15} max={240} value={sessionDuration} onChange={(e) => setSessionDuration(e.target.value)} required />
            </label>
            <label>
              {t('adminLearnCohorts.modeLabel')}
              <select value={sessionMode} onChange={(e) => setSessionMode(e.target.value)}>
                <option value="online">{t('adminLearnCohorts.modeOnline')}</option>
                <option value="in-person">{t('adminLearnCohorts.modeInPerson')}</option>
              </select>
            </label>
            <label>
              {t('adminLearnCohorts.locationLabel')}
              <input value={sessionLocation} maxLength={200} onChange={(e) => setSessionLocation(e.target.value)} placeholder={t('adminLearnCohorts.locationPlaceholder')} />
            </label>
            <label>
              {t('adminLearnCohorts.facilitatorLabel')}
              <input value={sessionFacilitator} onChange={(e) => setSessionFacilitator(e.target.value)} placeholder={t('adminLearnCohorts.facilitatorPlaceholder')} />
            </label>
            <button type="submit" disabled={sessionBusy === 'create'}>
              <Plus size={16} /> {t('adminLearnCohorts.createSession')}
            </button>
          </form>

          {attendanceSessionId && (
            <div>
              <h3>{t('adminLearnCohorts.attendanceTitle')}</h3>
              {attendanceBusy && <p>{t('common.loading')}</p>}
              {activeEnrollments.map((enrollment) => {
                const existing = attendanceRows.find((a) => a.learnerId === enrollment.learnerId);
                return (
                  <label key={enrollment.id}>
                    {enrollment.learnerName}
                    {existing ? ` — ${t(`adminLearnCohorts.attendanceStatus_${existing.status}`)}` : ''}
                    <select
                      value={attendanceMarks[enrollment.learnerId] || 'present'}
                      onChange={(e) => setAttendanceMarks((prev) => ({ ...prev, [enrollment.learnerId]: e.target.value }))}
                    >
                      {ATTENDANCE_OPTIONS.map((option) => (
                        <option key={option} value={option}>{t(`adminLearnCohorts.attendanceStatus_${option}`)}</option>
                      ))}
                    </select>
                  </label>
                );
              })}
              <button type="button" disabled={attendanceBusy} onClick={handleSaveAttendance}>
                {t('adminLearnCohorts.markAttendance')}
              </button>
              {attendanceErrors.length > 0 && (
                <ul className="admin-list">
                  {attendanceErrors.map((err) => {
                    const enrollment = enrollments.find((e) => e.learnerId === err.learnerId);
                    return (
                      <li key={err.learnerId}>
                        {enrollment?.learnerName || err.learnerId} — {t(`adminLearnCohorts.attendanceError_${err.code}`)}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          <h3>{t('adminLearnCohorts.announcementsTitle')}</h3>
          {announcements.length === 0 && <p>{t('adminLearnCohorts.noAnnouncements')}</p>}
          <ul className="admin-list">
            {announcements.map((announcement) => (
              <li key={announcement.id}>
                <div>{announcement.title} — {announcement.body}</div>
                <button type="button" onClick={() => handleDeleteAnnouncement(announcement.id)}>
                  <Trash2 size={16} /> {t('adminLearnCohorts.deleteAnnouncement')}
                </button>
              </li>
            ))}
          </ul>
          <form onSubmit={handleCreateAnnouncement} className="admin-form">
            <label>
              {t('adminLearnCohorts.announcementTitleLabel')}
              <input value={announcementTitle} maxLength={200} onChange={(e) => setAnnouncementTitle(e.target.value)} placeholder={t('adminLearnCohorts.announcementTitlePlaceholder')} required />
            </label>
            <label>
              {t('adminLearnCohorts.announcementBodyLabel')}
              <textarea value={announcementBody} maxLength={5000} onChange={(e) => setAnnouncementBody(e.target.value)} placeholder={t('adminLearnCohorts.announcementBodyPlaceholder')} required />
            </label>
            {announcementResult && <p role="status">{announcementResult}</p>}
            <button type="submit" disabled={announcementBusy}>
              <Plus size={16} /> {t('adminLearnCohorts.createAnnouncement')}
            </button>
          </form>

          <h3>{t('adminLearnCohorts.rosterTitle')}</h3>
          {roster.length === 0 && <p>{t('adminLearnCohorts.noRoster')}</p>}
          <ul className="admin-list">
            {roster.map((row) => (
              <li key={row.learnerId}>
                {row.learnerName} — {t('adminLearnCohorts.rosterGuides', { done: row.guidesCompleted, total: row.guidesTotal })} ·{' '}
                {t('adminLearnCohorts.rosterSkills', { count: row.verifiedSkills })} ·{' '}
                {row.attendance.rate === null
                  ? t('adminLearnCohorts.rosterAttendanceNone')
                  : t('adminLearnCohorts.rosterAttendance', { rate: row.attendance.rate, sessions: row.attendance.sessionsTaken })} ·{' '}
                {row.completed ? t('adminLearnCohorts.rosterCompleted') : t('adminLearnCohorts.rosterInProgress')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
