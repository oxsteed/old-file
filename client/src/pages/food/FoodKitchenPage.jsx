// OxSteed Food kitchen display system. Staff update explicit order/item state;
// the backend remains authoritative and pushes PII-free refresh events to the
// queue board, POS, and customer tracking surfaces.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Inbox, ChefHat, ShieldCheck, CheckCircle2 } from 'lucide-react';
import {
  dropDisplayPairing,
  getRestaurantKitchenFeed,
  performRestaurantKitchenItemAction,
  performRestaurantKitchenCourseAction,
  performRestaurantKitchenOrderAction,
  readDisplayToken,
  updateFoodMenuItem,
  updateFoodOrderStatus,
} from '../../api/food';
import {
  enqueueKitchenAction,
  pendingKitchenActionCount,
  replayKitchenActions,
} from '../../api/kitchenOfflineQueue';
import { subscribeRestaurantDisplay } from '../../api/restaurantDisplaySocket';
import { FoodConnBadge, foodTicketUrgency } from './foodShared';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import DisplayFullscreenToggle from '../../components/DisplayFullscreenToggle';
import DisplayOfflineBanner from '../../components/DisplayOfflineBanner';
import DisplayInstallPrompt from '../../components/DisplayInstallPrompt';
import DisplayPairingCode from '../../components/DisplayPairingCode';
import { useFullscreen } from '../../hooks/useFullscreen';
import { useWakeLock } from '../../hooks/useWakeLock';
import { detectDisplayStandalone } from '../../utils/displayInstall';
import { useDisplayPoller } from '../../hooks/useDisplayPoller';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './DeviceServiceScreens.css';

const POLL_MS = 5000;
const FINISHED_ITEM_STATES = new Set(['ready', 'bumped', 'cancelled']);
const COURSE_HOLDABLE = new Set(['queued', 'preparing', 'delayed', 'problem']);
const KDS_A11Y_KEY = 'kds.a11y';

// KDS accessibility prefs (426-429) are per-device: a wall display's
// large-text / reduced-motion choice belongs to the device, not the
// account, so it lives in localStorage (D-252). Reduced motion
// defaults to the OS preference until the cook chooses otherwise.
function readKdsA11yPrefs() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(KDS_A11Y_KEY) || '{}') || {}; } catch { stored = {}; }
  return {
    largeText: stored.largeText === true,
    reducedMotion: typeof stored.reducedMotion === 'boolean'
      ? stored.reducedMotion
      : (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true),
  };
}

function operationId(prefix) {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `kitchen-${prefix}-${id}`;
}

function isNetworkError(error) {
  return !error?.response || error?.code === 'ERR_NETWORK';
}

