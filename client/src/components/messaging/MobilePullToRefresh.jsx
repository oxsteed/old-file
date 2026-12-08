import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { shouldTriggerRefresh } from './msgMobileUtils';
import './MsgMobile.css';

const PULL_THRESHOLD_PX = 70;

/**
 * Slice J, item 92: pull-to-refresh on the conversation list (touch
 * only). The gesture arms only when the nearest scrollable ancestor is
 * already at the top, so a normal scroll-up never triggers a refresh.
 * The caller owns the actual refresh; this wrapper only reports the pull.
 */
export default function MobilePullToRefresh({ onRefresh, refreshing = false, children }) {
  const { t } = useTranslation();
  const containerRef = useRef(null);
  const touchStartYRef = useRef(null);
  const [pullDistance, setPullDistance] = useState(0);

  const scrollAncestor = () => {
    let element = containerRef.current;
    while (element) {
      if (element.scrollHeight > element.clientHeight + 1) return element;
      element = element.parentElement;
    }
    return null;
  };

  const handleTouchStart = (event) => {
    if (event.touches.length !== 1) return;
    touchStartYRef.current = event.touches[0].clientY;
  };

  const handleTouchMove = (event) => {
    if (touchStartYRef.current == null || refreshing) return;
    const scroller = scrollAncestor();
    if (scroller && scroller.scrollTop > 0) return;
    const distance = event.touches[0].clientY - touchStartYRef.current;
    if (distance > 0) {
      setPullDistance(distance);
    } else {
      setPullDistance(0);
    }
  };

  const handleTouchEnd = () => {
    const distance = pullDistance;
    touchStartYRef.current = null;
    setPullDistance(0);
    if (shouldTriggerRefresh(distance, PULL_THRESHOLD_PX) && !refreshing) {
      onRefresh?.();
    }
  };

  const state = pullDistance >= PULL_THRESHOLD_PX
    ? 'release'
    : pullDistance > 0
      ? 'pull'
      : 'idle';

  return (
    <div
      ref={containerRef}
      className="msg-pull-refresh"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
    >
      <div
        className={`msg-pull-indicator msg-pull-${state}${refreshing ? ' msg-pull-refreshing' : ''}`}
        role="status"
        aria-hidden={state === 'idle' && !refreshing}
      >
        <RefreshCw size={16} aria-hidden />
        <span>
          {refreshing
            ? t('msgMobile.refreshing')
            : state === 'release'
              ? t('msgMobile.releaseToRefresh')
              : t('msgMobile.pullToRefresh')}
        </span>
      </div>
      {children}
    </div>
  );
}
