import { useEffect } from 'react';
import { resolveMessageShortcut } from '../components/messaging/msgSearchUtils';

// Keyboard shortcuts for message search (item 70; D-1522).
//   Ctrl/Cmd+K focuses the conversation list search.
//   Ctrl/Cmd+F opens in-thread search when a thread is open.
// Item 81 (arrow/Enter/Esc navigation) belongs to slice I, which extends
// this hook; this hook intentionally binds only K and F.
//
// `listSearchRef` is a ref to the list search input element.
// `onOpenThreadSearch` is called when Ctrl/Cmd+F fires with a thread open.
export default function useMessageShortcuts({ listSearchRef = null, onOpenThreadSearch = null, onOpenListSearch = null, threadOpen = false } = {}) {
  useEffect(() => {
    const onKeyDown = (event) => {
      const action = resolveMessageShortcut(event, { threadOpen });
      if (!action) return;
      if (action === 'list') {
        event.preventDefault();
        // The list search row starts closed in the v2 shell; opening it
        // first, then focusing, keeps Ctrl/Cmd+K working.
        onOpenListSearch?.();
        const focusInput = () => {
          const input = listSearchRef?.current
            || document.getElementById('msg-list-search-input');
          if (input) {
            input.focus();
            input.select?.();
          }
        };
        focusInput();
        setTimeout(focusInput, 0);
        return;
      }
      if (action === 'thread') {
        event.preventDefault();
        onOpenThreadSearch?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [listSearchRef, onOpenThreadSearch, onOpenListSearch, threadOpen]);
}
