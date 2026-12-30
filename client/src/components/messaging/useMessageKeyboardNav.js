import { isImeComposing } from '../../utils/keyboardInput.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { moveListIndex } from './messageKeyboardNav';

/**
 * Slice I (item 81): full keyboard navigation for the conversation list.
 * ArrowUp/ArrowDown move the focused row, Enter opens it, Escape returns to
 * the list (closes the open thread). Ctrl/Cmd+K and Ctrl/Cmd+F belong to
 * slice G's useMessageShortcuts hook and are deliberately not handled here.
 *
 * The workspace owns the focused index so the list and the thread agree on
 * which row focus returns to after Escape.
 */
export function useMessageKeyboardNav({
  items = [],
  selectedId = null,
  hasThread = false,
  onSelect,
  onCloseThread,
}) {
  const count = items.length;
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => String(item?.id) === String(selectedId))
  );
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex);
  const listRef = useRef(null);

  useEffect(() => {
    setFocusedIndex(selectedIndex);
  }, [selectedId, selectedIndex]);

  useEffect(() => {
    // Only move DOM focus when focus is already inside the list (arrow-key
    // navigation). Never steal focus on mount or on a mouse click elsewhere.
    if (!listRef.current?.contains(document.activeElement)) return;
    const el = listRef.current?.querySelector?.(
      `[data-conv-index="${focusedIndex}"]`
    );
    if (el && document.activeElement !== el) el.focus({ preventScroll: false });
  }, [focusedIndex]);

  const handleListKeyDown = useCallback((event) => {
    if (!count || isImeComposing(event)) return;
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault();
      setFocusedIndex((current) => moveListIndex({ current, count, key }));
      return;
    }
    if (key === 'Enter') {
      const target = items[focusedIndex];
      if (target) {
        event.preventDefault();
        onSelect?.(target);
      }
    }
  }, [count, focusedIndex, items, onSelect]);

  const handleThreadKeyDown = useCallback((event) => {
    if (!isImeComposing(event) && event.key === 'Escape' && hasThread) {
      event.preventDefault();
      onCloseThread?.();
    }
  }, [hasThread, onCloseThread]);

  return { focusedIndex, setFocusedIndex, listRef, handleListKeyDown, handleThreadKeyDown };
}
