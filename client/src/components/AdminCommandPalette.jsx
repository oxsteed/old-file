/**
 * Admin command palette. Kept in its own module so the public Navbar can
 * import openCommandPalette without pulling adminApi into the customer shell.
 */
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';
import { useMyScopes } from '../admin/lib/GrantGuard';
import { useOneTruthNavAccess } from '../admin/hooks/useOneTruthNavAccess';
import {
  PaletteDialog,
  usePaletteHotkey,
  usePaletteItemsModule,
  usePaletteOpenEvent,
} from './CommandPaletteExperience';

export default function AdminCommandPalette({ initialOpen = false }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { scopes } = useMyScopes();
  const { hasAccess: hasOneTruthAccess } = useOneTruthNavAccess();
  const [open, setOpen] = useState(initialOpen);
  const { module: itemsModule, loadError: moduleLoadError, retryLoad: retryModuleLoad } = usePaletteItemsModule();

  const toggle = useCallback(() => setOpen((value) => !value), []);
  usePaletteHotkey(toggle);
  const close = useCallback(() => setOpen(false), []);
  const openFromEvent = useCallback(() => setOpen(true), []);
  usePaletteOpenEvent(openFromEvent);

  const items = useMemo(() => itemsModule ? itemsModule.buildAdminItems(t, {
    isSuper: user?.role === 'super_admin',
    scopes: Array.isArray(scopes) ? scopes : [],
    hasOneTruthAccess,
  }) : [], [itemsModule, t, user, scopes, hasOneTruthAccess]);

  return <PaletteDialog open={open} onClose={close} items={items} loading={!itemsModule && !moduleLoadError} itemsApi={itemsModule} loadError={moduleLoadError} onRetryLoad={retryModuleLoad} />;
}
