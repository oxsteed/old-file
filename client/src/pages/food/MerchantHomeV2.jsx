// Merchant home v2 command center (D-2313 client half).
// One scoped read model from GET /restaurants/:id/merchant-home. Every
// section arrives as { status: ok | forbidden | unavailable, asOf, data };
// forbidden and unavailable render as honest unknown states, never as
// zeros and never as an all clear. Channel pauses and exception snoozes
// write through the merchant-home endpoints and then refresh the payload.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Receipt, Monitor, Package, CalendarDays, LayoutDashboard, ShoppingBag, Clock, CheckCircle2, Coins, RefreshCw, AlertCircle } from 'lucide-react';
import api from '../../api/axios';
import { formatFoodMoney, updateFoodOrderStatus } from '../../api/food';
import { apiErrorMessage, FOOD_STATUS_KEYS } from './foodShared';
import ScreenControlCenter from '../../restaurantScreens/ControlCenter';
import './MerchantHomeV2.css';

const CHANNELS = ['online', 'in_store', 'marketplace'];
const LANES = ['new', 'preparing', 'ready'];
const PAUSE_PRESETS = [15, 30, 60, 240];
const SNOOZE_PRESETS = [60, 240, 1440, 10080];
const POLL_MS = 30000;

// Destinations carry their sub-surface: inventory and devices open
// the matching operations module, setup opens the setup guide, and
// marketplaces has no merchant surface yet, so it renders no button
// rather than a dead operations landing.
const DESTINATION_TABS = {
  orders: { tab: 'orders' },
  kitchen: { tab: 'orders' },
  stores: { tab: 'settings' },
  settings: { tab: 'settings' },
  inventory: { tab: 'operations', ops: 'inventory' },
  devices: { tab: 'operations', ops: 'screens' },
  money: { tab: 'payouts' },
  menu: { tab: 'menu' },
};

function sectionOf(payload, name) {
  const section = payload?.sections?.[name];
  if (!section || typeof section !== 'object') {
    return { status: 'unavailable', asOf: null, data: null };
  }
  if (section.status !== 'ok' || !section.data || typeof section.data !== 'object') {
    return { status: section.status === 'forbidden' ? 'forbidden' : 'unavailable', asOf: section.asOf || null, data: null };
  }
  return section;
}

function Modal({ title, closeLabel, onClose, children }) {
  const ref = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const node = ref.current;
    const previouslyFocused = document.activeElement;
    const focusable = () => [...(node?.querySelectorAll(
      'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), '
      + 'select:not([disabled]), a[href], [tabIndex]:not([tabIndex="-1"])'
    ) || [])].filter((el) => el.offsetParent !== null || el === document.activeElement);
    const firstField = node?.querySelector('textarea, input, select');
    (firstField || focusable()[0] || node)?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
    // Mount-only: a poll refresh re-render must not refocus the first
    // field or steal the caret from the reason textarea.
  }, []);
  const titleId = useRef(`mh-modal-${Math.random().toString(36).slice(2, 9)}`).current;
  return (
    <div className="mh-modal-overlay">
      <button
        type="button"
        className="mh-modal-backdrop"
        aria-label={closeLabel}
        onClick={() => onCloseRef.current()} data-track="ui.fcaf0acc5f.24"
      />
      <div
        ref={ref}
        className="mh-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="mh-modal-head">
          <h3 id={titleId}>{title}</h3>
        </div>
        {children}
      </div>
    </div>
  );
}

function SectionState({ t, status }) {
  return (
    <p className="mh-unknown" role="status">
      <strong>{t('food.merchantHome.unknown')}</strong>
      <span>{status === 'forbidden' ? t('food.merchantHome.forbidden') : t('food.merchantHome.unavailable')}</span>
    </p>
  );
}

