import { Component, createContext, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { currentAuthEpoch } from '../../../api/authSessionEpoch';
import { ACCESS_CHANGED_EVENT } from '../../../hooks/useAccessProjection';
import './g56.css';

const WorkspaceScope = createContext(false);
export const useG56WorkspaceScope = () => useContext(WorkspaceScope);

// Remount the workspace's existing panels when the selected business or
// current access projection changes. This also drops stale local edit/detail
// state without changing the actual authorization or mutation contracts.
export function G56Workspace({ businessId, role, kind, children }) {
  const { t } = useTranslation();
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const reset = () => setGeneration(value => value + 1);
    window.addEventListener(ACCESS_CHANGED_EVENT, reset);
    return () => window.removeEventListener(ACCESS_CHANGED_EVENT, reset);
  }, []);
  const title = t(`bizG56.tabs.${kind}`);
  return (
    <WorkspaceScope.Provider value={true}>
      <div className="g56-workspace" key={JSON.stringify([businessId, role, currentAuthEpoch(), generation])}>
        <header className="g56-workspace-heading"><h2>{title}</h2></header>
        <div className="g56-workspace-panels">{children}</div>
      </div>
    </WorkspaceScope.Provider>
  );
}

// A section can be optional for a role; retain its existing hidden denial
// behavior when requested. Pending and failed reads are not empty records.
export function G56ReadState({ resource, label, block = false, hideDenied = false, children }) {
  const { t } = useTranslation();
  const scoped = useG56WorkspaceScope();
  const message = resource.errorText;
  if (!scoped) return !hideDenied && message ? <p className="g56-error" role="alert">{message}</p> : null;
  if (hideDenied && resource.error === 'noAccess') return null;
  if (!resource.loading && !message) return null;
  const state = resource.loading ? (
    <p role="status" className="g56-state-note">{t('common.loading')}</p>
  ) : (
    <div className="g56-state-error">
      <p className="g56-error" role="alert">{message}</p>
      {resource.error !== 'noAccess' && <button type="button" onClick={resource.refresh} data-track-private>{t('common.retry')}</button>}
    </div>
  );
  return block ? <section className="g56-panel g56-state-panel"><h3>{label}</h3>{state}{children}</section>
    : <div className="g56-state-panel">{label && <h4>{label}</h4>}{state}{children}</div>;
}

// Each existing domain panel keeps its own read and authorization contract.
// A malformed successful response can otherwise throw during rendering and
// take down every independently available panel in this workspace.
class PanelBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    const { title, failure, retry, onDismiss, close } = this.props;
    return <section className="g56-panel g56-state-panel">
      <h3>{title}</h3>
      <div className="g56-state-error">
        <p className="g56-error" role="alert">{failure}</p>
        <button type="button" onClick={() => this.setState({ failed: false })} data-track-private>{retry}</button>
        {onDismiss && <button type="button" onClick={onDismiss} data-track-private>{close}</button>}
      </div>
    </section>;
  }
}
export function G56PanelBoundary({ labelKey, children, onDismiss }) {
  const { t } = useTranslation();
  return <PanelBoundary title={t(labelKey)} failure={t('bizG56.errors.loadError')} retry={t('common.retry')} close={t('common.close')} onDismiss={onDismiss}>{children}</PanelBoundary>;
}

// Preserve native table semantics; when the content is wider than a mobile
// viewport it scrolls inside a labeled, keyboard-focusable region.
export function G56DataTable({ title, children }) {
  return <div className="g56-table-wrap g56-data-table" role="region" aria-label={title} tabIndex={0}>{children}</div>;
}
