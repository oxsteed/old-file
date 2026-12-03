import { useCallback, useRef, useState } from 'react';
import ConfirmDialog from '../admin/lib/ConfirmDialog';

/**
 * Promise-style wrapper over the shared ConfirmDialog so a page can replace
 * window.confirm without restructuring its handler:
 *
 *   const { confirm, dialog } = useConfirmDialog();
 *   if (!(await confirm({ title, message, confirmLabel, danger }))) return;
 *   ...render {dialog} once near the root of the component.
 */
export default function useConfirmDialog() {
  const [options, setOptions] = useState(null);
  const resolverRef = useRef(null);
  const confirmedRef = useRef(false);

  const confirm = useCallback((next) => new Promise((resolve) => {
    resolverRef.current = resolve;
    confirmedRef.current = false;
    setOptions(next || {});
  }), []);

  const handleConfirm = useCallback(() => {
    confirmedRef.current = true;
  }, []);

  const handleClose = useCallback(() => {
    setOptions(null);
    if (resolverRef.current) {
      resolverRef.current(confirmedRef.current);
      resolverRef.current = null;
    }
    confirmedRef.current = false;
  }, []);

  const dialog = (
    <ConfirmDialog
      open={options !== null}
      title={options?.title}
      message={options?.message}
      confirmLabel={options?.confirmLabel}
      cancelLabel={options?.cancelLabel}
      danger={Boolean(options?.danger)}
      onConfirm={handleConfirm}
      onClose={handleClose}
    />
  );

  return { confirm, dialog };
}
