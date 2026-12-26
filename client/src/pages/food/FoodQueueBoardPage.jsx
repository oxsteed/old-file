// OxSteed Food - public "now serving" queue board (McDonald's-style wall
// display). No auth: pointed at a TV/projector facing the dining room.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Clock, CheckCircle2 } from 'lucide-react';
import { getFoodQueueBoard } from '../../api/food';
import { subscribeRestaurantDisplay } from '../../api/restaurantDisplaySocket';
import { FoodConnBadge } from './foodShared';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import DisplayFullscreenToggle from '../../components/DisplayFullscreenToggle';
import DisplayOfflineBanner from '../../components/DisplayOfflineBanner';
import DisplayInstallPrompt from '../../components/DisplayInstallPrompt';
import DisplayPairingCode from '../../components/DisplayPairingCode';
import { useFullscreen } from '../../hooks/useFullscreen';
import { useWakeLock } from '../../hooks/useWakeLock';
import { useDisplayPoller } from '../../hooks/useDisplayPoller';
import { useReadyChime } from '../../hooks/useReadyChime';
import { detectDisplayStandalone } from '../../utils/displayInstall';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './DeviceServiceScreens.css';

const POLL_MS = 5000;

export default function FoodQueueBoardPage({managedBoard=null,managedStatus='online',managedTenantVisible=false}) {
  const { restaurantId } = useParams();
  const { t, i18n } = useTranslation();
  const rootRef = useRef(null);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(false);
  const [lastFeedAt, setLastFeedAt] = useState(null);
  const [newlyReady, setNewlyReady] = useState([]);
  const readyRef = useRef([]);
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
  const { soundEnabled, audioBlocked, enableSound, disableSound, playChime } = useReadyChime();

  const load = useCallback(() => {
    const request = managedBoard
      ? Promise.resolve(managedBoard)
      : getFoodQueueBoard(restaurantId);
    return request
      .then((data) => {
        const nextReady = data?.ready || [];
        const previous = new Set(readyRef.current.map(String));
        const additions = nextReady.filter((number) => !previous.has(String(number)));
        readyRef.current = nextReady;
        if (additions.length) {
          setNewlyReady(additions.map(String));
          playChime();
          window.setTimeout(() => setNewlyReady([]), 5000);
        }
        setBoard(data);
        if (!managedBoard) setLastFeedAt(Date.now());
        setError(false);
      })
      .catch((fetchError) => {
        setError(true);
        throw fetchError;
      });
  }, [playChime, restaurantId, managedBoard]);

  // Steady poll while healthy, exponential backoff while failing; the board
  // keeps rendering its last-known state and the banner shows offline.
  const { offline } = useDisplayPoller(load, { intervalMs: POLL_MS });

  useEffect(() => {
    if (managedBoard) return undefined;
    // Live updates (instant) layered over the poll (fallback). Routed through
    // the poller so a successful push refresh also clears the offline state.
    return subscribeRestaurantDisplay(restaurantId, () => load().catch(() => {}));
  }, [load, restaurantId, managedBoard]);

  const showOffline = offline || (managedBoard ? managedStatus !== 'online' : error);

  return (
    <div className="fd-screen ox-density-kiosk food-experience food-experience--device fd-queue-experience" ref={rootRef}>
      <div className="fd-screen-header food-device-masthead">
        {managedTenantVisible ? <h2 className="fd-screen-title">{t('food.queue.title')}</h2> : (
        <TenantIdentity
          name={board?.restaurant?.display_name}
          logoUrl={board?.restaurant?.logo_url}
          size="lg"
          workspaceLabel={t('food.queue.title')}
        />
        )}
        <span className="fd-queue-live">
          {board ? <FoodConnBadge ok={!showOffline} okLabel={t('food.merchantHome.shell.online')} badLabel={t('food.kds.reconnecting')} /> : <span role="status">{t(error ? 'food.common.loadError' : 'food.common.loading')}</span>}
          {lastFeedAt && <span className="fd-kds-meta">{t('food.merchantHome.asOf', { time: new Date(lastFeedAt).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' }) })}</span>}
        </span>
        {audioBlocked && soundEnabled ? (
          <button
            type="button"
            className="fd-display-sound-blocked"
            onClick={enableSound} data-track="ui.409dd8845b.1"
          >
            {t('display.sound.blocked')}
          </button>
        ) : (
          <button
            type="button"
            className="fd-queue-sound-toggle"
            onClick={() => (soundEnabled ? disableSound() : enableSound())} data-track="ui.409dd8845b.2"
          >
            {soundEnabled ? t('food.queue.soundOn') : t('food.queue.enableSound')}
          </button>
        )}

      </div>
      {error && <p className="fd-kds-meta">{t('food.common.loadError')}</p>}
      <div className="fd-queue-grid">
        <div className="fd-queue-col fd-preparing">
          <header className="fd-queue-lane-head"><Clock size={42} aria-hidden="true" /><div><h2>{t('food.queue.preparing')}</h2><p>{t('food.queue.preparingHint')}</p></div></header>
          <div className="fd-queue-numbers">
            {(board?.preparing || []).map((n) => (
              <span key={n} className="fd-queue-number"><bdi data-queue-prefix={!String(n).startsWith('#') ? 'true' : undefined}>{n}</bdi></span>
            ))}
            {(board?.preparing || []).length === 0 && (
              <p className="fd-kds-meta">{board ? t('food.queue.none') : t(error ? 'food.common.loadError' : 'food.common.loading')}</p>
            )}
          </div>
        </div>
        <div className="fd-queue-col fd-ready">
          <header className="fd-queue-lane-head"><CheckCircle2 size={42} aria-hidden="true" /><div><h2>{t('food.queue.ready')}</h2><p>{t('food.queue.readyHint')}</p></div></header>
          <div className="fd-queue-numbers">
            {(board?.ready || []).map((n) => (
              <span
                key={n}
                className={`fd-queue-number ${newlyReady.includes(String(n)) ? 'fd-queue-number-new' : ''}`}
              ><bdi data-queue-prefix={!String(n).startsWith('#') ? 'true' : undefined}>{n}</bdi></span>
            ))}
            {(board?.ready || []).length === 0 && (
              <p className="fd-kds-meta">{board ? t('food.queue.none') : t(error ? 'food.common.loadError' : 'food.common.loading')}</p>
            )}
          </div>
        </div>
      </div>
      {!managedBoard && <PoweredByOxSteed className="fd-device-credit" />}
      <DisplayOfflineBanner offline={showOffline} />
      <DisplayFullscreenToggle targetRef={rootRef} />
      <DisplayInstallPrompt />
      <DisplayPairingCode />
    </div>
  );
}
