// Groups 5-6 shared panel state: auth-epoch-safe load + mutate with reload.
// The server is authoritative; a 403/404 clears the panel.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../../api/authSessionEpoch';
import { ACCESS_CHANGED_EVENT } from '../../../hooks/useAccessProjection';
import { createMessageRequestId } from '../../../lib/messageRequestId';
import { useG56WorkspaceScope } from './G56Workspace';

export const requestId = () => createMessageRequestId();

// D-2034: format cents in the business currency the server reports. When
// the business has no currency set, show the plain amount instead of
// inventing USD (global-first; a wrong currency label is worse than none).
export function moneyFmt(cents, currency, lang) {
  if(cents == null || !Number.isFinite(Number(cents))) return "—";
  const value = Number(cents) / 100;
  if (currency) {
    try { return new Intl.NumberFormat(lang, { style: 'currency', currency }).format(value); } catch { /* fall through */ }
  }
  return new Intl.NumberFormat(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

// Locale-aware amount input (global-first), mirroring the server menu
// import parser: decimal comma or point, the other separator or spaces as
// thousands grouping (12,50 / 1.234,56 / 1,234.56). A lone separator with
// exactly three trailing digits is ambiguous and returns null.
export function parseAmountInput(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim().replace(/[\s\u00a0\u202f]/g, '').replace(/[$€£¥₹]/g, '');
  if (!t || !/^\d[\d.,]*$/.test(t) || /[.,]$/.test(t)) return null;
  const groupOk = (parts) => parts[0].length >= 1 && parts[0].length <= 3 && parts.slice(1).every((x) => x.length === 3);
  const hasDot = t.includes('.'); const hasComma = t.includes(',');
  let normalized = null;
  if (hasDot && hasComma) {
    const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ',';
    const thou = dec === '.' ? ',' : '.';
    const [intPart, fracPart, ...rest] = t.split(dec);
    if (rest.length || !/^\d+$/.test(fracPart) || !groupOk(intPart.split(thou))) return null;
    normalized = `${intPart.split(thou).join('')}.${fracPart}`;
  } else if (hasDot || hasComma) {
    const parts = t.split(hasDot ? '.' : ',');
    if (parts.length > 2) {
      if (!groupOk(parts)) return null;
      normalized = parts.join('');
    } else if (parts[1].length === 3 && parts[0].length <= 3 && !/^0+$/.test(parts[0])) return null;
    else normalized = `${parts[0]}.${parts[1]}`;
  } else normalized = t;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function useBizG56(url, section) {
  const { t, i18n } = useTranslation();
  const tr = useCallback((key, vars) => t(`bizG56.${section}.${key}`, vars), [t, section]);
  const common = useCallback((key, vars) => t(`bizG56.common.${key}`, vars), [t]);
  const scoped = useG56WorkspaceScope();
  const epoch = useRef(currentAuthEpoch());
  const gen = useRef(0);
  const scope = useRef({ mounted: true, url, version: 0 });
  if (scope.current.url !== url) {
    scope.current.url = url;
    scope.current.version++;
  }
  useEffect(() => {
    scope.current.mounted = true;
    return () => { scope.current.mounted = false; };
  }, []);
  const [data, setData] = useState(null);
  const [settledUrl, setSettledUrl] = useState(null);
  const [settledReload, setSettledReload] = useState(null);
  const [error, setError] = useState('');
  const [errorDetail, setErrorDetail] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload(v => v + 1), []);
  useEffect(() => { if (scoped) setBusy(false); }, [scoped, url]);
  useEffect(() => {
    if (!url) return undefined;
    let cancelled = false; const seq = ++gen.current;
    api.get(url).then(({ data: value }) => {
      if (!cancelled && seq === gen.current && isCurrentAuthEpoch(epoch.current)) {
        const malformed = scoped && (!value || typeof value !== 'object');
        setData(malformed ? null : value);
        setError(malformed ? 'loadError' : '');
        setSettledUrl(url); setSettledReload(reload);
      }
    }).catch(err => {
      if (!cancelled && seq === gen.current && isCurrentAuthEpoch(epoch.current)) { setData(null); setError([403, 404].includes(err.response?.status) ? 'noAccess' : 'loadError'); setSettledUrl(url); setSettledReload(reload); }
    });
    return () => { cancelled = true; };
  }, [url, reload, scoped]);
  useEffect(()=>{
    if(!scoped||!url)return;
    const biz=/^\/businesses\/([^/]+)\//.exec(url)?.[1];
    if(!biz)return;
    const changed=event=>{if(String(event.detail?.businessId)===String(biz)&&event.detail?.source!==url)refresh();};
    window.addEventListener('business:operations-changed',changed);
    return()=>window.removeEventListener('business:operations-changed',changed);
  },[scoped,url,refresh]);
  useEffect(() => {
    const revoke = () => { gen.current++; if (scoped) scope.current.version++; setData(null); refresh(); };
    window.addEventListener(ACCESS_CHANGED_EVENT, revoke);
    return () => window.removeEventListener(ACCESS_CHANGED_EVENT, revoke);
  }, [refresh, scoped]);
  const send = useCallback(async (method, path, body) => {
    if (busy) return null;
    const actionVersion = scope.current.version;
    const current = () => !scoped || (scope.current.mounted && scope.current.version === actionVersion && scope.current.url === url && isCurrentAuthEpoch(epoch.current));
    if (!current()) return null;
    setBusy(true); setError(''); setErrorDetail(null); setNotice('');
    try {
      const { data: value } = await api[method](path, body);
      if (!current()) return null;
      if (isCurrentAuthEpoch(epoch.current)) { setNotice('saved'); refresh();const biz=/^\/businesses\/([^/]+)\//.exec(url||path)?.[1];if(biz)window.dispatchEvent(new CustomEvent('business:operations-changed',{detail:{businessId:biz,source:url}})); }
      return value ?? true;
    } catch (err) {
      if (current() && isCurrentAuthEpoch(epoch.current)) {
        const code = err.response?.data?.code || err.response?.data?.error?.code;
        setError(err.response?.status === 409 ? (code || 'conflict') : (code || 'saveError'));
        setErrorDetail(err.response?.data || null);
      }
      return null;
    } finally { if (current()) setBusy(false); }
  }, [busy, refresh, scoped, url]);
  const time = useCallback(v => (v ? new Date(v).toLocaleString(i18n.language) : ''), [i18n.language]);
  const currentUrl = !scoped || (settledUrl === url && isCurrentAuthEpoch(epoch.current));
  const currentError = currentUrl ? error : '';
  const loading = Boolean(scoped && url && (!currentUrl || (!data && settledReload !== reload)));
  const errorText = currentError ? t(`bizG56.errors.${currentError}`, { defaultValue: t('bizG56.errors.saveError') }) : '';
  return { t, tr, common, data: currentUrl ? data : null, error: currentError, errorDetail: currentUrl ? errorDetail : null,
    errorText, notice: currentUrl ? notice : '', loading, busy, send, refresh, time };
}
