import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ESTIMATED_MESSAGE_HEIGHT,
  averageMeasuredHeight,
  computeOffsets,
  computeVisibleRange,
} from './msgMobileUtils';
import './MsgMobile.css';

/**
 * Slice J, item 94: message list virtualization. Only the bubbles around
 * the viewport mount; the rest is represented by top and bottom spacers so
 * the scrollbar and scroll positions stay honest.
 *
 * Heights are estimated first, then refined as rows measure themselves
 * (ResizeObserver on each mounted row). The estimate for unmeasured rows
 * tracks the running average of measured heights, so long threads converge
 * instead of drifting.
 *
 * The scroll container lives in ConversationThread (threadRef); this
 * component only renders inside it.
 */
export default function VirtualizedMessageList({
  messages = [],
  renderMessage,
  scrollContainerRef,
  overscan = 5,
  estimatedHeight = ESTIMATED_MESSAGE_HEIGHT,
}) {
  const heightsRef = useRef({});
  const [measuredVersion, setMeasuredVersion] = useState(0);
  const [viewport, setViewport] = useState({ scrollTop: 0, height: 600 });
  const rowRefs = useRef(new Map());

  const count = messages.length;

  const offsets = useMemo(() => {
    const measuredAverage = averageMeasuredHeight(heightsRef.current);
    const estimate = measuredAverage || estimatedHeight;
    return computeOffsets(
      messages.map((message) => heightsRef.current[message.id]),
      count,
      estimate,
    );
    // Recompute when the list changes or a measurement lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, count, measuredVersion, estimatedHeight]);

  const range = useMemo(
    () => computeVisibleRange({
      offsets,
      scrollTop: viewport.scrollTop,
      viewportHeight: viewport.height,
      overscan,
    }),
    [offsets, viewport, overscan],
  );

  const measureRow = useCallback((id, element) => {
    if (!element) {
      rowRefs.current.delete(id);
      return;
    }
    rowRefs.current.set(id, element);
    const height = element.offsetHeight;
    if (Number.isFinite(height) && height > 0 && heightsRef.current[id] !== height) {
      heightsRef.current[id] = height;
      setMeasuredVersion((version) => version + 1);
    }
  }, []);

  useEffect(() => {
    const container = scrollContainerRef?.current;
    if (!container) return undefined;
    const update = () => {
      setViewport({ scrollTop: container.scrollTop, height: container.clientHeight || 600 });
    };
    update();
    container.addEventListener('scroll', update, { passive: true });
    const observer = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(update)
      : null;
    observer?.observe(container);
    return () => {
      container.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [scrollContainerRef]);

  // Keep measurements fresh when a mounted row changes size (image loads,
  // edited text, reaction row appearing).
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const id = entry.target?.dataset?.msgVirtualId;
        if (!id) continue;
        const height = entry.target.offsetHeight;
        if (Number.isFinite(height) && height > 0 && heightsRef.current[id] !== height) {
          heightsRef.current[id] = height;
          changed = true;
        }
      }
      if (changed) setMeasuredVersion((version) => version + 1);
    });
    for (const element of rowRefs.current.values()) observer.observe(element);
    return () => observer.disconnect();
  }, [range.start, range.end, measuredVersion]);

  const topSpacer = offsets[range.start] || 0;
  const bottomSpacer = Math.max(offsets[count] - offsets[range.end], 0);
  const visible = messages.slice(range.start, range.end);

  return (
    <div className="msg-virtual-list" data-visible-start={range.start} data-visible-end={range.end}>
      {topSpacer > 0 && (
        <div
          className="msg-virtual-spacer"
          style={{ '--msg-spacer-height': `${topSpacer}px` }}
          aria-hidden="true"
        />
      )}
      {visible.map((message, index) => {
        const absoluteIndex = range.start + index;
        return (
          <div
            key={message.id}
            data-msg-virtual-id={message.id}
            ref={(element) => measureRow(message.id, element)}
            className="msg-virtual-row"
          >
            {renderMessage(message, absoluteIndex)}
          </div>
        );
      })}
      {bottomSpacer > 0 && (
        <div
          className="msg-virtual-spacer"
          style={{ '--msg-spacer-height': `${bottomSpacer}px` }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
