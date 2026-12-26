import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../../hooks/useAuth';
import { useHasGrant } from '../../../lib/GrantGuard';
import { creditAdminScopeKey,creditAdminEpoch,creditAdminCurrent,parseUnsignedInteger,formatPolicyMoney } from '../../../lib/creditPolicySurface';
import '../../../../styles/CreditAdminExperience.css';
import '../../../../styles/CreditAdminPolicyPages.css';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { createStableIdempotencyKeyStore } from '../creditIdempotency';
import {
  AdminActionDialog,
  CreditSubNav,
  DEFAULT_CURRENCY_OPTIONS,
  Section,
  requestStepupChallengeCode,
  useCreditDialog,
  useCreditPageState,
} from './shared';

function ReservePolicySection({ busy, setBusy, setNotice, setError, currencyOptions, user, refreshVersion }) {
  const { t } = useTranslation('credit');
  // Domain 7 #9: a reserve-policy update queues a pending action, so the
  // maker proves a fresh step-up first; the dialog below collects the code.
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  // ADM-017: this section queues reserve-policy pending actions; the server
  // requires an Idempotency-Key on the maker endpoint.
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());
  const [policies, setPolicies] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [partnerId, setPartnerId] = useState('');
  const [ratioBps, setRatioBps] = useState('');
  const [floorCents, setFloorCents] = useState('');
  const [loadedCurrency,setLoadedCurrency]=useState(null);
  const grant=useHasGrant('manage_financials');
  const canManage=user?.role==='super_admin'||(user?.role==='admin'&&!grant.loading&&grant.allowed);
  const canManageRef=useRef(canManage);canManageRef.current=canManage;
  const epoch=useRef(creditAdminEpoch()).current,alive=useRef(true),seq=useRef(0),lock=useRef(false),dirty=useRef(false);
  const current=()=>alive.current&&creditAdminCurrent(epoch);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;seq.current++;};},[]);
  const partner=partnerId.trim()===''?null:partnerId.trim();
  const validPartner=partner===null||(/^\d+$/.test(partner)&&BigInt(partner)>0n&&BigInt(partner)<=9223372036854775807n);
  const normalizedPartner=validPartner&&partner!==null?BigInt(partner).toString():partner;
  const ready=loadedCurrency===currency&&!loading&&!loadError;
  const selected=ready&&validPartner?policies.find(p=>p.currencyCode===currency&&p.partnerId===normalizedPartner):null;
  useEffect(()=>{
    if(!dirty.current&&ready&&validPartner){
      setRatioBps(selected?.ratioBps==null?'':String(selected.ratioBps));
      setFloorCents(selected?.floorCents==null?'':String(selected.floorCents));
    }
  },[ready,validPartner,selected,normalizedPartner,partnerId,currency]);

  const loadPolicies = useCallback(async () => {
    const requestId=++seq.current;
    setLoading(true);
    setLoadError('');
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/reserve-policies', { params: { currencyCode: currency } });
      if(!current()||requestId!==seq.current)return;
      if(!Array.isArray(response.data?.policies)||response.data.policies.some(p=>p.currencyCode!==currency))throw new Error('Invalid policy response');
      setPolicies(response.data.policies);setLoadedCurrency(currency);
    } catch (err) {
      if(current()&&requestId===seq.current)setLoadError(safeCreditErrorMessage(err, t('adminReservePolicyLoadFailed')));
    } finally {
      if(current()&&requestId===seq.current)setLoading(false);
    }
  }, [currency, t]);

  useEffect(() => { loadPolicies(); }, [loadPolicies,refreshVersion]);
  useEffect(()=>{if(currencyOptions?.length&&!currencyOptions.includes(currency)){seq.current++;setCurrency(currencyOptions[0]);setLoadedCurrency(null);dirty.current=false;setRatioBps('');setFloorCents('');}},[currencyOptions,currency]);

  const queueUpdate = async () => {
    const normalizedCurrency = String(currency || '').trim().toUpperCase();
    const ratio=parseUnsignedInteger(ratioBps,{max:10000});
    const floor=parseUnsignedInteger(floorCents);
    if(lock.current||!ready||!validPartner||!canManageRef.current||!current())return;
    if (!normalizedCurrency) { setError(t('adminReservePolicyFormCurrencyRequired')); return; }
    if (ratio===null) { setError(t('adminReservePolicyValidationHint')); return; }
    if (floor===null) { setError(t('adminReservePolicyValidationHint')); return; }
    lock.current=true;setBusy(true); setNotice(''); setError('');
    try {
      // ADM-017: requestPendingAction requires an Idempotency-Key; without it
      // the server 400s every attempt.
      const policyPayload = {
        currencyCode: normalizedCurrency,
        partnerId: normalizedPartner,
        ratioBps: ratio,
        floorCents: floor,
      };
      // Domain 7 #9: the maker proves a fresh step-up before the update
      // queues; without the code the PUT never goes out.
      const confirmed=await requestDialog({kind:'confirm',title:t('adminReservePolicyUpdateTitle'),description:t('adminReservePolicyConfirm',{scope:normalizedPartner===null?t('adminReservePolicyDefaultScope'):t('adminReservePolicyPartnerScope',{partnerId:normalizedPartner}),currency:normalizedCurrency,ratio,floor:formatPolicyMoney(floor,normalizedCurrency)})});
      if(!confirmed||!current()||!canManageRef.current)return;
      const stepup = await requestStepupChallengeCode({
        requestDialog,
        setNotice,
        setError,
        t,
        actionType: 'pending_action_request',
        description: t('creditStepupConfirmDescription'),
      });
      if (!stepup||!current()||!canManageRef.current) return;
      await adminApi.put('/admin/super/oxsteed-credit/reserve-policies', { ...policyPayload, ...stepup }, {
        headers: { 'Idempotency-Key': idempotencyKeysRef.current.get('credit-reserve-policy', policyPayload) },
      });
      if(!current())return;
      idempotencyKeysRef.current.clear('credit-reserve-policy', policyPayload);
      setNotice(t('adminReservePolicyQueued'));
      await loadPolicies();
    } catch (err) {
      if(current())setError(safeCreditErrorMessage(err, t('adminReservePolicyQueueFailed')));
    } finally { lock.current=false;if(current())setBusy(false); }
  };

  return (<>
    <Section eyebrow={t('adminReservePolicyEyebrow')} title={t('adminReservePolicySectionTitle')} detail={t('adminReservePolicySectionDetail')}>
    {loadError && <div role="alert" aria-live="assertive" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-amber-500/65 bg-amber-500/11 px-4 py-3 text-sm text-fg-amber-strong"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{loadError}</span><button type="button" onClick={loadPolicies} disabled={loading || busy} className="rounded-lg border border-line-amber-400/65 px-3 py-2 text-xs font-semibold text-fg-amber-strong hover:bg-amber-500/10 disabled:opacity-85">{t('adminRetry')}</button></div>}
    <div className={canManage?"mt-5 grid items-start gap-6 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]":"mt-5 grid gap-6"}>
      <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/40 dark:bg-gray-950/40 p-4">
        {canManage&&<h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminReservePolicyUpdateTitle')}</h3>}
        {canManage&&<p className="mt-1 text-xs leading-5 text-fg-gray-muted">{t('adminReservePolicyUpdateDescription')}</p>}
        <div className="mt-4 grid gap-3">
          <label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReservePolicyCurrency')}</span>
            <select aria-label={t('adminReservePolicyCurrency')} value={currency} disabled={busy} onChange={(event)=>{seq.current++;setCurrency(event.target.value);setLoadedCurrency(null);dirty.current=false;setRatioBps('');setFloorCents('');}} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400">{(currencyOptions && currencyOptions.length ? currencyOptions : ['USD']).map((option) => <option key={option}>{option}</option>)}</select>
          </label>
          {canManage&&<><label>
            <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReservePolicyPartner')}</span>
            <input value={partnerId} disabled={busy} onChange={(event)=>{dirty.current=false;setPartnerId(event.target.value);setRatioBps('');setFloorCents('');}} inputMode="numeric" placeholder={t('adminReservePolicyPartnerPlaceholder')} className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none placeholder:text-fg-gray focus:border-line-orange-400" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReservePolicyRatio')}</span>
              <input aria-label={t('adminReservePolicyRatio')} value={ratioBps} disabled={busy||!ready||!validPartner} onChange={(event)=>{dirty.current=true;setRatioBps(event.target.value);}} inputMode="numeric" className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              <span className="mt-1 block text-[11px] leading-4 text-fg-gray">{t('adminReservePolicyRatioHint')}</span>
            </label>
            <label>
              <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">{t('adminReservePolicyFloorMinorUnits',{currency})}</span>
              <input aria-label={t('adminReservePolicyFloorMinorUnits',{currency})} value={floorCents} disabled={busy||!ready||!validPartner} onChange={(event)=>{dirty.current=true;setFloorCents(event.target.value);}} inputMode="numeric" className="w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-sm text-gray-900 dark:text-white outline-none focus:border-line-orange-400" />
              <span className="mt-1 block text-[11px] leading-4 text-fg-gray">{t('adminReservePolicyFloorHint')}</span>
            </label>
          </div>
          <button type="button" disabled={busy||!ready||!validPartner||parseUnsignedInteger(ratioBps,{max:10000})===null||parseUnsignedInteger(floorCents)===null} onClick={queueUpdate} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-sky px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-sky-hover disabled:opacity-85"><ShieldCheck className="h-4 w-4" /> {t('adminReservePolicyQueueUpdate')}</button></>}
        </div>
      </div>
      <div className="ca-table-wrap ca-table-mobile"><table className="ca-table w-full text-start text-sm" role="table"><thead className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted"><tr><th className="px-3 py-3 font-medium">{t('adminReservePolicyScope')}</th><th className="px-3 py-3 font-medium">{t('adminReservePolicyRatioShort')}</th><th className="px-3 py-3 font-medium">{t('adminReservePolicyFloorShort')}</th><th className="px-3 py-3 font-medium">{t('adminReservePolicyCurrencyShort')}</th></tr></thead><tbody className="divide-y divide-gray-200 dark:divide-gray-800">{!ready ? <tr><td colSpan="4" className="px-3 py-10 text-center text-fg-gray-muted">{loadError||t('adminLoading')}</td></tr> : !policies.length ? <tr><td colSpan="4" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminReservePolicyEmpty')}</td></tr> : policies.map((policy) => <tr key={policy.id}><td data-label={t('adminReservePolicyScope')} className="px-3 py-3 text-gray-900 dark:text-white">{policy.partnerId ? t('adminReservePolicyPartnerScope', { partnerId: policy.partnerId }) : <span className="font-semibold text-fg-sky">{t('adminReservePolicyDefaultScope')}</span>}</td><td data-label={t('adminReservePolicyRatioShort')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{policy.ratioBps} bps</td><td data-label={t('adminReservePolicyFloorShort')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{formatPolicyMoney(policy.floorCents, policy.currencyCode)}</td><td data-label={t('adminReservePolicyCurrencyShort')} className="px-3 py-3 font-mono text-[11px] text-fg-gray-muted">{policy.currencyCode}</td></tr>)}</tbody></table></div>
    </div>
  </Section>
  <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
  </>);
}

export default function OxsteedCreditReservesPage(){const {user}=useAuth();return <ReservesWorkspace key={creditAdminScopeKey(user)} user={user}/>;}
function ReservesWorkspace({user}) {
  const { t } = useTranslation('credit');
  const { loading, setLoading, busy, setBusy, error, setError, notice, setNotice, idempotencyKeysRef, loadRequestRef } = useCreditPageState();
  const [overview, setOverview] = useState(null);const [refreshVersion,setRefreshVersion]=useState(0);
  const currencyOptions = overview?.supportedCurrencies?.length ? overview.supportedCurrencies : DEFAULT_CURRENCY_OPTIONS;

  const load = useCallback(async ({ quiet = false } = {}) => {
    const requestId = ++loadRequestRef.current;
    if (!quiet) setLoading(true);
    setError('');
    try {
      const overviewResponse = await adminApi.get('/admin/super/oxsteed-credit/overview');
      if (requestId !== loadRequestRef.current) return;
      setOverview(overviewResponse.data || null);
    } catch (err) {
      if (requestId === loadRequestRef.current) setError(safeCreditErrorMessage(err, t('adminLoadFailed')));
    } finally {
      if (requestId === loadRequestRef.current) setLoading(false);
    }
  }, [t]);

  useEffect(() => { load(); }, [load]);

  return (
    <>
      <main className="credit-admin-experience ca-policy-page mx-auto w-full max-w-[1500px] pb-10">
        <CreditSubNav />
      <header className="rounded-3xl border border-gray-200 dark:border-gray-800 bg-gradient-to-br from-surf-hex-17131d via-surf-hex-111318 to-surf-hex-101923 p-5 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-5">
          <div className="max-w-3xl">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminSuperAdmin')}</p>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight text-gray-900 dark:text-white sm:text-3xl">{t('adminReservePolicyEyebrow')}</h1>
            <p className="mt-2 text-sm leading-6 text-fg-gray dark:text-gray-400">{t('adminReservePolicySectionDetail')}</p>
          </div>
          <button type="button" onClick={() => {setRefreshVersion(v=>v+1);load({ quiet: true });}} disabled={loading || busy} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} /> {t('adminRefresh')}</button>
        </div>
      </header>
      {error && <div role="alert" aria-live="assertive" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/12 px-4 py-3 text-sm text-fg-red"><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 shrink-0" />{error}</span><button type="button" onClick={() => {setRefreshVersion(v=>v+1);load({ quiet: true });}} disabled={loading || busy} className="rounded-lg border border-line-red-400/65 px-3 py-2 text-xs font-semibold text-fg-red-strong hover:bg-red-500/10 disabled:opacity-85">{t('adminRetryDashboard')}</button></div>}
      {notice && <div className="flex items-center gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-4 py-3 text-sm text-fg-emerald"><CheckCircle2 className="h-4 w-4 shrink-0" />{notice}</div>}
      <ReservePolicySection
        busy={busy}
        setBusy={setBusy}
        setNotice={setNotice}
        setError={setError}
        currencyOptions={currencyOptions} user={user} refreshVersion={refreshVersion}
      />
      </main>
    </>
  );
}
