// Portal Phase 4 shift execution home (D-2389..D-2392): the My shift
// tab composes the existing execution surfaces by selected store:
//   - my crew tasks, actionable (start / submit / complete, photo proof
//     with retry that keeps the chosen file), store-filtered server-side
//   - announcements with acknowledgement
//   - checklists to run, my training (expiry visible), SOPs read-only:
//     the existing staff-mode panels, empty sections hide
//   - log book handoff: read the store's notes, leave one for the next
//     shift; clock-out prompts for it here and never blocks on it
//   - safety report: file a hazard/incident for the selected store,
//     see only my own reports (server restricts the list, D-2390),
//     manager notified by the existing incident path
//   - manager verification: owner/manager sees tasks awaiting approval
//     at the selected store and approves or sends back (server enforces)
// Each section loads independently (allSettled): a failed section shows
// its own error with retry, an empty data section hides, forms clear
// only on success, and lists carry honest counts with show-all.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCheck, Megaphone, BookOpen, GraduationCap, ShieldAlert, CheckSquare } from 'lucide-react';
import api from '../../api/axios';
import { ChecklistsPanel, SopsPanel } from './RestaurantOpsPanels';
import { TrainingPanel } from './RestaurantTrainingPanels';
import { formatInTimeZone } from './RestaurantEmployeePortalShared';

const PAGE_SIZE = 5;

function Section({ title, count, state, onRetry, children, icon: Icon, always = false }) {
  const { t } = useTranslation();
  if (!always && state === 'ready' && count === 0) return null;
  return (
    <section className="ep-section ep-home-section" aria-label={title}>
      <h2 className="ep-home-heading">{Icon && <Icon size={21} aria-hidden="true" />}{title}{state === 'ready' && count != null ? ` (${count})` : ''}</h2>
      {state === 'loading' && <p className="ep-empty" role="status">{t('food.common.loading')}</p>}
      {state === 'error' && (
        <p className="ep-empty" role="alert">
          {t('food.employeePortal.home.loadError')}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={onRetry}>
            {t('food.common.retry')}
          </button>
        </p>
      )}
      {(state === 'ready' || always) && children}
    </section>
  );
}

function ShowAll({ total, expanded, onToggle }) {
  const { t } = useTranslation();
  if (total <= PAGE_SIZE) return null;
  return (
    <div>
      <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={onToggle}>
        {expanded
          ? t('food.employeePortal.shared.showFewer')
          : t('food.employeePortal.shared.showAll', { count: total })}
      </button>
    </div>
  );
}