export default function MerchantHomeV2({
  t, i18n, restaurant, onGoTab, availableTabs = [], onOpenSetupGuide = null,
}) {
  const [locationId, setLocationId] = useState(null);
  const [payload, setPayload] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [knownScope, setKnownScope] = useState(null);
  const [pauseDraft, setPauseDraft] = useState(null);
  const [snoozeDraft, setSnoozeDraft] = useState(null);
  const [cancelOrder, setCancelOrder] = useState(null);
  const [busy, setBusy] = useState(null);
  const seqRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const seq = ++seqRef.current;
    if (silent) setRefreshing(true);
    try {
      const response = await api.get(`/restaurants/${restaurant.id}/merchant-home`, {
        params: locationId ? { locationId } : {},
      });
      const data = response?.data;
      if (!data || typeof data !== 'object' || !data.sections || typeof data.sections !== 'object') {
        throw new Error('merchant-home payload missing sections');
      }
      if (seq !== seqRef.current) return;
      setPayload(data);
      setKnownScope(data.scope || null);
      setPhase('ready');
      setRefreshFailed(false);
    } catch {
      if (seq !== seqRef.current) return;
      if (silent) setRefreshFailed(true);
      else setPhase('error');
    } finally {
      if (seq === seqRef.current) setRefreshing(false);
    }
  }, [restaurant.id, locationId]);

  useEffect(() => {
    load(false);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      load(true);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const scope = payload?.scope || knownScope;
  const stores = Array.isArray(scope?.stores) ? scope.stores : [];
  const assigned = scope?.assigned === true;
  const storeName = useCallback((id) => {
    if (id == null) return t('food.merchantHome.scope.allStores');
    return stores.find((store) => Number(store.locationId) === Number(id))?.name
      || t('food.merchantHome.scope.storeFallback', { id });
  }, [stores, t]);

  const switchStore = (value) => {
    const next = value ? Number(value) : null;
    if (next === locationId) return;
    seqRef.current += 1;
    setPayload(null);
    setPhase('loading');
    setRefreshFailed(false);
    setLocationId(next);
  };

  const identity = sectionOf(payload, 'identity');
  const timezone = identity.data?.timezone || restaurant.timezone || undefined;
  const formatTime = useCallback((value) => {
    if (!value) return t('food.merchantHome.unknown');
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return t('food.merchantHome.unknown');
    try {
      return new Intl.DateTimeFormat(i18n.language, {
        dateStyle: 'medium', timeStyle: 'short', timeZone: timezone,
      }).format(date);
    } catch {
      return new Intl.DateTimeFormat(i18n.language, {
        dateStyle: 'medium', timeStyle: 'short',
      }).format(date);
    }
  }, [i18n.language, t, timezone]);
  const formatPct = useCallback((pct) => {
    if (pct == null || !Number.isFinite(Number(pct))) return t('food.merchantHome.kpis.pctUnknown');
    return new Intl.NumberFormat(i18n.language, {
      style: 'percent', maximumFractionDigits: 1,
    }).format(Number(pct) / 100);
  }, [i18n.language, t]);

  const canGo = useCallback((tab) => availableTabs.includes(tab), [availableTabs]);
  const goDestination = useCallback((destination) => {
    if (destination === 'channels') {
      document.getElementById('merchant-home-truth')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (destination === 'setup') {
      if (onOpenSetupGuide) onOpenSetupGuide();
      return;
    }
    const target = DESTINATION_TABS[destination];
    if (target && canGo(target.tab)) {
      onGoTab(target.tab, target.ops ? { ops: target.ops } : undefined);
    }
  }, [canGo, onGoTab, onOpenSetupGuide]);
  const destinationButton = (destination) => {
    if (destination === 'support') {
      return (
        <Link
          className="mh-btn mh-btn--ghost"
          to={`/restaurants/merchant/support?restaurantId=${restaurant.id}`}
        >
          {t('food.merchantHome.destinations.support')}
        </Link>
      );
    }
    if (destination === 'marketplaces') return null;
    if (destination === 'setup' && !onOpenSetupGuide) return null;
    if (destination !== 'channels' && destination !== 'setup'
      && !canGo(DESTINATION_TABS[destination]?.tab)) return null;
    return (
      <button type="button" className="mh-btn mh-btn--ghost" onClick={() => goDestination(destination)} data-track="ui.fcaf0acc5f.1">
        {t(`food.merchantHome.destinations.${destination}`)}
      </button>
    );
  };

  const truth = sectionOf(payload, 'truth');
  const kpis = sectionOf(payload, 'kpis');
  const queue = sectionOf(payload, 'queue');
  const exceptions = sectionOf(payload, 'exceptions');

  const knownOpenForChannel = useCallback((channel) => {
    if (queue.status !== 'ok') return null;
    if (channel === 'marketplace') return Number(queue.data.marketplace?.openCount) || 0;
    return LANES.reduce((sum, lane) => sum
      + (queue.data.lanes?.[lane]?.orders || []).filter((order) => order.channel === channel).length, 0);
  }, [queue]);

  const openPause = (channel) => {
    setPauseDraft({
      channel,
      durationMinutes: 30,
      customMinutes: '',
      reason: '',
      target: locationId ? String(locationId) : (stores.length > 1 ? '' : 'all'),
      acknowledge: false,
      serverOpenCount: null,
      error: null,
    });
  };

  const submitPause = async () => {
    if (!pauseDraft) return;
    const duration = pauseDraft.customMinutes
      ? Number(pauseDraft.customMinutes)
      : Number(pauseDraft.durationMinutes);
    const targetLocationId = pauseDraft.target && pauseDraft.target !== 'all'
      ? Number(pauseDraft.target)
      : null;
    setBusy('pause');
    try {
      await api.put(`/restaurants/${restaurant.id}/merchant-home/channel-pauses`, {
        channel: pauseDraft.channel,
        durationMinutes: duration,
        reason: pauseDraft.reason.trim(),
        acknowledgeOpenOrders: pauseDraft.acknowledge === true,
        ...(targetLocationId
          ? { locationId: targetLocationId }
          : { restaurantWide: true }),
      });
      setPauseDraft(null);
      toast.success(t('food.merchantHome.pauseModal.success'));
      await load(true);
    } catch (error) {
      const code = error?.response?.data?.code;
      if (code === 'channel_pause_open_orders') {
        const count = Number(error?.response?.data?.fields?.openOrderCount) || 0;
        setPauseDraft((draft) => (draft ? { ...draft, serverOpenCount: count, acknowledge: false, error: null } : draft));
      } else {
        setPauseDraft((draft) => (draft
          ? { ...draft, error: apiErrorMessage(error, t('food.merchantHome.pauseModal.error')) }
          : draft));
      }
    } finally {
      setBusy(null);
    }
  };

  const resumePause = async (channel, pause) => {
    setBusy(`resume-${channel}-${pause?.locationId ?? 'all'}`);
    try {
      const response = await api.delete(
        `/restaurants/${restaurant.id}/merchant-home/channel-pauses`,
        {
          data: {
            channel,
            ...(pause?.locationId != null
              ? { locationId: pause.locationId }
              : { restaurantWide: true }),
          },
        }
      );
      // A cleared count of zero means nothing was resumed (already
      // cleared or expired); never toast a false success.
      if (Number(response?.data?.cleared) > 0) {
        toast.success(t('food.merchantHome.pauseModal.resumeSuccess'));
      } else {
        toast.error(t('food.merchantHome.pauseModal.resumeNone'));
      }
      await load(true);
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchantHome.pauseModal.error')));
    } finally {
      setBusy(null);
    }
  };

  const openSnooze = (exception) => {
    setSnoozeDraft({
      exception,
      durationMinutes: 240,
      reason: '',
      error: null,
    });
  };

  const submitSnooze = async () => {
    if (!snoozeDraft) return;
    setBusy('snooze');
    try {
      await api.post(`/restaurants/${restaurant.id}/merchant-home/exception-snoozes`, {
        exceptionKey: snoozeDraft.exception.key,
        durationMinutes: Number(snoozeDraft.durationMinutes),
        reason: snoozeDraft.reason.trim(),
      });
      setSnoozeDraft(null);
      toast.success(t('food.merchantHome.snoozeModal.success'));
      await load(true);
    } catch (error) {
      setSnoozeDraft((draft) => (draft
        ? { ...draft, error: apiErrorMessage(error, t('food.merchantHome.snoozeModal.error')) }
        : draft));
    } finally {
      setBusy(null);
    }
  };

  const unsnooze = async (exception) => {
    setBusy(`unsnooze-${exception.key}`);
    try {
      const response = await api.delete(
        `/restaurants/${restaurant.id}/merchant-home/exception-snoozes`,
        { data: { exceptionKey: exception.key } }
      );
      if (Number(response?.data?.cleared) > 0) {
        toast.success(t('food.merchantHome.snoozeModal.unsnoozeSuccess'));
      } else {
        toast.error(t('food.merchantHome.snoozeModal.unsnoozeNone'));
      }
      await load(true);
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchantHome.snoozeModal.error')));
    } finally {
      setBusy(null);
    }
  };

  const runOrderAction = async (order, action) => {
    if (action.key === 'cancel') {
      setCancelOrder(order);
      return;
    }
    if (action.key === 'complete' && order.fulfillmentType === 'pickup') {
      // Pickup completion needs the pickup code flow on the Orders tab.
      if (canGo('orders')) onGoTab('orders');
      return;
    }
    setBusy(`order-${order.id}-${action.key}`);
    try {
      await updateFoodOrderStatus(restaurant.id, order.id, action.toStatus, {
        ...(action.key === 'mark_ready' ? { action: 'mark_ready' } : {}),
      });
      toast.success(t('food.merchantHome.queue.actionSuccess'));
      await load(true);
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchantHome.queue.actionError')));
    } finally {
      setBusy(null);
    }
  };

  const confirmCancel = async () => {
    if (!cancelOrder) return;
    setBusy(`order-${cancelOrder.id}-cancel`);
    try {
      await updateFoodOrderStatus(restaurant.id, cancelOrder.id, 'cancelled');
      setCancelOrder(null);
      toast.success(t('food.merchantHome.queue.actionSuccess'));
      await load(true);
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.merchantHome.queue.actionError')));
    } finally {
      setBusy(null);
    }
  };

  const tenantTitle = restaurant.display_name || restaurant.name || t('food.merchantHome.title');
  const header = (
    <div className="mh-header">
      <div>
        <h2 className="mh-heading-kicker">{t('food.merchantHome.title')}</h2>
        <h3 className="mh-title">{restaurant.display_name || restaurant.name ? t('food.merchantHome.todayAt', { name: tenantTitle }) : tenantTitle}</h3>
        <p className="mh-subtitle">
          {payload?.generatedAt
            ? t('food.merchantHome.asOf', { time: formatTime(payload.generatedAt) })
             : t('food.common.loading')}
        </p>
      </div>
      <div className="mh-header-controls">
        {stores.length > 1 && (
        <label className="mh-scope">
          <span>{t('food.merchantHome.scope.label')}</span>
          <select
            value={locationId ? String(locationId) : ''}
            onChange={(event) => switchStore(event.target.value)}
            aria-label={t('food.merchantHome.scope.label')}
          >
            <option value="">
              {assigned ? t('food.merchantHome.scope.assignedStores') : t('food.merchantHome.scope.allStores')}
            </option>
            {stores.map((store) => (
              <option key={store.locationId} value={store.locationId}>
                {store.status === 'archived'
                  ? t('food.merchantHome.scope.archivedStore', { store: store.name })
                  : store.name}
              </option>
            ))}
          </select>
        </label>
        )}
        <button
          type="button"
          className="mh-btn mh-btn--ghost"
          onClick={() => load(true)}
          disabled={refreshing || phase === 'loading'} data-track="ui.fcaf0acc5f.2"
        >
          <RefreshCw size={16} aria-hidden="true" /> {refreshing ? t('food.merchantHome.refreshing') : t('food.merchantHome.refresh')}
        </button>
        <Link
          className="mh-btn mh-btn--ghost"
          to={`/restaurants/r/${restaurant.id}`}
          target="_blank"
          rel="noreferrer"
        >
          {t('food.merchantHome.viewCustomer')}
        </Link>
      </div>
    </div>
  );

  if (phase === 'loading') {
    return (
      <div className="mh-root ox-density-operator" aria-busy="true">
        {header}
        <p className="mh-loading" role="status">{t('food.merchantHome.loading')}</p>
        <div className="mh-skeletons" aria-hidden="true">
          <div className="mh-skeleton mh-skeleton--hero" />
          <div className="mh-skeleton" />
          <div className="mh-skeleton" />
          <div className="mh-skeleton" />
        </div>
      </div>
    );
  }

  if (phase === 'error' || !payload) {
    return (
      <div className="mh-root ox-density-operator">
        {header}
        <section className="mh-card mh-error" role="alert">
          <h3>{t('food.merchantHome.unknown')}</h3>
          <p>{t('food.merchantHome.loadError')}</p>
          <button type="button" className="mh-btn" onClick={() => { setPhase('loading'); load(false); }} data-track="ui.fcaf0acc5f.3">
            {t('food.merchantHome.retry')}
          </button>
        </section>
      </div>
    );
  }

  const truthData = truth.data;
  const anyAccepting = truthData
    ? CHANNELS.some((channel) => truthData.channels?.[channel]?.accepting)
    : false;
  const anyFullyReady = truthData
    ? CHANNELS.some((channel) => truthData.channels?.[channel]?.fullyReady)
    : false;
  const setupBlockers = truthData
    ? [...new Set(CHANNELS.flatMap((channel) => truthData.channels?.[channel]?.blockers || []))]
    : [];
  const restaurantStatus = truthData?.restaurantStatus || identity.data?.status || restaurant.status;
  const heroHeadline = restaurantStatus === 'suspended'
    ? t('food.merchantHome.truth.suspended')
    : restaurantStatus !== 'active'
      ? t('food.merchantHome.truth.notLive')
      : anyAccepting && !anyFullyReady
        ? t('food.merchantHome.truth.acceptingSetupIncomplete')
        : anyAccepting
          ? t('food.merchantHome.truth.accepting')
          : t('food.merchantHome.truth.notAccepting');
  const channelLabel = (state) => !state
    ? t('food.merchantHome.unknown')
    : state.accepting && !state.fullyReady
      ? t('food.merchantHome.truth.channelAcceptingSetup')
      : state.accepting
        ? t('food.merchantHome.truth.channelAccepting')
        : state.source === 'hours_closed'
          ? t('food.merchantHome.truth.channelClosed')
          : state.source === 'channel_disabled'
            ? t('food.merchantHome.truth.channelDisabled')
            : ['restaurant_not_active', 'store_inactive'].includes(state.source)
              ? t('food.merchantHome.truth.channelNotLive')
              : state.paused
                ? t('food.merchantHome.truth.channelPaused')
                : t('food.merchantHome.truth.channelNotAccepting');
  const hoursStore = truthData?.hours?.stores?.find(
    (store) => (locationId ? Number(store.locationId) === Number(locationId) : store.isOpen)
  ) || truthData?.hours?.stores?.[0];
  const hoursLabel = (value) => {
    if (!value) return null;
    return Number.isNaN(new Date(value).getTime()) ? value : formatTime(value);
  };
  const hoursLine = !truthData
    ? t('food.merchantHome.truth.hoursUnknown')
    : truthData.hours?.anyOpen
      ? `${t('food.merchantHome.truth.openNow')}${hoursStore?.closesAt ? ` · ${t('food.merchantHome.truth.closesAt', { time: hoursLabel(hoursStore.closesAt) })}` : ''}`
      : `${t('food.merchantHome.truth.closedNow')}${hoursStore?.opensAt ? ` · ${t('food.merchantHome.truth.opensAt', { time: hoursLabel(hoursStore.opensAt) })}` : ''}`;

  const renderSection = (name, titleKey, render, destination) => {
    const section = sectionOf(payload, name);
    return (
      <section className={`mh-card mh-section-${name}`} aria-label={t(titleKey)}>
        <div className="mh-card-head">
          <h3>{t(titleKey)}</h3>
          {destination ? destinationButton(destination) : null}
        </div>
        {section.status === 'ok' ? render(section.data) : <SectionState t={t} status={section.status} />}
      </section>
    );
  };

  const statRows = (rows) => (
    <dl className="mh-stats">
      {rows.map(([label, value]) => (
        <div key={label} className="mh-stat">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );

  const queueCountKnown = queue.status === 'ok'
    && LANES.every((lane) => queue.data.lanes?.[lane]?.count != null && Number.isFinite(Number(queue.data.lanes[lane].count)));
  const readyCount = queueCountKnown ? Number(queue.data.lanes.ready.count) : null;
  const openCount = queueCountKnown ? LANES.reduce((sum, lane) => sum + Number(queue.data.lanes[lane].count), 0) : null;
  const permit = (...permissions) => restaurant.effective_role === 'owner' || restaurant.permissions?.includes('*') || permissions.some((permission) => restaurant.permissions?.includes(permission));
  const quickTools = [
    ...(permit('pos.use') ? [{ key: 'pos', label: t('screens.openPos'), icon: Receipt, href: `/restaurants/pos/${restaurant.id}`, primary: true }] : []),
    ...(permit('kitchen.view', 'kitchen.update') ? [{ key: 'kitchen', label: t('food.merchant.openKitchen'), icon: Monitor, href: `/restaurants/kitchen/${restaurant.id}` }] : []),
    ...(canGo('operations') && permit('restaurant.manage', 'settings.manage') ? [
      { key: 'inventory', label: t('food.merchantHome.destinations.inventory'), icon: Package, ops: 'inventory' },
      { key: 'hosting', label: t('restaurants.ops.hosting.title'), icon: CalendarDays, ops: 'hosting' },
    ] : []),
    ...(canGo('operations') ? [{ key: 'screens', label: t('food.merchantHome.destinations.devices'), icon: LayoutDashboard, ops: 'screens' }] : []),
  ];

  return (
    <div className="mh-root ox-density-operator">
      {header}
      {refreshFailed && (
        <p className="mh-refresh-failed" role="status">{t('food.merchantHome.refreshFailed')}</p>
      )}
      <p className="mh-scope-note">
        {locationId
          ? t('food.merchantHome.scope.storeNote', { store: storeName(locationId) })
          : assigned
            ? t('food.merchantHome.scope.assignedNote')
            : t('food.merchantHome.scope.allNote')}
      </p>
      {(scope?.allScopedArchived || (locationId
        && (scope?.archivedStoreIds || []).includes(Number(locationId)))) && (
        <p className="mh-refresh-failed" role="status">
          {t('food.merchantHome.scope.archivedNote')}
        </p>
      )}
      {!locationId && scope?.aggregateIncludesArchived && !scope?.allScopedArchived && (
        <p className="mh-refresh-failed" role="status">
          {t('food.merchantHome.scope.archivedAggregateNote', {
            count: (scope.archivedStoreIds || []).length,
          })}
        </p>
      )}

      <section className="mh-pulse" aria-label={t('food.merchantHome.livePulse')}>
        <strong>{t('food.merchantHome.livePulse')}</strong>
        {truth.status === 'ok' ? (
          <>
            <span className={`mh-badge${anyAccepting && restaurantStatus === 'active' ? ' mh-badge--ok' : ' mh-badge--bad'}`}>
              {anyAccepting && restaurantStatus === 'active'
                ? t('food.merchantHome.truth.accepting')
                : setupBlockers.length > 0
                  ? t('food.merchantHome.setupMode')
                  : t('food.merchantHome.truth.notAccepting')}
            </span>
            <span>{heroHeadline}</span>
          </>
        ) : <span>{t('food.merchantHome.unknown')}</span>}
        <span>
          {openCount != null && queue.data.marketplace?.status === 'ok' && queue.data.marketplace.openCount != null
            ? t('food.merchantHome.openOrders', { count: openCount + Number(queue.data.marketplace.openCount) })
            : t('food.merchantHome.queueUnknown')}
        </span>
        <span>
          {exceptions.status === 'ok'
            ? (exceptions.data.active.length > 0
              ? t('food.merchantHome.exceptionsCount', { count: exceptions.data.active.length })
              : exceptions.data.allClear !== false && !(exceptions.data.uncheckedDomains || []).length ? t('food.merchantHome.noExceptions') : t('food.merchantHome.unknown'))
            : t('food.merchantHome.unknown')}
        </span>
      </section>

      {truth.status === 'ok' && (
        <div className="mh-channel-summary">
          {CHANNELS.map((channel) => {
            const state = truthData.channels?.[channel];
            return <div className="mh-channel-summary-item" key={channel}><strong>{t(`food.merchantHome.truth.channels.${channel}`)}</strong><span className={`mh-badge${state?.fullyReady ? ' mh-badge--ok' : state ? ' mh-badge--warn' : ''}`}>{channelLabel(state)}</span></div>;
          })}
        </div>
      )}
      <div className="mh-command-metrics">
        <div className="mh-command-metric"><ShoppingBag aria-hidden="true" /><div><span>{t('food.merchantHome.destinations.orders')}</span><strong>{openCount ?? t('food.merchantHome.unknown')}</strong></div></div>
        <div className="mh-command-metric"><Clock aria-hidden="true" /><div><span>{t('food.merchantHome.queue.lanes.ready')}</span><strong>{readyCount ?? t('food.merchantHome.unknown')}</strong></div></div>
        <div className="mh-command-metric"><CheckCircle2 aria-hidden="true" /><div><span>{t('food.merchantHome.kpis.orders')}</span><strong>{kpis.status === 'ok' ? kpis.data.orderCount : t('food.merchantHome.unknown')}</strong></div></div>
        <div className="mh-command-metric"><Coins aria-hidden="true" /><div><span>{t('food.merchantHome.kpis.sales')}</span><strong>{kpis.status === 'ok' ? formatFoodMoney(kpis.data.salesCents, kpis.data.currencyCode) : t('food.merchantHome.unknown')}</strong></div></div>
      </div>
      {quickTools.length > 0 && (
        <nav className="mh-quick-tools" aria-label={t('restaurants.ops.desk.toolsLabel')}>
          {quickTools.map(({ key, label, icon: Icon, href, ops, primary }) => href ? (
            <Link key={key} to={href} target="_blank" rel="noreferrer" className={`mh-btn${primary ? '' : ' mh-btn--ghost'}`}><Icon size={19} aria-hidden="true" />{label}</Link>
          ) : (
            <button key={key} type="button" className="mh-btn mh-btn--ghost" onClick={() => onGoTab('operations', { ops })} data-track="merchant_home_quick_tool"><Icon size={19} aria-hidden="true" />{label}</button>
          ))}
        </nav>
      )}

      <div className="mh-columns">
        <section className="mh-card mh-exceptions" aria-label={t('food.merchantHome.exceptions.title')}>
          <div className="mh-card-head">
            <h3>{t('food.merchantHome.exceptions.title')}</h3>
          </div>
          {exceptions.status !== 'ok' ? (
            <SectionState t={t} status={exceptions.status} />
          ) : (
            <>
              {exceptions.data.active.length === 0 && exceptions.data.allClear !== false
                && !(exceptions.data.uncheckedDomains || []).length ? (
                  <p className="mh-all-clear">{t('food.merchantHome.exceptions.allClear')}</p>
                ) : exceptions.data.active.length === 0 ? (
                  <p className="mh-partial-note" role="status">
                    {t('food.merchantHome.exceptions.partialClear', {
                      domains: (exceptions.data.uncheckedDomains || [])
                        .map((domain) => t(`food.merchantHome.exceptions.domains.${domain}`))
                        .join(', '),
                    })}
                  </p>
                ) : (
                <ul className="mh-exception-list">
                  {exceptions.data.active.map((exception) => (
                    <li key={exception.key} className={`mh-exception mh-exception--${exception.severity}`}>
                      <div className="mh-exception-description"><span className="mh-exception-icon" aria-hidden="true"><AlertCircle size={20} /></span><div>
                        <p className="mh-exception-title">
                          {t(`food.merchantHome.exceptions.kinds.${exception.kind}`)}
                          <span className="mh-badge">
                            {t('food.merchantHome.exceptions.countLabel', { count: exception.count })}
                          </span>
                        </p>
                        <p className="mh-exception-meta">
                          {t(`food.merchantHome.exceptions.severity.${exception.severity}`)}
                          {exception.locationId != null ? ` · ${storeName(exception.locationId)}` : ''}
                          {exception.channel ? ` · ${t(`food.merchantHome.truth.channels.${exception.channel}`)}` : ''}
                        </p>
                        {exception.params?.reason && (
                          <p className="mh-exception-meta">
                            {t('food.merchantHome.truth.pauseReason', { reason: exception.params.reason })}
                          </p>
                        )}
                      </div></div>
                      <div className="mh-exception-actions">
                        {destinationButton(exception.destination)}
                        {exception.snoozable && (
                          <button type="button" className="mh-btn mh-btn--ghost" onClick={() => openSnooze(exception)} data-track="ui.fcaf0acc5f.10">
                            {t('food.merchantHome.exceptions.snooze')}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {exceptions.data.truncated && (
                <p className="mh-card-meta" role="status">
                  {t('food.merchantHome.exceptions.showingCount', {
                    shown: exceptions.data.shownCount ?? exceptions.data.active.length,
                    total: exceptions.data.activeCount,
                  })}
                </p>
              )}
              {(exceptions.data.uncheckedDomains || []).length > 0
                && exceptions.data.active.length > 0 && (
                <p className="mh-partial-note" role="status">
                  {t('food.merchantHome.exceptions.partialUnchecked', {
                    domains: (exceptions.data.uncheckedDomains || [])
                      .map((domain) => t(`food.merchantHome.exceptions.domains.${domain}`))
                      .join(', '),
                  })}
                </p>
              )}
              {exceptions.data.snoozedCount > 0 && (
                <details className="mh-snoozed">
                  <summary>
                    {t('food.merchantHome.exceptions.snoozedNote', { count: exceptions.data.snoozedCount })}
                  </summary>
                  <ul className="mh-exception-list">
                    {exceptions.data.snoozed.map((exception) => (
                      <li key={exception.key} className="mh-exception">
                        <div>
                          <p className="mh-exception-title">
                            {t(`food.merchantHome.exceptions.kinds.${exception.kind}`)}
                          </p>
                          <p className="mh-exception-meta">
                            {t('food.merchantHome.exceptions.snoozedUntil', {
                              time: formatTime(exception.snooze?.snoozedUntil),
                            })}
                          </p>
                          {exception.snooze?.reason && (
                            <p className="mh-exception-meta">
                              {t('food.merchantHome.exceptions.snoozeReasonLabel', { reason: exception.snooze.reason })}
                            </p>
                          )}
                        </div>
                        {exception.snoozable && (
                          <button
                            type="button"
                            className="mh-btn mh-btn--ghost"
                            disabled={busy === `unsnooze-${exception.key}`}
                            onClick={() => unsnooze(exception)} data-track="ui.fcaf0acc5f.11"
                          >
                            {t('food.merchantHome.exceptions.unsnooze')}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          )}
        </section>
        <section className="mh-card mh-queue" aria-label={t('food.merchantHome.queue.title')}>
          <div className="mh-card-head">
            <h3>{t('food.merchantHome.queue.title')}</h3>
            {canGo('orders') && (
              <button type="button" className="mh-btn mh-btn--ghost" onClick={() => onGoTab('orders')} data-track="ui.fcaf0acc5f.7">
                {t('food.merchantHome.queue.viewAllOrders')}
              </button>
            )}
          </div>
          {queue.status !== 'ok' ? (
            <SectionState t={t} status={queue.status} />
          ) : (
            <>
              {queue.data.scheduledCount > 0 && (
                <p className="mh-card-meta">
                  {t('food.merchantHome.queue.scheduled', { count: queue.data.scheduledCount })}
                </p>
              )}
              <div className="mh-lanes">
                {LANES.map((lane) => {
                  const laneData = queue.data.lanes?.[lane] || { count: 0, lateCount: 0, orders: [] };
                  return (
                    <div key={lane} className="mh-lane">
                      <h4>
                        {t(`food.merchantHome.queue.lanes.${lane}`)}
                        <span className="mh-lane-count">{laneData.count}</span>
                      </h4>
                      {laneData.lateCount > 0 && (
                        <p className="mh-lane-late">{t('food.merchantHome.queue.late', { count: laneData.lateCount })}</p>
                      )}
                      {lane === 'ready' && laneData.staleCount > 0 && (
                        <p className="mh-lane-late">{t('food.merchantHome.queue.staleReady', { count: laneData.staleCount })}</p>
                      )}
                      {laneData.orders.length === 0 ? (
                        <p className="mh-empty">{t('food.merchantHome.queue.emptyLane')}</p>
                      ) : (
                        <ul className="mh-orders">
                          {laneData.orders.map((order) => (
                            <li key={order.id} className={`mh-order${order.late || order.staleReady ? ' mh-order--late' : ''}`}>
                              <div className="mh-order-head">
                                <strong>
                                  {t('food.merchantHome.queue.orderLabel', { number: order.queueNumber ?? order.id })}
                                </strong>
                                <span>{order.currencyCode ? formatFoodMoney(order.totalCents, order.currencyCode) : t('workList.unknown')}</span>
                              </div>
                              <p className="mh-order-meta">
                                {t(`food.merchantHome.truth.channels.${order.channel}`)}
                                {' · '}
                                <span className={`mh-badge mh-order-status${lane === 'ready' ? ' mh-badge--ok' : lane === 'new' ? ' mh-badge--warn' : ''}`}>{t(FOOD_STATUS_KEYS[order.status] || 'food.merchantHome.unknown')}</span>
                                {' · '}
                                {t('food.merchantHome.queue.ageMinutes', { count: order.ageMinutes })}
                              </p>
                              {order.promisedAt && (
                                <p className="mh-order-meta">
                                  {t('food.merchantHome.queue.promisedAt', { time: formatTime(order.promisedAt) })}
                                </p>
                              )}
                              {(order.late || order.staleReady) && (
                                <p className="mh-order-late">
                                  {order.late
                                    ? t('food.merchantHome.queue.lateBadge')
                                    : t('food.merchantHome.queue.staleBadge')}
                                </p>
                              )}
                              <div className="mh-order-actions">
                                {(order.legalActions || []).map((action) => (
                                  <button
                                    key={action.key}
                                    type="button"
                                    className={`mh-btn${action.key === 'cancel' ? ' mh-btn--danger' : ''}`}
                                    disabled={busy === `order-${order.id}-${action.key}`}
                                    onClick={() => runOrderAction(order, action)} data-track="ui.fcaf0acc5f.8"
                                  >
                                    {action.key === 'complete' && order.fulfillmentType === 'pickup'
                                      ? t('food.merchantHome.queue.completeInOrders')
                                      : t(`food.merchantHome.queue.actions.${action.key}`)}
                                  </button>
                                ))}
                                {restaurant.effective_role === 'owner' && order.courierFallbackReview === true && (
                                  <Link className="mh-btn mh-btn--ghost" data-track-private
                                    to={`/delivery?sourceType=restaurant_order&sourceId=${encodeURIComponent(order.id)}&leg=dispatch`}>
                                    {t('delivery.source.reviewOrders')}
                                  </Link>
                                )}
                                {canGo('orders') && (
                                  <button type="button" className="mh-btn mh-btn--ghost" onClick={() => onGoTab('orders')} data-track="ui.fcaf0acc5f.9">
                                    {t('food.merchantHome.queue.openInOrders')}
                                  </button>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="mh-marketplace">
                <h4>{t('food.merchantHome.queue.marketplace')}</h4>
                {queue.data.marketplace?.status !== 'ok' ? (
                  <SectionState t={t} status="unavailable" />
                ) : queue.data.marketplace.openCount > 0 ? (
                  <>
                    <p>{t('food.merchantHome.queue.marketplaceOpen', { count: queue.data.marketplace.openCount })}</p>
                    <ul className="mh-orders">
                      {queue.data.marketplace.orders.map((order) => (
                        <li key={order.id} className="mh-order">
                          <div className="mh-order-head">
                            <strong>{order.provider}</strong>
                            <span>{order.currencyCode ? formatFoodMoney(order.totalCents, order.currencyCode) : t('workList.unknown')}</span>
                          </div>
                          <p className="mh-order-meta">
                            {order.externalOrderId}
                            {' · '}
                            {t(FOOD_STATUS_KEYS[order.status] || 'food.merchantHome.unknown')}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="mh-empty">{t('food.merchantHome.queue.marketplaceEmpty')}</p>
                )}
              </div>
            </>
          )}
        </section>


      </div>

      <div className="mh-grid mh-priority-grid">
        {renderSection('stores', 'food.merchantHome.sections.stores.title', (data) => (
          <ul className="mh-store-list">
            {data.stores.map((store) => (
              <li key={store.locationId} className="mh-store-row">
                <div>
                  <p className="mh-store-name">
                    {store.name}
                    <span className={`mh-badge${store.isOpen ? ' mh-badge--ok' : ''}`}>
                      {store.isOpen
                        ? t('food.merchantHome.sections.stores.open')
                        : t('food.merchantHome.sections.stores.closed')}
                    </span>
                  </p>
                  <p className="mh-card-meta">
                    {t('food.merchantHome.sections.stores.sales', {
                      amount: formatFoodMoney(
                        store.salesCents, store.currencyCode || data.currencyCode
                      ),
                    })}
                    {' · '}
                    {t('food.merchantHome.sections.stores.openOrders', { count: store.openOrders })}
                    {' · '}
                    {t('food.merchantHome.sections.stores.lateOrders', { count: store.lateOrders })}
                  </p>
                  {(store.excludedByCurrency || []).length > 0 && (
                    <p className="mh-card-meta">
                      {t('food.merchantHome.sections.stores.excludedCurrency', {
                        currencies: store.excludedByCurrency
                          .map((entry) => entry.currencyCode).join(', '),
                      })}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  className="mh-btn mh-btn--ghost"
                  onClick={() => switchStore(String(store.locationId))} data-track="ui.fcaf0acc5f.12"
                >
                  {t('food.merchantHome.sections.stores.viewStore')}
                </button>
              </li>
            ))}
            {data.unassigned && (
              <li className="mh-store-row">
                <div>
                  <p className="mh-store-name">{t('food.merchantHome.sections.stores.unassigned')}</p>
                  <p className="mh-card-meta">
                    {t('food.merchantHome.sections.stores.sales', {
                      amount: formatFoodMoney(
                        data.unassigned.salesCents,
                        data.unassigned.currencyCode || data.currencyCode
                      ),
                    })}
                    {' · '}
                    {t('food.merchantHome.sections.stores.openOrders', { count: data.unassigned.openOrders })}
                  </p>
                </div>
              </li>
            )}
          </ul>
        ), 'stores')}
        {renderSection('setup', 'food.merchantHome.sections.setup.title', (data) => (
          <>
            <p className="mh-card-meta">
              {t('food.merchantHome.sections.setup.progress', {
                done: data.completeCount,
                total: data.totalCount,
              })}
            </p>
            <ul className="mh-plain-list">
              {data.items.map((item) => (
                <li key={item.key}>
                  <span>
                    {t(`food.merchantHome.sections.setup.items.${item.key}`)}
                    {item.scope === 'restaurant' && (
                      <span className="mh-card-meta">
                        {' · '}
                        {t('food.merchantHome.sections.setup.restaurantScope')}
                      </span>
                    )}
                  </span>
                  <span className={`mh-badge${item.done ? ' mh-badge--ok' : ' mh-badge--bad'}`}>
                    {item.done
                      ? t('food.merchantHome.sections.setup.done')
                      : t('food.merchantHome.sections.setup.missing')}
                  </span>
                  {!item.done && destinationButton(item.destination)}
                </li>
              ))}
            </ul>
          </>
        ), 'setup')}
      </div>
      <section id="merchant-home-truth" className="mh-card mh-hero" aria-label={t('food.merchantHome.truth.title')}>
        <div className="mh-hero-head">
          <div>
            <p className="mh-kicker">{t('food.merchantHome.truth.title')}</p>
            {truth.status === 'ok' ? (
              <>
                <h3 className="mh-hero-title">
                  <span className={`mh-dot${anyAccepting && restaurantStatus === 'active' ? ' mh-dot--ok' : ' mh-dot--bad'}`} aria-hidden="true" />
                  {heroHeadline}
                </h3>
                <p className="mh-hero-sub">{hoursLine}</p>
                {hoursStore?.timezoneIsUtcDefault && (
                  <p className="mh-hero-sub" role="status">{t('food.merchantHome.truth.utcDayWarning')}</p>
                )}
              </>
            ) : (
              <SectionState t={t} status={truth.status} />
            )}
          </div>
        </div>
        {truth.status === 'ok' && (
          <div className="mh-channels">
            {CHANNELS.map((channel) => {
              const state = truthData.channels?.[channel] || {};
              const pauses = (truthData.activePauses || []).filter((pause) => pause.channel === channel);
              return (
                <article key={channel} className="mh-channel">
                  <div className="mh-channel-head">
                    <h4>{t(`food.merchantHome.truth.channels.${channel}`)}</h4>
                    <span className={`mh-badge${state.fullyReady ? ' mh-badge--ok' : ' mh-badge--bad'}`}>
                      {channelLabel(truthData.channels?.[channel])}
                    </span>
                  </div>
                  {state.accepting && state.partialSource && (
                    <p className="mh-channel-meta">
                      {t('food.merchantHome.truth.partialBlocked', {
                        count: state.blockedStoreCount,
                      })}
                    </p>
                  )}
                  {(state.blockers || []).length > 0 && (
                    <p className="mh-channel-meta">
                      {state.blockers.map((blocker) => t(`food.merchantHome.truth.blockers.${blocker}`)).join(' · ')}
                    </p>
                  )}
                  {channel === 'in_store' && state.accepting && state.anyHoursOpen === false && (
                    <p className="mh-channel-meta">
                      {t('food.merchantHome.truth.inStoreOutsideHours')}
                    </p>
                  )}
                  {state.storeCount > 1 && (
                    <p className="mh-channel-meta">
                      {t('food.merchantHome.truth.storesAccepting', {
                        accepting: state.acceptingStoreCount,
                        total: state.storeCount,
                      })}
                    </p>
                  )}
                  {!state.accepting && state.source && (
                    <p className="mh-channel-meta">{t(`food.merchantHome.truth.source.${state.source}`)}</p>
                  )}
                  {state.reason && (
                    <p className="mh-channel-meta">
                      {t('food.merchantHome.truth.pauseReason', { reason: state.reason })}
                    </p>
                  )}
                  {state.pausedUntil && (
                    <p className="mh-channel-meta">
                      {t('food.merchantHome.truth.pausedUntil', { time: formatTime(state.pausedUntil) })}
                    </p>
                  )}
                  {pauses.map((pause) => (
                    <div key={pause.id} className="mh-pause-row">
                      <span>
                        {storeName(pause.locationId)}
                        {' · '}
                        {t('food.merchantHome.truth.pausedUntil', { time: formatTime(pause.pausedUntil) })}
                      </span>
                      {assigned && pause.locationId == null ? (
                        <span className="mh-channel-meta">
                          {t('food.merchantHome.truth.resumeRestaurantWide')}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="mh-btn mh-btn--ghost"
                          disabled={busy === `resume-${channel}-${pause.locationId ?? 'all'}`}
                          onClick={() => resumePause(channel, pause)} data-track="ui.fcaf0acc5f.4"
                        >
                          {t('food.merchantHome.truth.resume')}
                        </button>
                      )}
                    </div>
                  ))}
                  <div className="mh-channel-actions">
                    {state.accepting && (
                      <button type="button" className="mh-btn mh-btn--ghost" onClick={() => openPause(channel)} data-track="ui.fcaf0acc5f.5">
                        {t('food.merchantHome.truth.pause')}
                      </button>
                    )}
                    {!state.accepting && pauses.length === 0 && canGo('settings') && (
                      <button type="button" className="mh-btn mh-btn--ghost" onClick={() => onGoTab('settings')} data-track="ui.fcaf0acc5f.6">
                        {t('food.merchantHome.truth.manageInSettings')}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="mh-card" aria-label={t('food.merchantHome.kpis.title')}>
        <div className="mh-card-head">
          <h3>{t('food.merchantHome.kpis.title')}</h3>
          {kpis.status === 'ok' && (
            <p className="mh-card-meta">
              {t('food.merchantHome.kpis.businessDay', {
                date: kpis.data.businessDate,
                timezone: kpis.data.timezone,
                currency: kpis.data.currencyCode,
              })}
            </p>
          )}
        </div>
        {kpis.status !== 'ok' ? (
          <SectionState t={t} status={kpis.status} />
        ) : (
          <>
            <div className="mh-kpis">
              <div className="mh-kpi">
                <span>{t('food.merchantHome.kpis.sales')}</span>
                <strong>{formatFoodMoney(kpis.data.salesCents, kpis.data.currencyCode)}</strong>
              </div>
              <div className="mh-kpi">
                <span>{t('food.merchantHome.kpis.orders')}</span>
                <strong>{kpis.data.orderCount}</strong>
              </div>
              <div className="mh-kpi">
                <span>{t('food.merchantHome.kpis.avgTicket')}</span>
                <strong>
                  {kpis.data.avgTicketCents == null
                    ? t('food.merchantHome.kpis.notYet')
                    : formatFoodMoney(kpis.data.avgTicketCents, kpis.data.currencyCode)}
                </strong>
              </div>
              <div className="mh-kpi">
                <span>{t('food.merchantHome.kpis.labor')}</span>
                <strong>
                  {kpis.data.labor?.status === 'ok'
                    ? formatPct(kpis.data.labor.pct)
                    : kpis.data.labor?.status === 'forbidden'
                      ? t('food.merchantHome.kpis.managerOnly')
                      : t('food.merchantHome.unknown')}
                </strong>
                {kpis.data.labor?.status === 'ok' && (
                  <small>
                    {t('food.merchantHome.kpis.laborDetail', {
                      cost: formatFoodMoney(kpis.data.labor.costCents, kpis.data.labor.currencyCode || kpis.data.currencyCode),
                      hours: kpis.data.labor.hours,
                    })}
                  </small>
                )}
              </div>
              <div className="mh-kpi">
                <span>{t('food.merchantHome.kpis.foodCost')}</span>
                <strong>
                  {kpis.data.food?.status === 'ok'
                    ? formatPct(kpis.data.food.actualPct)
                    : kpis.data.food?.status === 'forbidden'
                      ? t('food.merchantHome.kpis.managerOnly')
                      : t('food.merchantHome.unknown')}
                </strong>
                {kpis.data.food?.status === 'ok' && (
                  <small>
                    {t('food.merchantHome.kpis.foodDetail', {
                      actual: formatFoodMoney(kpis.data.food.actualCostCents, kpis.data.food.currencyCode || kpis.data.currencyCode),
                      theoretical: formatPct(kpis.data.food.theoreticalPct),
                    })}
                  </small>
                )}
              </div>
            </div>
            {Array.isArray(kpis.data.excludedByCurrency) && kpis.data.excludedByCurrency.length > 0 && (
              <p className="mh-card-meta">{t('food.merchantHome.kpis.excludedCurrency')}</p>
            )}
            {kpis.data.labor?.partial && (
              <p className="mh-partial-note" role="status">
                {kpis.data.labor.missingWageCount > 0
                  ? t('food.merchantHome.kpis.laborMissingWages', {
                    count: kpis.data.labor.missingWageCount,
                  })
                  : t('food.merchantHome.kpis.laborPartial')}
              </p>
            )}
            {kpis.data.food?.partial && (
              <p className="mh-partial-note" role="status">
                {t('food.merchantHome.kpis.foodPartial')}
              </p>
            )}
            {(kpis.data.partialReasons || []).includes('window_mismatch') && (
              <p className="mh-partial-note" role="status">
                {t('food.merchantHome.kpis.windowMismatch')}
              </p>
            )}
          </>
        )}
      </section>

      <div className="mh-grid">
        {renderSection('kitchen', 'food.merchantHome.sections.kitchen.title', (data) => (
          <>
            {statRows([
              [t('food.merchantHome.sections.kitchen.queued'), data.items.queued],
              [t('food.merchantHome.sections.kitchen.preparing'), data.items.preparing],
              [t('food.merchantHome.sections.kitchen.ready'), data.items.ready],
              [t('food.merchantHome.sections.kitchen.held'), data.items.held],
              [t('food.merchantHome.sections.kitchen.delayed'), data.items.delayed],
              [t('food.merchantHome.sections.kitchen.problem'), data.items.problem],
            ])}
            <p className="mh-card-meta">
              {t('food.merchantHome.sections.kitchen.devices', {
                online: data.devices.online,
                paired: data.devices.paired,
              })}
            </p>
          </>
        ), 'kitchen')}
        {renderSection('staff', 'food.merchantHome.sections.staff.title', (data) => (
          <>
            {statRows([
              [t('food.merchantHome.sections.staff.members'), data.activeMembers],
              [t('food.merchantHome.sections.staff.openShifts'), data.openPosShifts],
            ])}
            {data.oldestOpenShiftAt && (
              <p className="mh-card-meta">
                {t('food.merchantHome.sections.staff.oldestShift', { time: formatTime(data.oldestOpenShiftAt) })}
              </p>
            )}
          </>
        ), 'settings')}
        {renderSection('inventory', 'food.merchantHome.sections.inventory.title', (data) => statRows([
          [t('food.merchantHome.sections.inventory.total'), data.totalItems],
          [t('food.merchantHome.sections.inventory.low'), data.lowStockItems],
          [t('food.merchantHome.sections.inventory.out'), data.outOfStockItems],
          [t('food.merchantHome.sections.inventory.expiring'), data.expiringSoonLots],
          [t('food.merchantHome.sections.inventory.expired'), data.expiredQuantity],
        ]), 'inventory')}
        {renderSection('money', 'food.merchantHome.sections.money.title', (data) => (
          <>
            <p className="mh-card-meta">
              {data.connect.connected
                ? t('food.merchantHome.sections.money.connectConnected')
                : t('food.merchantHome.sections.money.connectMissing')}
              {' · '}
              {data.connect.chargesEnabled
                ? t('food.merchantHome.sections.money.chargesOn')
                : t('food.merchantHome.sections.money.chargesOff')}
              {' · '}
              {data.connect.payoutsEnabled
                ? t('food.merchantHome.sections.money.payoutsOn')
                : t('food.merchantHome.sections.money.payoutsOff')}
            </p>
            {Object.keys(data.payouts || {}).length === 0 ? (
              <p className="mh-empty">{t('food.merchantHome.sections.money.noPayouts')}</p>
            ) : (
              <ul className="mh-plain-list">
                {Object.entries(data.payouts).map(([status, entry]) => (
                  <li key={status}>
                    <span>{t(`food.merchantHome.sections.money.payoutStatus.${status}`)}</span>
                    <strong>
                      {entry.amounts.map((amount) => formatFoodMoney(amount.amountCents, amount.currencyCode)).join(' · ')}
                      {` (${entry.count})`}
                    </strong>
                  </li>
                ))}
              </ul>
            )}
          </>
        ), 'money')}
        {renderSection('support', 'food.merchantHome.sections.support.title', (data) => statRows([
          [t('food.merchantHome.sections.support.open'), data.openCases],
          [t('food.merchantHome.sections.support.escalated'), data.escalatedCases],
          [t('food.merchantHome.sections.support.high'), data.highPriorityCases],
          [t('food.merchantHome.sections.support.overdue'), data.overdueCases],
        ]), 'support')}
      </div>

      <div id="in-store-screens" aria-label={t('food.merchantHome.screensLabel')}>
        <ScreenControlCenter key={restaurant.id} restaurantId={restaurant.id} compact />
      </div>

      {pauseDraft && (
        <Modal
          closeLabel={t('food.merchantHome.pauseModal.cancel')}
          title={t('food.merchantHome.pauseModal.title', {
            channel: t(`food.merchantHome.truth.channels.${pauseDraft.channel}`),
          })}
          onClose={() => setPauseDraft(null)}
        >
          <form
            className="mh-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitPause();
            }} data-track="ui.fcaf0acc5f.13"
          >
            {stores.length > 1 && !locationId && (
              <label className="mh-field">
                <span>{t('food.merchantHome.pauseModal.store')}</span>
                <select
                  value={pauseDraft.target}
                  onChange={(event) => setPauseDraft({
                    ...pauseDraft,
                    target: event.target.value,
                    // The acknowledged open-order count belongs to the
                    // previous target; a new target needs a fresh ack.
                    acknowledge: false,
                    serverOpenCount: null,
                  })}
                  required
                >
                  <option value="">{t('food.merchantHome.pauseModal.chooseStore')}</option>
                  {!assigned && (
                    <option value="all">{t('food.merchantHome.pauseModal.allStoresOption')}</option>
                  )}
                  {stores.map((store) => (
                    <option key={store.locationId} value={store.locationId}>{store.name}</option>
                  ))}
                </select>
              </label>
            )}
            <fieldset className="mh-field">
              <legend>{t('food.merchantHome.pauseModal.duration')}</legend>
              <div className="mh-presets">
                {PAUSE_PRESETS.map((minutes) => (
                  <label key={minutes} className="mh-preset">
                    <input
                      type="radio"
                      name="pause-duration"
                      value={minutes}
                      checked={!pauseDraft.customMinutes && Number(pauseDraft.durationMinutes) === minutes}
                      onChange={() => setPauseDraft({ ...pauseDraft, durationMinutes: minutes, customMinutes: '' })} data-track="ui.fcaf0acc5f.14"
                    />
                    <span>{t(`food.merchantHome.pauseModal.minutes${minutes}`)}</span>
                  </label>
                ))}
              </div>
              <label className="mh-field">
                <span>{t('food.merchantHome.pauseModal.customMinutes')}</span>
                <input
                  type="number"
                  min="5"
                  max="4320"
                  value={pauseDraft.customMinutes}
                  onChange={(event) => setPauseDraft({ ...pauseDraft, customMinutes: event.target.value })}
                />
              </label>
            </fieldset>
            <label className="mh-field">
              <span>{t('food.merchantHome.pauseModal.reason')}</span>
              <textarea
                value={pauseDraft.reason}
                onChange={(event) => setPauseDraft({ ...pauseDraft, reason: event.target.value })}
                placeholder={t('food.merchantHome.pauseModal.reasonPlaceholder')}
                minLength={3}
                maxLength={500}
                required
                rows={3}
              />
            </label>
            {(pauseDraft.serverOpenCount != null || knownOpenForChannel(pauseDraft.channel) > 0) && (
              <label className="mh-ack">
                <input
                  type="checkbox"
                  checked={pauseDraft.acknowledge}
                  onChange={(event) => setPauseDraft({ ...pauseDraft, acknowledge: event.target.checked })} data-track="ui.fcaf0acc5f.15"
                />
                <span>
                  {pauseDraft.serverOpenCount != null
                    ? t('food.merchantHome.pauseModal.openOrdersAck', { count: pauseDraft.serverOpenCount })
                    : t('food.merchantHome.pauseModal.openOrdersKnown', {
                      count: knownOpenForChannel(pauseDraft.channel),
                    })}
                </span>
              </label>
            )}
            {pauseDraft.error && <p className="mh-form-error" role="alert">{pauseDraft.error}</p>}
            <div className="mh-modal-actions">
              <button type="button" className="mh-btn mh-btn--ghost" data-modal-close onClick={() => setPauseDraft(null)} data-track="ui.fcaf0acc5f.16">
                {t('food.merchantHome.pauseModal.cancel')}
              </button>
              <button
                type="submit"
                className="mh-btn"
                disabled={busy === 'pause'
                  || pauseDraft.reason.trim().length < 3
                  || (stores.length > 1 && !locationId && !pauseDraft.target)
                  || ((pauseDraft.serverOpenCount != null || knownOpenForChannel(pauseDraft.channel) > 0)
                    && !pauseDraft.acknowledge)} data-track="ui.fcaf0acc5f.17"
              >
                {t('food.merchantHome.pauseModal.submit')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {snoozeDraft && (
        <Modal
          closeLabel={t('food.merchantHome.snoozeModal.cancel')}
          title={t('food.merchantHome.snoozeModal.title', {
            exception: t(`food.merchantHome.exceptions.kinds.${snoozeDraft.exception.kind}`),
          })}
          onClose={() => setSnoozeDraft(null)}
        >
          <form
            className="mh-form"
            onSubmit={(event) => {
              event.preventDefault();
              submitSnooze();
            }} data-track="ui.fcaf0acc5f.18"
          >
            <fieldset className="mh-field">
              <legend>{t('food.merchantHome.snoozeModal.duration')}</legend>
              <div className="mh-presets">
                {SNOOZE_PRESETS.map((minutes) => (
                  <label key={minutes} className="mh-preset">
                    <input
                      type="radio"
                      name="snooze-duration"
                      value={minutes}
                      checked={Number(snoozeDraft.durationMinutes) === minutes}
                      onChange={() => setSnoozeDraft({ ...snoozeDraft, durationMinutes: minutes })} data-track="ui.fcaf0acc5f.19"
                    />
                    <span>{t(`food.merchantHome.snoozeModal.preset${minutes}`)}</span>
                  </label>
                ))}
              </div>
              <p className="mh-card-meta">
                {t('food.merchantHome.snoozeModal.expiry', {
                  time: formatTime(new Date(Date.now() + Number(snoozeDraft.durationMinutes) * 60000).toISOString()),
                })}
              </p>
            </fieldset>
            <label className="mh-field">
              <span>{t('food.merchantHome.snoozeModal.reason')}</span>
              <textarea
                value={snoozeDraft.reason}
                onChange={(event) => setSnoozeDraft({ ...snoozeDraft, reason: event.target.value })}
                placeholder={t('food.merchantHome.snoozeModal.reasonPlaceholder')}
                minLength={3}
                maxLength={500}
                required
                rows={3}
              />
            </label>
            {snoozeDraft.error && <p className="mh-form-error" role="alert">{snoozeDraft.error}</p>}
            <div className="mh-modal-actions">
              <button type="button" className="mh-btn mh-btn--ghost" data-modal-close onClick={() => setSnoozeDraft(null)} data-track="ui.fcaf0acc5f.20">
                {t('food.merchantHome.snoozeModal.cancel')}
              </button>
              <button
                type="submit"
                className="mh-btn"
                disabled={busy === 'snooze' || snoozeDraft.reason.trim().length < 3} data-track="ui.fcaf0acc5f.21"
              >
                {t('food.merchantHome.snoozeModal.submit')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {cancelOrder && (
        <Modal
          closeLabel={t('food.merchantHome.queue.cancelKeep')}
          title={t('food.merchantHome.queue.cancelTitle')}
          onClose={() => setCancelOrder(null)}
        >
          <p>
            {t('food.merchantHome.queue.cancelMessage', {
              order: cancelOrder.queueNumber ?? cancelOrder.id,
              amount: cancelOrder.currencyCode ? formatFoodMoney(cancelOrder.totalCents, cancelOrder.currencyCode) : t('workList.unknown'),
            })}
          </p>
          <div className="mh-modal-actions">
            <button type="button" className="mh-btn mh-btn--ghost" data-modal-close onClick={() => setCancelOrder(null)} data-track="ui.fcaf0acc5f.22">
              {t('food.merchantHome.queue.cancelKeep')}
            </button>
            <button
              type="button"
              className="mh-btn mh-btn--danger"
              disabled={busy === `order-${cancelOrder.id}-cancel`}
              onClick={confirmCancel} data-track="ui.fcaf0acc5f.23"
            >
              {t('food.merchantHome.queue.cancelConfirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