export default function FoodKitchenPage() {
  const { restaurantId } = useParams();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const [orders, setOrders] = useState([]);
  const [tenant, setTenant] = useState(null);
  const [workflow, setWorkflow] = useState({ requireQualityCheck: true, handoffDisplaySeconds: 15 });
  const [error, setError] = useState(false);
  const [lastFeedAt, setLastFeedAt] = useState(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [busy, setBusy] = useState(new Set());
  const [pendingOffline, setPendingOffline] = useState(() => pendingKitchenActionCount(restaurantId));
  const [, setClockTick] = useState(0);
  const [a11y, setA11y] = useState(readKdsA11yPrefs);
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const rootRef = useRef(null);
  const clockRef = useRef(null);
  const { isFullscreen } = useFullscreen(rootRef);
  // Installed standalone apps (Add to Home Screen) never enter the
  // Fullscreen API state, so wake lock keys off that too.
  const [isStandalone] = useState(() =>
    detectDisplayStandalone({
      matchMedia: typeof window !== 'undefined' ? window.matchMedia?.bind(window) : undefined,
      standalone: typeof window !== 'undefined' ? window.navigator?.standalone : undefined,
    }),
  );
  useWakeLock(isFullscreen || isStandalone);

  useEffect(() => {
    try { localStorage.setItem(KDS_A11Y_KEY, JSON.stringify(a11y)); } catch { /* private mode: prefs stay in memory */ }
  }, [a11y]);

  const refreshPending = useCallback(() => {
    setPendingOffline(pendingKitchenActionCount(restaurantId));
  }, [restaurantId]);

  // Only a 401 that carries the device-token error code means the pairing
  // is dead (unpaired / revoked server-side): drop it so the pairing widget
  // reappears. Generic 401s from unrelated endpoints never drop the pairing,
  // and staff sessions are never touched.
  const dropStaleDevicePairing = useCallback((requestError) => {
    if (
      requestError?.response?.status === 401
      && requestError?.response?.data?.code === 'display_token_invalid'
      && !user
      && readDisplayToken(restaurantId)
    ) {
      dropDisplayPairing(restaurantId);
    }
  }, [user, restaurantId]);

  // Rejects on failure so the display poller can back off and retry. The
  // tickets already on screen stay rendered as the last-known state.
  const load = useCallback(() => {
    return getRestaurantKitchenFeed(restaurantId)
      .then((data) => {
        setOrders(data?.orders || []);
        setLastFeedAt(Date.now());
        if (data?.restaurant) setTenant(data.restaurant);
        setWorkflow(data?.workflow || { requireQualityCheck: true, handoffDisplaySeconds: 15 });
        setError(false);
        setOnline(true);
      })
      .catch((fetchError) => {
        setError(true);
        dropStaleDevicePairing(fetchError);
        throw fetchError;
      });
  }, [restaurantId, dropStaleDevicePairing]);

  // Steady poll while healthy, exponential backoff while failing. The
  // page keeps its own online/offline listeners (they also drive the
  // offline action queue replay), so the poller does not manage them.
  const { offline: feedOffline, retryNow } = useDisplayPoller(load, {
    intervalMs: POLL_MS,
    manageOnlineEvents: false,
  });

  const replay = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const result = await replayKitchenActions(restaurantId);
      refreshPending();
      if (result.replayed > 0) {
        toast.success(t('food.kds.syncedActions', { count: result.replayed }));
        await retryNow();
      }
    } catch {
      refreshPending();
      setError(true);
      toast.error(t('food.kds.replayUnavailable'));
    }
  }, [retryNow, refreshPending, restaurantId, t]);

  useEffect(() => {
    // Initial feed load runs through the poller (so failures back off);
    // queued offline actions replay right after it settles.
    retryNow().then(() => replay());
    clockRef.current = setInterval(() => setClockTick((n) => n + 1), 30000);
    // Live updates (instant) layered over the poll (fallback); routed through
    // the poller so a successful push refresh clears the offline state.
    const unsubscribe = subscribeRestaurantDisplay(restaurantId, () => retryNow());
    const handleOnline = () => {
      setOnline(true);
      replay();
    };
    const handleOffline = () => {
      setOnline(false);
      setError(true);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('oxsteed:kitchen-queue-changed', refreshPending);
    window.addEventListener('storage', refreshPending);
    return () => {
      clearInterval(clockRef.current);
      unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('oxsteed:kitchen-queue-changed', refreshPending);
      window.removeEventListener('storage', refreshPending);
    };
  }, [refreshPending, replay, retryNow, restaurantId]);

  const runMutation = async ({ key, queuedAction, request, successKey }) => {
    if (busy.has(key)) return;
    setBusy((current) => new Set(current).add(key));
    try {
      if (!navigator.onLine) {
        enqueueKitchenAction(queuedAction);
        toast(t('food.kds.savedOffline'));
        return;
      }
      try {
        await request();
        if (successKey) toast.success(t(successKey));
        // The mutation succeeded; a refresh failure must not surface as a
        // mutation error (the poller keeps retrying in the background).
        await load().catch(() => {});
      } catch (mutationError) {
        if (isNetworkError(mutationError)) {
          enqueueKitchenAction(queuedAction);
          setOnline(false);
          setError(true);
          toast(t('food.kds.savedOffline'));
          return;
        }
        dropStaleDevicePairing(mutationError);
        const message = mutationError?.response?.data?.error?.message;
        toast.error(message || t('food.merchant.statusError'));
      }
    } finally {
      setBusy((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      refreshPending();
    }
  };

  const performOrderAction = (order, action, { reason = null } = {}) => {
    const idempotencyKey = operationId(`order-${order.id}-${action}`);
    const payload = { action, reason, idempotencyKey };
    return runMutation({
      key: `order-${order.id}`,
      queuedAction: { id: idempotencyKey, type: 'order_action', restaurantId, entityId: order.id, payload },
      request: () => performRestaurantKitchenOrderAction(restaurantId, order.id, payload),
    });
  };

  const changeOrderStatus = (order, status, action, extra = {}) => {
    const idempotencyKey = operationId(`status-${order.id}-${status}`);
    const payload = { status, action, idempotencyKey, ...extra };
    return runMutation({
      key: `order-${order.id}`,
      queuedAction: { id: idempotencyKey, type: 'order_status', restaurantId, entityId: order.id, payload },
      request: () => updateFoodOrderStatus(restaurantId, order.id, status, payload),
      successKey: status === 'ready' ? 'food.kds.readyPublished' : null,
    });
  };

  const performItemAction = (order, item, action, reason = null) => {
    const idempotencyKey = operationId(`item-${item.id}-${action}`);
    const payload = { action, reason, stationLabel: item.stationLabel, idempotencyKey };
    return runMutation({
      key: `item-${item.id}`,
      queuedAction: { id: idempotencyKey, type: 'item_action', restaurantId, entityId: item.id, payload },
      request: () => performRestaurantKitchenItemAction(restaurantId, item.id, payload),
    });
  };

  // G8-27: quick-86 from the board where the kitchen works. Marks the
  // menu item sold out (same endpoint as the menu manager); restoring
  // availability stays in the menu manager / store override surface.
  const quick86 = (item) => {
    if (!item.menuItemId) return null;
    if (!window.confirm(t('food.kds.quick86Confirm', { item: item.itemName }))) return null;
    return runMutation({
      key: `item-${item.id}`,
      queuedAction: null,
      request: () => updateFoodMenuItem(restaurantId, item.menuItemId, { isAvailable: false }),
      successKey: 'food.kds.quick86Done',
    });
  };

  // Course-level coursing controls: hold parks every actionable item of the
  // course, fire releases the hold and prints a FIRE chit for the line.
  const performCourseAction = (order, courseNumber, action) => {
    const idempotencyKey = operationId(`course-${order.id}-${courseNumber}-${action}`);
    const payload = { action, idempotencyKey };
    return runMutation({
      key: `course-${order.id}-${courseNumber}`,
      queuedAction: { id: idempotencyKey, type: 'course_action', restaurantId, orderId: order.id, courseNumber, payload },
      request: () => performRestaurantKitchenCourseAction(restaurantId, order.id, courseNumber, payload),
      successKey: action === 'fire' ? 'food.kds.courseFired' : 'food.kds.courseHeld',
    });
  };

  const groupItemsByCourse = (items) => {
    const groups = new Map();
    for (const item of items) {
      const course = item.courseNumber || 1;
      if (!groups.has(course)) groups.set(course, []);
      groups.get(course).push(item);
    }
    return [...groups.entries()]
      .map(([course, courseItems]) => ({
        course,
        items: courseItems,
        holdable: courseItems.some((item) => COURSE_HOLDABLE.has(item.kitchenStatus || 'queued')),
        fireable: courseItems.some((item) => (item.kitchenStatus || 'queued') === 'held'),
      }))
      .sort((a, b) => a.course - b.course);
  };

  // G8-N4: pickup handoff needs the customer code unless already verified
  // in the shift panel. Cancelling the prompt aborts the handoff; a locked
  // code is reset by a manager in the shift panel, never bypassed here.
  const confirmHandoff = (order) => {
    if (order.fulfillment_type === 'pickup' && !order.pickup_code_verified_at) {
      const pickupCode = window.prompt(t('food.kds.pickupCodePrompt'));
      if (!pickupCode?.trim()) return null;
      return changeOrderStatus(order, 'completed', 'handoff', { pickup_code: pickupCode.trim() });
    }
    if (window.confirm(t('food.kds.handoffConfirm'))) return changeOrderStatus(order, 'completed', 'handoff');
    return null;
  };

  const askForReason = (translationKey) => {
    const value = window.prompt(t(translationKey));
    return value?.trim() || null;
  };

  const columns = [
    { key: 'new', icon: Inbox, title: t('food.kds.new'), match: (o) => ['received', 'accepted'].includes(o.status) },
    { key: 'preparing', icon: ChefHat, title: t('food.kds.preparing'), match: (o) => o.status === 'preparing' && o.kitchen_stage !== 'quality_check' },
    { key: 'quality', icon: ShieldCheck, title: t('food.kds.qualityCheck'), match: (o) => o.status === 'preparing' && o.kitchen_stage === 'quality_check' },
    { key: 'ready', icon: CheckCircle2, title: t('food.kds.ready'), match: (o) => o.status === 'ready' },
  ];

  // Keyboard ticket controls (427): J/K move between visible tickets in
  // column order, Enter advances ("bumps") the selected ticket one step,
  // R recalls its first recallable item. Enter/R do nothing until a
  // ticket is selected, so a stray keypress never moves an order. The
  // actions live in refs so the once-bound listener always calls the
  // latest render's callbacks (which close over live busy/load state).
  const visibleOrders = columns.flatMap((column) => orders.filter(column.match));
  const visibleOrdersRef = useRef([]);
  const selectedOrderIdRef = useRef(null);
  const bumpRef = useRef(null);
  const recallRef = useRef(null);
  visibleOrdersRef.current = visibleOrders;
  selectedOrderIdRef.current = selectedOrderId;
  const bumpSelectedOrder = (order) => {
    if (!order) return null;
    const items = order.items || [];
    const allItemsFinished = items.length === 0
      || items.every((item) => FINISHED_ITEM_STATES.has(item.kitchenStatus));
    if (order.status === 'received') return performOrderAction(order, 'acknowledge');
    if (order.status === 'accepted') return performOrderAction(order, 'start');
    if (order.status === 'preparing' && allItemsFinished && order.kitchen_stage === 'quality_check') return changeOrderStatus(order, 'ready', 'mark_ready');
    if (order.status === 'preparing' && allItemsFinished && !workflow.requireQualityCheck) return changeOrderStatus(order, 'ready', 'mark_ready');
    if (order.status === 'preparing' && allItemsFinished) return performOrderAction(order, 'ready_for_check');
    if (order.status === 'ready' && order.fulfillment_type !== 'delivery') {
      return confirmHandoff(order);
    }
    return null;
  };
  const recallSelectedOrder = (order) => {
    if (!order || order.status === 'ready') return null;
    const item = (order.items || []).find((i) => ['ready', 'bumped'].includes(i.kitchenStatus));
    if (!item) return null;
    return performItemAction(order, item, 'recall');
  };
  bumpRef.current = bumpSelectedOrder;
  recallRef.current = recallSelectedOrder;
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable || event.target?.closest?.('button, a, summary')) return;
      const key = event.key;
      if (key !== 'j' && key !== 'J' && key !== 'k' && key !== 'K' && key !== 'Enter' && key !== 'r' && key !== 'R') return;
      const list = visibleOrdersRef.current;
      if (!list.length) return;
      event.preventDefault();
      const idx = list.findIndex((o) => o.id === selectedOrderIdRef.current);
      if (key === 'j' || key === 'J') {
        setSelectedOrderId((list[Math.min(idx + 1, list.length - 1)] || list[0]).id);
        return;
      }
      if (key === 'k' || key === 'K') {
        setSelectedOrderId((list[Math.max(idx - 1, 0)] || list[0]).id);
        return;
      }
      if (idx === -1) return; // Enter/R need a selected ticket
      const selected = list[idx];
      if (key === 'Enter') bumpRef.current?.(selected);
      if (key === 'r' || key === 'R') recallRef.current?.(selected);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className={`fd-screen ox-density-kiosk food-experience food-experience--device food-device-highcontrast fd-kds-experience${a11y.largeText ? ' fd-kds-large-text' : ''}${a11y.reducedMotion ? ' fd-kds-reduced-motion' : ''}`} ref={rootRef}>
      <DisplayOfflineBanner offline={feedOffline || error} />
      <div className="fd-screen-header food-device-masthead">
        <TenantIdentity
          name={tenant?.display_name}
          logoUrl={tenant?.logo_url}
          workspaceLabel={t('tenantIdentity.kitchen')}
          size="lg"
        />
        <span className="fd-kds-live">
          {lastFeedAt ? <FoodConnBadge ok={online && !error && !feedOffline} okLabel={t('food.merchantHome.shell.online')} badLabel={t('food.kds.reconnecting')} /> : <span role="status">{error ? t('food.kds.reconnecting') : t('food.common.loading')}</span>}
          {lastFeedAt && <span className="fd-kds-meta">{t('food.merchantHome.asOf', { time: new Date(lastFeedAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) })}</span>}
          <span className="fd-kds-meta">{t('food.kds.explicitHint')}</span>
        </span>
        <div className="fd-kds-a11y" role="group" aria-label={t('food.kds.a11y.title')}>
          <button type="button" aria-pressed={a11y.largeText} onClick={() => setA11y((p) => ({ ...p, largeText: !p.largeText }))} data-track="ui.c0077c088e.14">{t('food.kds.a11y.largeText')}</button>
          <button type="button" aria-pressed={a11y.reducedMotion} onClick={() => setA11y((p) => ({ ...p, reducedMotion: !p.reducedMotion }))} data-track="ui.c0077c088e.15">{t('food.kds.a11y.reducedMotion')}</button>
          <span className="fd-kds-meta">{t('food.kds.a11y.keyboardHint')}</span>
        </div>
        {pendingOffline > 0 && (
          <div className="fd-kds-sync-warning">
            {t('food.kds.pendingSync', { count: pendingOffline })}
            {!navigator.locks?.request && <span role="alert">{t('food.kds.replayUnavailable')}</span>}
            {online && <button type="button" disabled={!navigator.locks?.request} onClick={replay} data-track="ui.c0077c088e.1">{t('food.kds.syncNow')}</button>}
          </div>
        )}
      </div>
      {error && <p className="fd-kds-meta">{t('food.kds.reconnecting')}</p>}
      <div className="fd-kds-grid fd-kds-grid-lifecycle">
        {columns.map((column) => {
          const list = orders.filter(column.match);
          return (
            <section key={column.key} className="fd-kds-col" data-stage={column.key}>
              <h2 className="fd-kds-col-title"><column.icon size={26} aria-hidden="true" /><span>{column.title}</span><span className="fd-kds-column-count">{lastFeedAt ? list.length : '—'}</span></h2>
              {list.map((order) => {
                const urgency = order.status === 'ready'
                  ? { elapsedMin: null, color: null }
                  : foodTicketUrgency(order.preparation_started_at || order.created_at);
                const items = order.items || [];
                const allItemsFinished = items.length === 0
                  || items.every((item) => FINISHED_ITEM_STATES.has(item.kitchenStatus));
                const orderBusy = busy.has(`order-${order.id}`);
                return (
                  <article
                    key={order.id}
                    className={`fd-kds-card${selectedOrderId === order.id ? ' fd-kds-selected' : ''}`}
                    aria-current={selectedOrderId === order.id ? 'true' : undefined}
                    role="button"
                    tabIndex={0}
                    aria-label={`#${order.queue_number} ${column.title}`}
                    onClick={() => setSelectedOrderId(order.id)}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return;
                      if (event.key === ' ') {
                        event.preventDefault();
                        setSelectedOrderId(order.id);
                        return;
                      }
                      // Enter on an unselected ticket selects it; Enter on the
                      // selected ticket bubbles to the global handler, which bumps it.
                      if (event.key === 'Enter' && selectedOrderId !== order.id) {
                        event.preventDefault();
                        event.stopPropagation();
                        setSelectedOrderId(order.id);
                      }
                    }}
                    data-urgency={urgency.tier || 'ontime'} data-track="ui.c0077c088e.16"
                  >
                    <div className="fd-kds-status-row">
                      <span className="fd-kds-order-status">{column.title}</span>
                      {urgency.tier && urgency.tier !== 'ontime' && (
                        <span className={`fd-kds-urgency fd-kds-urgency-${urgency.tier}`}>{t(`food.kds.a11y.urgency.${urgency.tier}`)}</span>
                      )}
                    </div>
                    <div className="fd-kds-num">
                      <span>#{order.queue_number}</span>
                      {urgency.elapsedMin != null && <span className="fd-kds-timer">{urgency.elapsedMin}m</span>}
                    </div>
                    <div className="fd-kds-meta fd-kds-order-context">
                      {order.location_name ? `${order.location_name} · ` : ''}
                      {t(`food.fulfillment.${order.fulfillment_type}`)}
                      {order.table_label ? ` · ${order.table_label}` : ''}
                      {' · '}{new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                    <div className="fd-kds-items">
                      {groupItemsByCourse(items).map((group) => {
                        const courseBusy = busy.has(`course-${order.id}-${group.course}`);
                        return (
                          <div key={group.course} className="fd-kds-course">
                            <div className="fd-kds-course-head">
                              <span>{t('food.kds.course', { n: group.course })}</span>
                              <span className="fd-kds-course-actions">
                                {group.holdable && (
                                  <button
                                    type="button"
                                    className="fd-kds-secondary-action"
                                    disabled={courseBusy}
                                    onClick={() => performCourseAction(order, group.course, 'hold')}
                                    data-track="ui.c0077c088e.12"
                                  >{t('food.kds.holdCourse')}</button>
                                )}
                                {group.fireable && (
                                  <button
                                    type="button"
                                    disabled={courseBusy}
                                    onClick={() => performCourseAction(order, group.course, 'fire')}
                                    data-track="ui.c0077c088e.13"
                                  >{t('food.kds.fireCourse')}</button>
                                )}
                              </span>
                            </div>
                            {group.items.map((item) => {
                        const itemBusy = busy.has(`item-${item.id}`);
                        return (
                          <div key={item.id} className={`fd-kds-item fd-kds-item-${item.kitchenStatus || 'queued'}`}>
                            <div>
                              <strong>{item.quantity}× {item.itemName}</strong>
                              <span className="fd-kds-item-status">{t(`food.kds.itemStatus.${item.kitchenStatus || 'queued'}`)}</span>
                              {item.seatNumber ? <span className="fd-kds-item-seat">{t('food.kds.seat', { n: item.seatNumber })}</span> : null}
                              {(item.modifiers || []).map((m) => <em key={m}>+ {m}</em>)}
                              {item.specialInstructions && <em>{item.specialInstructions}</em>}
                              {item.delayReason && <small>{item.delayReason}</small>}
                            </div>
                            <div className="fd-kds-item-actions">
                              {['queued', 'delayed', 'problem'].includes(item.kitchenStatus || 'queued') && (
                                <button disabled={itemBusy} onClick={() => performItemAction(order, item, 'start')} data-track="ui.c0077c088e.2">{t('food.kds.startItem')}</button>
                              )}
                              {['preparing', 'delayed', 'problem'].includes(item.kitchenStatus) && (
                                <button disabled={itemBusy} onClick={() => performItemAction(order, item, 'ready')} data-track="ui.c0077c088e.3">{t('food.kds.finishItem')}</button>
                              )}
                              {['ready', 'bumped'].includes(item.kitchenStatus) && order.status !== 'ready' && (
                                <button disabled={itemBusy} onClick={() => performItemAction(order, item, 'recall')} data-track="ui.c0077c088e.4">{t('food.kds.recallItem')}</button>
                              )}
                              {['queued', 'preparing', 'held'].includes(item.kitchenStatus || 'queued') && (
                                <button
                                  className="fd-kds-secondary-action"
                                  disabled={itemBusy}
                                  onClick={() => {
                                    const reason = askForReason('food.kds.delayReasonPrompt');
                                    if (reason) performItemAction(order, item, 'delay', reason);
                                  }} data-track="ui.c0077c088e.5"
                                >{t('food.kds.delay')}</button>
                              )}
                              {['queued', 'preparing', 'held', 'delayed'].includes(item.kitchenStatus || 'queued') && (
                                <button
                                  className="fd-kds-secondary-action"
                                  disabled={itemBusy}
                                  onClick={() => {
                                    const reason = askForReason('food.kds.problemReasonPrompt');
                                    if (reason) performItemAction(order, item, 'problem', reason);
                                  }} data-track="ui.c0077c088e.17"
                                >{t('food.kds.problem')}</button>
                              )}
                              {item.menuItemId && (
                                <button
                                  className="fd-kds-secondary-action"
                                  disabled={itemBusy}
                                  onClick={() => quick86(item)} data-track="ui.c0077c088e.18"
                                >{t('food.kds.quick86')}</button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                          </div>
                        );
                      })}
                    </div>
                    <div className="fd-kds-order-actions">
                      {order.status === 'received' && (
                        <button disabled={orderBusy} onClick={() => performOrderAction(order, 'acknowledge')} data-track="ui.c0077c088e.6">{t('food.kds.acknowledge')}</button>
                      )}
                      {order.status === 'accepted' && (
                        <button disabled={orderBusy} onClick={() => performOrderAction(order, 'start')} data-track="ui.c0077c088e.7">{t('food.kds.startPreparing')}</button>
                      )}
                      {order.status === 'preparing' && order.kitchen_stage !== 'quality_check' && allItemsFinished && workflow.requireQualityCheck && (
                        <button disabled={orderBusy} onClick={() => performOrderAction(order, 'ready_for_check')} data-track="ui.c0077c088e.8">{t('food.kds.sendToQuality')}</button>
                      )}
                      {order.status === 'preparing' && allItemsFinished && (!workflow.requireQualityCheck || order.kitchen_stage === 'quality_check') && (
                        <button disabled={orderBusy} onClick={() => changeOrderStatus(order, 'ready', 'mark_ready')} data-track="ui.c0077c088e.9">{t('food.kds.markReady')}</button>
                      )}
                      {order.status === 'ready' && order.fulfillment_type !== 'delivery' && (
                        <button
                          disabled={orderBusy}
                          onClick={() => confirmHandoff(order)} data-track="ui.c0077c088e.10"
                        >{t('food.kds.confirmHandoff')}</button>
                      )}
                      {order.status === 'ready' && order.fulfillment_type === 'delivery' && (
                        <span className="fd-kds-meta">{t('food.kds.waitingForRunner')}</span>
                      )}
                      {(order.status === 'ready' || order.kitchen_stage === 'quality_check') && (
                        <button
                          className="fd-kds-secondary-action"
                          disabled={orderBusy}
                          onClick={() => {
                            const reason = askForReason('food.kds.reopenReasonPrompt');
                            if (reason) performOrderAction(order, 'reopen', { reason });
                          }} data-track="ui.c0077c088e.11"
                        >{t('food.kds.reopen')}</button>
                      )}
                    </div>
                  </article>
                );
              })}
              {list.length === 0 && <p className="fd-kds-empty">{lastFeedAt ? t('food.kds.emptyColumn') : t(error ? 'food.kds.reconnecting' : 'food.common.loading')}</p>}
            </section>
          );
        })}
      </div>
      <PoweredByOxSteed className="fd-device-credit" />
      <DisplayFullscreenToggle targetRef={rootRef} />
      <DisplayInstallPrompt />
      <DisplayPairingCode />
    </div>
  );
}
