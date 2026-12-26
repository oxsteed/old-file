import { createContext, useContext, useId, useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
// Dec 1 audit batch (B17, D-1147): the destructive-confirm pattern is
// shared with the admin area (AdminUserSettingsPage already imports from
// ../../admin); ActionButton confirms through it instead of window.confirm.
import useDestructiveConfirm from '../../admin/hooks/useDestructiveConfirm';
import AccessibleModal from '../AccessibleModal';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';

// Opt-in account dashboard reads: clear stale records on refresh/failure.
export const CurrentCareerReads = createContext(false);

// Shared building blocks for the Careers screens.

/** Localized error text: known server codes first, then the server message. */
export function useCareerErrors() {
  const { t, i18n } = useTranslation();
  return useCallback((err, fallbackKey = 'careers.errors.generic') => {
    const code = err?.response?.data?.code;
    if (code && i18n.exists(`careers.errors.${code}`)) return t(`careers.errors.${code}`);
    // D-3141: known codes localize; unknown failures use translated
    // copy, never raw server English.
    return t(fallbackKey);
  }, [t, i18n]);
}

/** Load data on mount / when deps change; returns { data, loading, error, reload }. */
export function useLoad(loader, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const currentOnly = useContext(CurrentCareerReads);
  const seq = useRef(0), alive = useRef(true);
  const epoch = useRef(currentAuthEpoch()).current;
  const current = () => alive.current && (!currentOnly || isCurrentAuthEpoch(epoch));
  const reload = useCallback(async () => {
    if (!current()) return null;
    const mine = ++seq.current;
    setState((s) => ({ ...s, ...(currentOnly ? { data: null } : {}), loading: true, error: null }));
    try {
      const data = await loader();
      if (current() && mine === seq.current) setState({ data, loading: false, error: null });
      return data;
    } catch (error) {
      if (current() && mine === seq.current) setState((s) => ({ ...s, loading: false, error }));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { alive.current = true; return () => { alive.current = false; seq.current++; }; }, []);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload, setData: (data) => { if (current()) setState((s) => ({ ...s, data })); } };
}

export function Tabs({ tabs, active, onChange, label, panelId }) {
  const tabList = useRef(null);
  useEffect(() => {
    if (!panelId || !tabList.current) return;
    const list = tabList.current;
    let frame;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
      const selected = list.querySelector('[aria-selected="true"]');
      if (!selected) return;
      const a = list.getBoundingClientRect(), b = selected.getBoundingClientRect();
      if (b.left < a.left || b.right > a.right) {
        // scrollIntoView handles browser RTL scroll models; restore the page
        // position because this is navigation within a horizontal strip.
        const top = window.scrollY;
        selected.scrollIntoView({ block:'nearest', inline:'nearest' });
        if (window.scrollY !== top) window.scrollTo({ top, behavior:'instant' });
      }
      });
    };
    reveal();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(reveal) : null;
    observer?.observe(list);
    list.querySelectorAll('[role=tab]').forEach(tab => observer?.observe(tab));
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [active, panelId, tabs.map(tab => tab.badge || '').join('|')]);
  const keyDown = (event) => {
    if (!panelId) return;
    const buttons = [...event.currentTarget.querySelectorAll('[role=tab]')];
    const focused = buttons.indexOf(event.target.closest('[role=tab]'));
    const index = focused >= 0 ? focused : tabs.findIndex(tab => tab.id === active);
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const delta = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : event.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : delta ? (index + delta + tabs.length) % tabs.length : -1;
    if (next < 0) return;
    event.preventDefault();
    onChange(tabs[next].id);
    buttons[next]?.focus();
  };
  return (
    <div ref={tabList} className="ox-careers-tabs" role="tablist" aria-label={label} onKeyDown={keyDown}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          id={panelId ? panelId + '-' + tab.id : undefined}
          aria-controls={panelId}
          tabIndex={panelId ? (active === tab.id ? 0 : -1) : undefined}
          className={`ox-careers-tab${active === tab.id ? ' active' : ''}`}
          onClick={() => onChange(tab.id)} data-track="ui.effb090bb8.1"
         
        >
          {tab.label}
          {tab.badge ? <span className="ox-careers-badge">{tab.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, error, hint, children, htmlFor }) {
  return (
    <div className="ox-careers-field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {hint ? <p className="ox-careers-hint">{hint}</p> : null}
      {error ? <p className="ox-careers-error" role="alert">{error}</p> : null}
    </div>
  );
}

export function Check({ label, checked, onChange, id, disabled }) {
  return (
    <label className="ox-careers-check" htmlFor={id}>
      <input id={id} type="checkbox" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-track="ui.effb090bb8.2" />
      <span>{label}</span>
    </label>
  );
}

/** Yes/No radio pair for lawful application questions. */
export function YesNo({ name, label, value, onChange, error }) {
  const { t } = useTranslation();
  return (
    <fieldset className="ox-careers-yesno">
      <legend>{label}</legend>
      <label className="ox-careers-check">
        <input type="radio" name={name} checked={value === true} onChange={() => onChange(true)} data-track="ui.effb090bb8.3" />
        <span>{t('careers.common.yes')}</span>
      </label>
      <label className="ox-careers-check">
        <input type="radio" name={name} checked={value === false} onChange={() => onChange(false)} data-track="ui.effb090bb8.4" />
        <span>{t('careers.common.no')}</span>
      </label>
      {error ? <p className="ox-careers-error" role="alert">{error}</p> : null}
    </fieldset>
  );
}

export function Notice({ tone = 'info', children }) {
  return <div className={`ox-careers-notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{children}</div>;
}

export function Loading() {
  const { t } = useTranslation();
  return <p className="ox-careers-lead" aria-live="polite">{t('careers.common.loading')}</p>;
}

export function LoadError({ error, onRetry }) {
  const { t } = useTranslation();
  const errorText = useCareerErrors();
  if (!error) return null;
  return (
    <Notice tone="error">
      {errorText(error)}{' '}
      {onRetry ? <button type="button" className="ox-careers-btn" onClick={onRetry} data-track="ui.effb090bb8.5">{t('careers.common.retry')}</button> : null}
    </Notice>
  );
}

export function Empty({ children }) {
  return <p className="ox-careers-empty">{children}</p>;
}

/** Button that runs an async action once at a time. */
export function ActionButton({ onClick, children, primary, danger, disabled, confirm }) {
  const [busy, setBusy] = useState(false), [confirmOpen, setConfirmOpen] = useState(false);
  const dashboard = useContext(CurrentCareerReads), titleId = useId();
  const lock = useRef(false), alive = useRef(true);
  const epoch = useRef(currentAuthEpoch()).current;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const current = () => alive.current && isCurrentAuthEpoch(epoch);
  const errorText = useCareerErrors();
  const { t } = useTranslation();
  const { confirmDestructive, dialog } = useDestructiveConfirm();
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);
  const execute = async (confirmed = false) => {
    if (lock.current || !current() || disabled) return;
    if (dashboard && confirm && !confirmed) { setConfirmOpen(true); return; }
    lock.current = true;
    setBusy(true);
    try {
      if (confirm && !confirmed) {
        const ok = await confirmDestructive({ description: confirm, confirmLabel: typeof children === 'string' ? children : undefined });
        if (!ok || !current()) return;
      }
      await onClick();
    } catch (err) {
      if (current()) toast.error(errorText(err));
    } finally {
      lock.current = false;
      if (current()) setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={`ox-careers-btn${primary ? ' primary' : ''}${danger ? ' danger' : ''}`}
        disabled={disabled || busy} onClick={() => execute()} data-track="ui.effb090bb8.6">{children}</button>
      {dashboard ? <AccessibleModal isOpen={confirmOpen} onClose={closeConfirm} labelledBy={titleId}>
        <div className="mc-confirm">
          <h2 id={titleId}>{children}</h2><p>{confirm}</p>
          <div className="ox-careers-actions"><button type="button" className="ox-careers-btn" onClick={closeConfirm} data-track-private>{t('common.cancel')}</button>
            <button type="button" className={`ox-careers-btn${danger ? ' danger' : ' primary'}`} onClick={() => { closeConfirm(); execute(true); }} data-track-private>{children}</button>
          </div>
        </div>
      </AccessibleModal> : dialog}
    </>
  );
}

export function StageChip({ stage }) {
  const { t } = useTranslation();
  return <span className={`ox-careers-chip stage-${stage}`}>{t(`careers.stage.${stage}`)}</span>;
}

export function Select({ id, value, onChange, options, disabled }) {
  return (
    <select id={id} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

const ERROR_LINKS = {
  identity_verification_required: { to: '/verify-identity', key: 'careers.errors.verifyLink' },
  age_verification_required: { to: '/settings/privacy', key: 'careers.errors.ageLink' },
  account_required: { to: '/join', key: 'careers.errors.joinLink' },
};

/** An error message with the next step when the server names one. */
export function ErrorNotice({ error, fallbackKey }) {
  const { t } = useTranslation();
  const errorText = useCareerErrors();
  if (!error) return null;
  const link = ERROR_LINKS[error?.response?.data?.code];
  return (
    <Notice tone="error">
      {errorText(error, fallbackKey)}
      {link ? <>{' '}<Link to={link.to}>{t(link.key)}</Link></> : null}
    </Notice>
  );
}