export default function RestaurantPortalHomeSections({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const locationId = restaurant?.selected_location_id ?? null;
  const timeZone = restaurant?.timezone || null;
  const isManager = ['owner', 'manager'].includes(restaurant?.employee?.role);

  const [tasks, setTasks] = useState([]);
  const [tasksState, setTasksState] = useState('loading');
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState(null);
  const [proofFileByTask, setProofFileByTask] = useState({});
  const [proofErrorTaskId, setProofErrorTaskId] = useState(null);
  const [taskError, setTaskError] = useState(false);

  const [reviewTasks, setReviewTasks] = useState([]);
  const [reviewState, setReviewState] = useState('loading');

  const [announcements, setAnnouncements] = useState([]);
  const [annState, setAnnState] = useState('loading');
  const [showAllAnn, setShowAllAnn] = useState(false);

  const [logEntries, setLogEntries] = useState([]);
  const [logState, setLogState] = useState('loading');
  const [logBody, setLogBody] = useState('');
  const [logBusy, setLogBusy] = useState(false);
  const [logError, setLogError] = useState(false);

  const [incidents, setIncidents] = useState([]);
  const [incidentState, setIncidentState] = useState('loading');
  const [safetyTitle, setSafetyTitle] = useState('');
  const [safetyDetail, setSafetyDetail] = useState('');
  const [safetyUrgency, setSafetyUrgency] = useState('Medium');
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [safetyError, setSafetyError] = useState(false);
  const [safetySent, setSafetySent] = useState(false);

  const [panelCounts, setPanelCounts] = useState({});

  const storeParams = locationId ? { location_id: locationId } : {};

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setTasksState('loading');
    setAnnState('loading');
    setLogState('loading');
    setIncidentState('loading');
    if (isManager) setReviewState('loading');
    const [taskResult, annResult, logResult, incidentResult, reviewResult] = await Promise.allSettled([
      api.get(`/restaurants/${restaurantId}/crew/tasks`, { params: { mine: '1', ...storeParams } }),
      api.get(`/restaurants/${restaurantId}/announcements`),
      api.get(`/restaurants/${restaurantId}/logbook`, { params: storeParams }),
      api.get(`/restaurants/${restaurantId}/shift/incidents`, { params: { mine: '1' } }),
      isManager
        ? api.get(`/restaurants/${restaurantId}/crew/tasks`, { params: { status: 'needs_approval', ...storeParams } })
        : Promise.resolve(null),
    ]);
    if (taskResult.status === 'fulfilled') {
      const rows = Array.isArray(taskResult.value.data?.tasks) ? taskResult.value.data.tasks : [];
      setTasks(rows.filter((task) => !['completed', 'cancelled'].includes(task.status)));
      setTasksState('ready');
    } else setTasksState('error');
    if (annResult.status === 'fulfilled') {
      setAnnouncements(Array.isArray(annResult.value.data?.announcements)
        ? annResult.value.data.announcements : []);
      setAnnState('ready');
    } else setAnnState('error');
    if (logResult.status === 'fulfilled') {
      setLogEntries(Array.isArray(logResult.value.data?.entries) ? logResult.value.data.entries : []);
      setLogState('ready');
    } else setLogState('error');
    if (incidentResult.status === 'fulfilled') {
      const rows = Array.isArray(incidentResult.value.data?.incidents)
        ? incidentResult.value.data.incidents : [];
      setIncidents(rows.filter((row) => row.category === 'safety'));
      setIncidentState('ready');
    } else setIncidentState('error');
    if (isManager) {
      if (reviewResult.status === 'fulfilled' && reviewResult.value) {
        setReviewTasks(Array.isArray(reviewResult.value.data?.tasks) ? reviewResult.value.data.tasks : []);
        setReviewState('ready');
      } else setReviewState('error');
    }
    // storeParams is derived from locationId; listing it would reload
    // on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, locationId, isManager]);

  useEffect(() => { load(); }, [load]);

  const fmtDay = (value) => formatInTimeZone(value, i18n.language, timeZone, {
    month: 'short', day: 'numeric',
  });
  const fmtDateTime = (value) => formatInTimeZone(value, i18n.language, timeZone, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });

  const setTaskStatus = async (task, status) => {
    setBusyTaskId(task.id);
    setTaskError(false);
    try {
      const res = await api.patch(`/restaurants/${restaurantId}/crew/tasks/${task.id}`, { status });
      const updated = res.data?.task;
      setTasks((prev) => prev
        .map((row) => (row.id === task.id ? (updated || { ...row, status }) : row))
        .filter((row) => !['completed', 'cancelled'].includes(row.status)));
    } catch {
      setTaskError(true);
    } finally {
      setBusyTaskId(null);
    }
  };

  // Photo proof: a failed upload keeps the chosen file and offers
  // retry; the task never advances without the proof the server wants.
  const uploadProof = async (task) => {
    const file = proofFileByTask[task.id];
    if (!file) return;
    setBusyTaskId(task.id);
    setProofErrorTaskId(null);
    try {
      const form = new FormData();
      form.append('file', file);
      await api.post(`/restaurants/${restaurantId}/crew/tasks/${task.id}/proofs/upload`, form);
      setProofFileByTask((prev) => ({ ...prev, [task.id]: null }));
      setTasks((prev) => prev.map((row) => (row.id === task.id ? { ...row, proof_uploaded: true } : row)));
    } catch {
      setProofErrorTaskId(task.id);
    } finally {
      setBusyTaskId(null);
    }
  };

  const reviewTask = async (task, approved) => {
    setBusyTaskId(task.id);
    setTaskError(false);
    try {
      await api.post(`/restaurants/${restaurantId}/crew/tasks/${task.id}/review`, { approved });
      setReviewTasks((prev) => prev.filter((row) => row.id !== task.id));
    } catch {
      setTaskError(true);
    } finally {
      setBusyTaskId(null);
    }
  };

  const acknowledge = async (announcement) => {
    try {
      await api.post(`/restaurants/${restaurantId}/announcements/${announcement.id}/acknowledge`);
      setAnnouncements((prev) => prev.map((row) => (row.id === announcement.id
        ? { ...row, acknowledged_by_me: true } : row)));
    } catch {
      setTaskError(true);
    }
  };

  const submitHandoff = async (event) => {
    event.preventDefault();
    if (!logBody.trim()) return;
    setLogBusy(true);
    setLogError(false);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/logbook`, {
        body: logBody.trim(),
        ...(locationId ? { location_id: locationId } : {}),
      });
      if (res.data?.entry) setLogEntries((prev) => [res.data.entry, ...prev]);
      setLogBody('');
    } catch {
      // Form keeps its text on failure; nothing is silently lost.
      setLogError(true);
    } finally {
      setLogBusy(false);
    }
  };

  const submitSafety = async (event) => {
    event.preventDefault();
    if (!safetyTitle.trim() || !locationId) return;
    setSafetyBusy(true);
    setSafetyError(false);
    setSafetySent(false);
    try {
      const res = await api.post(`/restaurants/${restaurantId}/shift/incidents`, {
        category: 'safety',
        title: safetyTitle.trim(),
        detail: safetyDetail.trim(),
        urgency: safetyUrgency,
        location_id: locationId,
      });
      if (res.data?.id) setIncidents((prev) => [res.data, ...prev]);
      setSafetyTitle('');
      setSafetyDetail('');
      setSafetySent(true);
    } catch {
      setSafetyError(true);
    } finally {
      setSafetyBusy(false);
    }
  };

  const visibleTasks = showAllTasks ? tasks : tasks.slice(0, PAGE_SIZE);
  const visibleAnn = showAllAnn ? announcements : announcements.slice(0, PAGE_SIZE);
  const unackedCount = announcements.filter((row) => !row.acknowledged_by_me).length;

  const panelSection = (key, title, count, node) => (
    <section
      className="ep-section ep-home-section ep-home-panel"
      aria-label={title}
      hidden={count === 0}
    >
      <h2 className="ep-home-heading">{key === 'checklists' ? <ClipboardCheck size={21} aria-hidden="true" /> : key === 'training' ? <GraduationCap size={21} aria-hidden="true" /> : <BookOpen size={21} aria-hidden="true" />}{title}</h2>
      {node}
    </section>
  );

  return (
    <>
      {taskError && (
        <p className="ep-empty" role="alert">{t('food.employeePortal.home.actionError')}</p>
      )}
      <Section
        icon={ClipboardCheck}
        title={t('food.employeePortal.home.tasksTitle')}
        count={tasks.length}
        state={tasksState}
        onRetry={load}
      >
        <ul className="ep-list">
          {visibleTasks.map((task) => (
            <li key={task.id} className="ep-list-row">
              <span>
                <strong>{task.title}</strong>
                {task.detail ? <span className="ep-note"> · {task.detail}</span> : null}
                {task.due_at ? (
                  <span className="ep-note"> · {t('food.employeePortal.home.due', { date: fmtDay(task.due_at) })}</span>
                ) : null}
                {task.requires_photo ? (
                  <span className="ep-note"> · {t('food.myShift.photoProof')}</span>
                ) : null}
                {task.status === 'needs_approval' ? (
                  <span className="ep-status ep-status-pending">{t('food.myShift.waitingApproval')}</span>
                ) : null}
              </span>
              {task.requires_photo && task.status !== 'needs_approval' && !task.proof_uploaded && (
                <span>
                  <label className="ep-field">
                    <span>{t('food.myShift.addProof')}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(event) => {
                        const file = event.target.files?.[0] || null;
                        setProofFileByTask((prev) => ({ ...prev, [task.id]: file }));
                        setProofErrorTaskId(null);
                      }}
                    />
                  </label>
                  {proofFileByTask[task.id] && (
                    <button
                      type="button"
                      className="fd-btn fd-btn-sm fd-btn-secondary"
                      disabled={busyTaskId === task.id}
                      onClick={() => uploadProof(task)}
                    >
                      {proofErrorTaskId === task.id
                        ? t('food.employeePortal.home.proofRetry')
                        : t('food.employeePortal.home.proofUpload')}
                    </button>
                  )}
                  {proofErrorTaskId === task.id && (
                    <span role="alert">{t('food.employeePortal.home.proofError')}</span>
                  )}
                </span>
              )}
              {task.status === 'not_started' && (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busyTaskId === task.id}
                  onClick={() => setTaskStatus(task, 'in_progress')}
                >
                  {t('food.myShift.startTask')}
                </button>
              )}
              {task.status === 'in_progress' && (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busyTaskId === task.id}
                  onClick={() => setTaskStatus(task, task.requires_approval ? 'needs_approval' : 'completed')}
                >
                  {task.requires_approval
                    ? t('food.myShift.submitForApproval')
                    : t('food.myShift.completeTask')}
                </button>
              )}
            </li>
          ))}
        </ul>
        <ShowAll total={tasks.length} expanded={showAllTasks} onToggle={() => setShowAllTasks((v) => !v)} />
      </Section>

      {isManager && (
        <Section
          icon={CheckSquare}
          title={t('food.employeePortal.home.reviewTitle')}
          count={reviewTasks.length}
          state={reviewState}
          onRetry={load}
        >
          <ul className="ep-list">
            {reviewTasks.map((task) => (
              <li key={task.id} className="ep-list-row">
                <span>
                  <strong>{task.title}</strong>
                  {task.detail ? <span className="ep-note"> · {task.detail}</span> : null}
                </span>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busyTaskId === task.id}
                  onClick={() => reviewTask(task, true)}
                >
                  {t('food.employeePortal.home.reviewApprove')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busyTaskId === task.id}
                  onClick={() => reviewTask(task, false)}
                >
                  {t('food.employeePortal.home.reviewSendBack')}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section
        icon={Megaphone}
        title={t('food.employeePortal.home.announcementsTitle')}
        count={announcements.length}
        state={annState}
        onRetry={load}
      >
        {unackedCount > 0 && (
          <p className="ep-note">{t('food.employeePortal.home.unacknowledged', { count: unackedCount })}</p>
        )}
        <ul className="ep-list">
          {visibleAnn.map((announcement) => (
            <li key={announcement.id} className="ep-list-row">
              <span>
                <strong>{announcement.title}</strong>
                {announcement.body ? <span className="ep-note"> · {announcement.body}</span> : null}
                {announcement.created_at ? (
                  <span className="ep-note"> · {fmtDay(announcement.created_at)}</span>
                ) : null}
                {announcement.acknowledged_by_me ? (
                  <span className="ep-status ep-status-confirmed">{t('food.employeePortal.home.acknowledged')}</span>
                ) : null}
              </span>
              {!announcement.acknowledged_by_me && (
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  onClick={() => acknowledge(announcement)}
                >
                  {t('food.myShift.acknowledge')}
                </button>
              )}
            </li>
          ))}
        </ul>
        <ShowAll total={announcements.length} expanded={showAllAnn} onToggle={() => setShowAllAnn((v) => !v)} />
      </Section>

      {panelSection('checklists', t('food.myShift.checklists'), panelCounts.checklists,
        <ChecklistsPanel
          t={t}
          restaurant={restaurant}
          bare
          staffMode
          onStats={(stats) => setPanelCounts((prev) => (
            prev.checklists === stats.checklists ? prev : { ...prev, checklists: stats.checklists }
          ))}
        />)}
      {panelSection('training', t('food.myShift.training'), panelCounts.training,
        <TrainingPanel
          t={t}
          restaurant={restaurant}
          bare
          isManager={false}
          onStats={(stats) => setPanelCounts((prev) => (
            prev.training === stats.trainingAssigned ? prev : { ...prev, training: stats.trainingAssigned }
          ))}
        />)}
      {panelSection('sops', t('food.myShift.sops'), panelCounts.sops,
        <SopsPanel
          t={t}
          restaurant={restaurant}
          bare
          staffMode
          onStats={(stats) => setPanelCounts((prev) => (
            prev.sops === stats.sops ? prev : { ...prev, sops: stats.sops }
          ))}
        />)}

      <Section
        title={t('food.employeePortal.home.handoffTitle')}
        count={logState === 'ready' ? logEntries.length : null}
        state={logState}
        onRetry={load}
        always
      >
        <p className="ep-note">{t('food.employeePortal.home.handoffNote')}</p>
        {logEntries.length > 0 && (
          <ul className="ep-list">
            {logEntries.slice(0, PAGE_SIZE).map((entry) => (
              <li key={entry.id} className="ep-list-row">
                <span>
                  {entry.body}
                  <span className="ep-note">
                    {' · '}
                    {[entry.author_first_name, entry.author_last_name].filter(Boolean).join(' ')}
                    {entry.created_at ? ` · ${fmtDateTime(entry.created_at)}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <form className="ep-form" onSubmit={submitHandoff}>
          <label className="ep-field">
            <span>{t('food.myShift.logbookLabel')}</span>
            <textarea
              rows={3}
              maxLength={4000}
              value={logBody}
              placeholder={t('food.myShift.logbookPlaceholder')}
              onChange={(event) => setLogBody(event.target.value)}
            />
          </label>
          {logError && <p role="alert">{t('food.employeePortal.home.actionError')}</p>}
          <div>
            <button type="submit" className="fd-btn fd-btn-sm" disabled={logBusy || !logBody.trim()}>
              {t('food.employeePortal.home.handoffSubmit')}
            </button>
          </div>
        </form>
      </Section>

      <Section
        icon={ShieldAlert}
        title={t('food.employeePortal.home.safetyTitle')}
        count={incidentState === 'ready' ? incidents.length : null}
        state={incidentState}
        onRetry={load}
        always
      >
        <p className="ep-note">{t('food.employeePortal.home.safetyNote')}</p>
        {incidents.length > 0 && (
          <ul className="ep-list">
            {incidents.slice(0, PAGE_SIZE).map((incident) => (
              <li key={incident.id} className="ep-list-row">
                <span>
                  <strong>{incident.title}</strong>
                  <span className="ep-note">
                    {' · '}{t(`food.employeePortal.home.safetyStatus.${incident.status === 'resolved' ? 'resolved' : incident.status === 'in_progress' ? 'in_progress' : 'open'}`)}
                    {incident.created_at ? ` · ${fmtDay(incident.created_at)}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <form className="ep-form" onSubmit={submitSafety}>
          <label className="ep-field">
            <span>{t('food.employeePortal.home.safetyTitleLabel')}</span>
            <input
              maxLength={160}
              value={safetyTitle}
              onChange={(event) => setSafetyTitle(event.target.value)}
            />
          </label>
          <label className="ep-field">
            <span>{t('food.employeePortal.home.safetyDetailLabel')}</span>
            <textarea
              rows={3}
              maxLength={4000}
              value={safetyDetail}
              onChange={(event) => setSafetyDetail(event.target.value)}
            />
          </label>
          <label className="ep-field">
            <span>{t('food.employeePortal.home.safetyUrgencyLabel')}</span>
            <select value={safetyUrgency} onChange={(event) => setSafetyUrgency(event.target.value)}>
              <option value="Low">{t('food.employeePortal.home.safetyUrgency.low')}</option>
              <option value="Medium">{t('food.employeePortal.home.safetyUrgency.medium')}</option>
              <option value="High">{t('food.employeePortal.home.safetyUrgency.high')}</option>
            </select>
          </label>
          {safetyError && <p role="alert">{t('food.employeePortal.home.actionError')}</p>}
          {safetySent && <p role="status">{t('food.employeePortal.home.safetySent')}</p>}
          <div>
            <button
              type="submit"
              className="fd-btn fd-btn-sm"
              disabled={safetyBusy || !safetyTitle.trim() || !locationId}
            >
              {t('food.employeePortal.home.safetySubmit')}
            </button>
          </div>
        </form>
      </Section>
    </>
  );
}
