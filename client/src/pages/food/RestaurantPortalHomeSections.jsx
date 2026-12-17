// Portal Phase 0 staff-home composition, read-only leg: my open tasks
// and restaurant announcements under the clock card, reusing the
// existing scoped endpoints (crew/tasks?mine=1, announcements).
// Completion and acknowledgement stay in their existing surfaces until
// Phase 4; nothing here writes. Each section loads independently
// (allSettled): a failed section shows its own error with retry, an
// empty section hides, and lists carry honest counts with show-all
// instead of silent truncation.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { formatInTimeZone } from './RestaurantEmployeePortalShared';

const PAGE_SIZE = 5;

function Section({ title, count, state, onRetry, children }) {
  const { t } = useTranslation();
  if (state === 'ready' && count === 0) return null;
  return (
    <section className="ep-section ep-home-section" aria-label={title}>
      <h2>{title}{state === 'ready' ? ` (${count})` : ''}</h2>
      {state === 'loading' && <p className="ep-empty" role="status">{t('food.common.loading')}</p>}
      {state === 'error' && (
        <p className="ep-empty" role="alert">
          {t('food.employeePortal.home.loadError')}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={onRetry}>
            {t('food.common.retry')}
          </button>
        </p>
      )}
      {state === 'ready' && children}
    </section>
  );
}

export default function RestaurantPortalHomeSections({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const timeZone = restaurant?.timezone || null;
  const [tasks, setTasks] = useState([]);
  const [tasksState, setTasksState] = useState('loading');
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [announcements, setAnnouncements] = useState([]);
  const [annState, setAnnState] = useState('loading');
  const [showAllAnn, setShowAllAnn] = useState(false);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setTasksState('loading');
    setAnnState('loading');
    const [taskResult, annResult] = await Promise.allSettled([
      api.get(`/restaurants/${restaurantId}/crew/tasks`, { params: { mine: '1' } }),
      api.get(`/restaurants/${restaurantId}/announcements`),
    ]);
    if (taskResult.status === 'fulfilled') {
      const rows = Array.isArray(taskResult.value.data?.tasks) ? taskResult.value.data.tasks : [];
      setTasks(rows.filter((task) => !['completed', 'cancelled'].includes(task.status)));
      setTasksState('ready');
    } else {
      setTasksState('error');
    }
    if (annResult.status === 'fulfilled') {
      setAnnouncements(Array.isArray(annResult.value.data?.announcements)
        ? annResult.value.data.announcements : []);
      setAnnState('ready');
    } else {
      setAnnState('error');
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  const fmtDay = (value) => formatInTimeZone(value, i18n.language, timeZone, {
    month: 'short', day: 'numeric',
  });
  const visibleTasks = showAllTasks ? tasks : tasks.slice(0, PAGE_SIZE);
  const visibleAnn = showAllAnn ? announcements : announcements.slice(0, PAGE_SIZE);

  return (
    <>
      <Section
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
              </span>
            </li>
          ))}
        </ul>
        {tasks.length > PAGE_SIZE && (
          <div>
            <button
              type="button"
              className="fd-btn fd-btn-sm fd-btn-secondary"
              onClick={() => setShowAllTasks((value) => !value)}
            >
              {showAllTasks
                ? t('food.employeePortal.shared.showFewer')
                : t('food.employeePortal.shared.showAll', { count: tasks.length })}
            </button>
          </div>
        )}
      </Section>
      <Section
        title={t('food.employeePortal.home.announcementsTitle')}
        count={announcements.length}
        state={annState}
        onRetry={load}
      >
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
            </li>
          ))}
        </ul>
        {announcements.length > PAGE_SIZE && (
          <div>
            <button
              type="button"
              className="fd-btn fd-btn-sm fd-btn-secondary"
              onClick={() => setShowAllAnn((value) => !value)}
            >
              {showAllAnn
                ? t('food.employeePortal.shared.showFewer')
                : t('food.employeePortal.shared.showAll', { count: announcements.length })}
            </button>
          </div>
        )}
      </Section>
    </>
  );
}
