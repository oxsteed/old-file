import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import { useHasGrant } from '../lib/GrantGuard';
import { AdminActionDialog,useCreditDialog } from './super/oxsteedCredit/shared';
import { lenderScopeKey,useLenderCurrent,formatUsdCents,exactLenderMinor,parseLenderUsdCents,safeLenderInteger } from '../../pages/lender/LenderShared';
import {
  approveLenderInviteSend,
  approveLenderPayoutRelease,
  approveLenderRaiseOpen,
  approveLenderWithdrawal,
  closeLenderRaise,
  confirmLenderProofFunding,
  createLenderRaise,
  fetchLenderAudit,
  fetchLenderDirectory,
  fetchLenderOversight,
  fetchLenderPayoutSweepFailures,
  proposeLenderInvite,
  queueLenderPayoutRelease,
  rejectLenderPayoutRelease,
  rejectLenderProof,
  rejectLenderWithdrawal,
  revokeLenderInvite,
  submitLenderRaiseOpen,
} from '../../api/adminLender';
import {
  buildQueueItems, computeKpis, diditLabel, filterLenders,
} from '../lib/lenderOversightModel';
import LenderProofDownload from './LenderProofDownload';
import SectionLoadError from '../../components/SectionLoadError';

const OV = 'lender.admin.ov';
const btn = 'rounded-lg border border-orange-600/60 px-2.5 py-1.5 text-xs font-semibold text-orange-800 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:border-orange-500/60 dark:text-orange-200';
const btnSolid = 'rounded-lg border border-orange-700 bg-solid-orange px-2.5 py-1.5 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85';
const btnDanger = 'rounded-lg border border-red-600/50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:text-red-300';
const panel = 'lender-card';
const input = 'lender-input';
const muted = 'text-fg-gray dark:text-gray-400';
const faint = 'text-fg-gray-muted';

const TYPE_STYLE = {
  invite: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  raiseOpen: 'bg-orange-500/10 text-orange-800 dark:text-orange-300',
  proof: 'bg-purple-500/10 text-purple-800 dark:text-purple-300',
  duePayout: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300',
  payout: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  withdrawal: 'bg-sky-500/10 text-sky-800 dark:text-sky-300',
};
const STATUS_STYLE = {
  active: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  verified: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  suspended: 'bg-red-500/10 text-red-700 dark:text-red-300',
  pending_activation: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300',
  required: 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300',
};

const cents=formatUsdCents;
const itemAmount=i=>i.type==='invite'?null:i.type==='raiseOpen'?i.raw.goal_cents:i.raw.amount_cents;
const sumExact=(rows,key)=>{const values=rows.map(r=>exactLenderMinor(r[key]));return values.some(v=>v===null||v<0n)?null:values.reduce((a,v)=>a+v,0n);};
const countValue=v=>exactLenderMinor(v)===null?'—':String(v);
const grantFor={invite:'participation',raiseOpen:'raises',proof:'funding',duePayout:'payouts',payout:'payouts',withdrawal:'withdrawals'};
function when(v) {
  return v ? new Date(v).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
function day(v) {
  return v ? new Date(v).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—';
}
const shortId = (id) => String(id || '').slice(0, 8);

function Badge({ className = '', children }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold ${className}`}>{children}</span>;
}

export default function LenderOversight(){const {user}=useAuth();return <LenderOversightBody key={lenderScopeKey(user)} user={user}/>;}
function LenderOversightBody({user}){
  const { t } = useTranslation();
  const userId=user?.id;
  const participation=useHasGrant('review_lender_participation'),raisesGrant=useHasGrant('review_lender_raises'),funding=useHasGrant('review_lender_funding'),payouts=useHasGrant('review_lender_payouts'),withdrawals=useHasGrant('review_lender_withdrawals');
  const granted=grant=>Boolean(userId&&!grant.loading&&grant.allowed);
  const grants={participation:granted(participation),raises:granted(raisesGrant),funding:granted(funding),payouts:granted(payouts),withdrawals:granted(withdrawals)};
  const grantsRef=useRef(grants);grantsRef.current=grants;
  const current=useLenderCurrent(grants.participation),sessionCurrent=useLenderCurrent(true),lock=useRef(false),sequences=useRef({}),readyRef=useRef({});
  const {dialog,requestDialog,resolveDialog}=useCreditDialog();
  const [sectionReady,setSectionReady]=useState({});
  const [sectionLoading,setSectionLoading]=useState({});

  const [snapshot, setSnapshot] = useState(null);
  const [lenders, setLenders] = useState(null);
  const [audit, setAudit] = useState([]);
  const [sweepFailures, setSweepFailures] = useState([]);
  const [sweepRequesterConfigured, setSweepRequesterConfigured] = useState(null);
  const [error, setError] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [message, setMessage] = useState(null);
  const [tab, setTab] = useState('all');
  const [selectedKey, setSelectedKey] = useState(null);
  const [selectedLender, setSelectedLender] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [lenderStatus, setLenderStatus] = useState('all');
  const [lenderQuery, setLenderQuery] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [showRaise, setShowRaise] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [raiseTitle, setRaiseTitle] = useState('');
  const [raiseGoal, setRaiseGoal] = useState('');
  const [raiseRateBps, setRaiseRateBps] = useState('');
  const [raiseTermMonths, setRaiseTermMonths] = useState('');
  const [draftRaiseId, setDraftRaiseId] = useState(null);
  const [draftStatus,setDraftStatus]=useState(null);

  // D-3132: directory, audit, and sweep failures settle on their own;
  // named with exact retry, stale rows stay, never false-empty or
  // all-clear. Raw server English never reaches the user.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: true }));
  const clearSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: false }));
  const beginRead=name=>{const seq=(sequences.current[name]||0)+1;sequences.current[name]=seq;readyRef.current[name]=false;setSectionReady(r=>({...r,[name]:false}));setSectionLoading(r=>({...r,[name]:true}));return seq;};
  const matches=(name,seq)=>current()&&sequences.current[name]===seq;
  const finishRead=(name,seq,ok)=>{if(!matches(name,seq))return;readyRef.current[name]=ok;setSectionReady(r=>({...r,[name]:ok}));setSectionLoading(r=>({...r,[name]:false}));};
  const readArray=value=>{if(!Array.isArray(value))throw Error('invalid records');return value;};
  const loadLenders=useCallback(async()=>{if(!grants.participation)return;const seq=beginRead('lenders');try{const rows=readArray(await fetchLenderDirectory());if(matches('lenders',seq)){setLenders(rows);clearSectionError('lenders');finishRead('lenders',seq,true);}}catch{if(matches('lenders',seq)){markSectionError('lenders');finishRead('lenders',seq,false);}}},[grants.participation]);
  const loadAudit=useCallback(async()=>{if(!grants.participation)return;const seq=beginRead('audit');try{const rows=readArray(await fetchLenderAudit());if(matches('audit',seq)){setAudit(rows);clearSectionError('audit');finishRead('audit',seq,true);}}catch{if(matches('audit',seq)){markSectionError('audit');finishRead('audit',seq,false);}}},[grants.participation]);
  const loadSweep=useCallback(async()=>{if(!grants.participation)return;const seq=beginRead('sweep');try{const d=await fetchLenderPayoutSweepFailures();if(matches('sweep',seq)){setSweepFailures(readArray(d?.failures));setSweepRequesterConfigured(typeof d?.requesterConfigured==='boolean'?d.requesterConfigured:null);clearSectionError('sweep');finishRead('sweep',seq,true);}}catch{if(matches('sweep',seq)){markSectionError('sweep');finishRead('sweep',seq,false);}}},[grants.participation]);
  const loadPrimary=useCallback(async()=>{if(!grants.participation)return;const seq=beginRead('primary');setError(null);try{const s=await fetchLenderOversight();if(!matches('primary',seq))return;for(const k of ['raiseSummary','inviteQueue','raiseOpenQueue','proofFundingQueue','duePayoutQueue','payoutQueue','withdrawalQueue'])readArray(s?.[k]);setSnapshot(s);clearSectionError('primary');finishRead('primary',seq,true);}catch{if(matches('primary',seq)){markSectionError('primary');setError(true);finishRead('primary',seq,false);}}},[grants.participation]);
  const reload=useCallback(()=>Promise.all([loadPrimary(),loadLenders(),loadAudit(),loadSweep()]),[loadPrimary,loadLenders,loadAudit,loadSweep]);
  useEffect(()=>{if(grants.participation)reload();else{for(const k of Object.keys(sequences.current))sequences.current[k]++;readyRef.current={};setSectionReady({});setSnapshot(null);setLenders(null);setAudit([]);setSweepFailures([]);setSelectedKey(null);setSelectedLender(null);}},[grants.participation,reload]);
  async function run(key,fn,permission,description){
    if(lock.current||!current()||!grantsRef.current[permission]||!readyRef.current.primary)return false;
    const primaryGeneration=sequences.current.primary;
    lock.current=true;setBusyKey(key);setMessage(null);
    try{
      if(description){const yes=await requestDialog({kind:'confirm',title:t('lender.admin.ov.confirmTitle'),description});if(!yes)return false;}
      if(!current()||!grantsRef.current[permission]||!readyRef.current.primary||sequences.current.primary!==primaryGeneration)return false;
      await fn();
      if(!current())return false;
      setMessage({ok:true,text:t('lender.admin.actionOk')});await reload();return true;
    }catch{if(current())setMessage({ok:false,text:t('common.failedToUpdate')});return false;}
    finally{lock.current=false;if(sessionCurrent())setBusyKey(null);}
  }

  const items=useMemo(()=>sectionReady.primary?buildQueueItems(snapshot,userId):[],[snapshot,userId,sectionReady.primary]);
  const kpis=useMemo(()=>{
    const base=computeKpis(snapshot,items),rows=snapshot?.raiseSummary||[],live=rows.filter(r=>['open','fully_funded'].includes(r.status));
    const liveGoal=sumExact(live,'goal_cents'),liveFunded=sumExact(live,'funded_cents'),counts=snapshot?.lenderCounts||{};
    return {...base,fundedCents:sumExact(rows,'funded_cents'),reservedCents:sumExact(rows,'reserved_cents'),goalCents:liveGoal,fundedPct:liveGoal===null||liveFunded===null?'—':liveGoal>0n?String(liveFunded*100n/liveGoal):'0',liveRaises:countValue(sumExact(live,'count')),activeLenders:countValue(counts.active),lenderTotal:countValue(counts.total),lenderPending:countValue(counts.pending),lenderSuspended:countValue(counts.suspended)};
  },[snapshot,items]);
  const visible = useMemo(() => (tab === 'all' ? items : items.filter((i) => i.type === tab)), [items, tab]);
  const selected = items.find((i) => i.key === selectedKey) || null;
  const shownLenders = useMemo(() => filterLenders(lenders, { status: lenderStatus, query: lenderQuery }), [lenders, lenderStatus, lenderQuery]);
  const lender = (sectionReady.lenders?lenders||[]:[]).find((l) => l.user_id === selectedLender) || null;

  if(!grants.participation&&!participation.loading)return <div className="p-4" role="alert">{t('lender.admin.ov.permissionRequired')}</div>;
  if (error && !snapshot) return <div className="p-4"><SectionLoadError onRetry={reload} /></div>;
  if (!snapshot) return <p className={`p-4 text-sm ${muted}`}>{t('common.loading')}</p>;

  const typeLabel = (type) => t(`${OV}.type.${type}`);
  const tabs = ['all', 'invite', 'raiseOpen', 'proof', 'duePayout', 'payout', 'withdrawal'];

  function itemSub(i) {
    const parts = [];
    if (i.lenderName) parts.push(i.lenderName);
    if (i.type === 'duePayout' || i.type === 'payout') parts.push(t(`${OV}.dueOn`, { date: day(i.dueDate) }));
    if (i.type === 'duePayout' && i.overdue) parts.push(t(`${OV}.overdue`));
    if (i.type === 'invite') parts.push(t('lender.admin.expiresAt', { date: when(i.expiresAt) }));
    if (i.makerName) parts.push(t(`${OV}.proposedBy`, { name: i.makerName }));
    if (i.type === 'withdrawal') parts.push(t(`${OV}.earliest`, { date: when(i.earliestReleaseAt) }));
    return parts.join(' · ');
  }

  function itemTitle(i) {
    if (['proof', 'withdrawal'].includes(i.type)) return `${typeLabel(i.type)} ${shortId(i.id)}`;
    return i.title;
  }

  function stepLines(i) {
    if (!i.steps) return <Badge className="bg-yellow-500/15 text-yellow-800 dark:text-yellow-300">{t(`${OV}.notQueued`)}</Badge>;
    const first = i.steps[0];
    const last = i.type === 'invite' ? t(`${OV}.sendApprovalNeeded`) : t(`${OV}.secondNeeded`);
    return (
      <div className="flex flex-col gap-0.5 text-[11px]">
        <span className="flex items-center gap-1.5">
          <span className={`h-2 w-2 rounded-full ${first.done ? 'bg-emerald-500' : 'bg-yellow-500'}`} />
          {first.done
            ? t(`${OV}.firstBy`, { name: first.who || '—' }) + (first.you ? ` ${t(`${OV}.you`)}` : '')
            : t(`${OV}.firstNeeded`)}
        </span>
        {(first.done || i.type === 'invite') && (
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-yellow-500" />
            {first.done && i.canApprove === false && i.blockedReason ? t(`${OV}.waitingOther`) : last}
          </span>
        )}
      </div>
    );
  }

  function approveFn(i) {
    const r = i.raw;
    switch (i.type) {
      case 'invite': return () => approveLenderInviteSend(r.id);
      case 'raiseOpen': return () => approveLenderRaiseOpen(r.id, i.stage);
      case 'proof': return () => confirmLenderProofFunding(r.id, i.stage);
      case 'duePayout': return () => queueLenderPayoutRelease(r.id);
      case 'payout': return () => approveLenderPayoutRelease(r.id, i.stage);
      default: return () => approveLenderWithdrawal(r.id, i.stage);
    }
  }
  function rejectFn(i, reason) {
    if (i.type === 'proof') return () => rejectLenderProof(i.id, reason);
    if (i.type === 'payout') return () => rejectLenderPayoutRelease(i.id, reason);
    return () => rejectLenderWithdrawal(i.id, reason);
  }
  const approveLabel = (i) => {
    if (i.type === 'duePayout') return t('lender.admin.queuePayoutBtn');
    if (i.type === 'invite') return t(`${OV}.approveSend`);
    return i.stage === 'second' ? t('lender.admin.secondApproval') : t('lender.admin.firstApproval');
  };
  const canAct=(i,kind='approve')=>Boolean(sectionReady.primary&&!busyKey&&grants[grantFor[i.type]]&&(kind==='revoke'?i.revocable:kind==='reject'?i.canReject:i.canApprove)&&userId&&(i.type!=='invite'||!i.expiresAt||Date.parse(i.expiresAt)>Date.now()||kind==='revoke'));
  const blockedTitle = (i) => {
    if(!grants[grantFor[i.type]])return t('lender.admin.ov.permissionRequired');
    if (i.canApprove) return undefined;
    if (i.noticeActive && !i.blockedReason) return t(`${OV}.noticeActiveHint`);
    return t(`${OV}.blocked.${i.blockedReason || 'maker'}`);
  };

  function ActionButtons({ i, solid = true, withReject = false }) {
    const busy=Boolean(busyKey);
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={i.type === 'duePayout' ? btn : (solid ? btnSolid : btn)} disabled={!canAct(i)} title={blockedTitle(i)}
          aria-label={`${approveLabel(i)}: ${itemTitle(i)}`}
          onClick={(e) => { e.stopPropagation(); if(canAct(i))run(i.key,approveFn(i),grantFor[i.type],t('lender.admin.ov.confirmAction',{action:approveLabel(i),record:itemTitle(i),amount:itemAmount(i)===null?'—':cents(itemAmount(i))})); }}>
          {approveLabel(i)}
        </button>
        {i.revocable && (
          <button type="button" className={btnDanger} disabled={!canAct(i,'revoke')} aria-label={`${t(`${OV}.revoke`)}: ${i.title}`}
            onClick={(e) => { e.stopPropagation(); if(canAct(i,'revoke'))run(`revoke-${i.id}`,()=>revokeLenderInvite(i.id),'participation',t('lender.admin.ov.confirmAction',{action:t(`${OV}.revoke`),record:itemTitle(i),amount:'—'})); }}>
            {t(`${OV}.revoke`)}
          </button>
        )}
        {withReject && i.rejectable && (
          <button type="button" className={btnDanger} disabled={!canAct(i,'reject')} title={i.canReject ? undefined : t(`${OV}.blocked.${i.blockedReason || 'maker'}`)}
            onClick={(e) => { e.stopPropagation(); setSelectedKey(i.key); setRejecting(true); }}>
            {t(`${OV}.reject`)}
          </button>
        )}
      </div>
    );
  }

  const entityAudit = selected&&sectionReady.audit ? audit.filter((e) => String(e.entity_id) === String(selected.id)).slice(0, 6) : [];
  const kpiCards = [
    { label: t(`${OV}.kpi.funded`), value: cents(kpis.fundedCents), sub: t(`${OV}.kpi.fundedSub`) },
    { label: t(`${OV}.kpi.reserved`), value: cents(kpis.reservedCents), sub: t(`${OV}.kpi.reservedSub`) },
    { label: t(`${OV}.kpi.goal`), value: cents(kpis.goalCents), sub: t(`${OV}.kpi.goalSub`, { pct: kpis.fundedPct, count: kpis.liveRaises }) },
    { label: t(`${OV}.kpi.pending`), value: kpis.pending, sub:t('lender.admin.ov.loadedPending') },
    { label: t(`${OV}.kpi.overdue`), value: kpis.overdue, sub:t('lender.admin.ov.loadedDue'), warn: kpis.overdue > 0 },
    { label: t(`${OV}.kpi.lenders`), value: kpis.activeLenders, sub: t(`${OV}.kpi.lendersSub`, { total: kpis.lenderTotal, pending: kpis.lenderPending, suspended: kpis.lenderSuspended }) },
  ];
  const alerts = sectionReady.primary?[
    kpis.overdue > 0 && { key: 'overdue', tone: 'warn', text: t(`${OV}.alert.overdue`, { count: kpis.overdue }) },
    kpis.noticeActive > 0 && { key: 'notice', tone: 'info', text: t(`${OV}.alert.notice`, { count: kpis.noticeActive }) },
    kpis.waitingSecond > 0 && { key: 'second', tone: 'warn', text: t(`${OV}.alert.second`, { count: kpis.waitingSecond }) },
  ].filter(Boolean):[];

  return (
    <main className="lender-experience lender-admin p-4 md:p-6" data-testid="lender-oversight">
      <header className="lender-header">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">{t('lender.admin.title')}</h1>
          <p className={`mt-1.5 max-w-3xl text-sm ${muted}`}>{t(`${OV}.intro`)}</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className={btn} disabled={Boolean(busyKey)||!sectionReady.primary||!grants.participation} aria-expanded={showInvite} onClick={() => setShowInvite((v) => !v)}>{t('lender.admin.proposeInvite')}</button>
          <button type="button" className={btnSolid} disabled={Boolean(busyKey)||!sectionReady.primary||!grants.raises} aria-expanded={showRaise} onClick={() => setShowRaise((v) => !v)}>{t('lender.admin.createRaiseTitle')}</button>
        </div>
      </header>

      {sectionErrors.primary && <div className="mt-3"><SectionLoadError compact onRetry={reload} /></div>}
      {message && (
        <p role="status" className={`mt-3 text-sm ${message.ok ? 'text-orange-800 dark:text-orange-200' : 'text-red-700 dark:text-red-300'}`}>{message.text}</p>
      )}

      {showInvite&&grants.participation&&(
        <form className={`${panel} mt-4 flex flex-wrap gap-2 p-3`} onSubmit={(e) => {
          e.preventDefault();
          run('propose',()=>proposeLenderInvite(inviteEmail.trim()),'participation',t('lender.admin.ov.confirmInvite',{email:inviteEmail.trim()})).then((ok) => { if (ok) { setInviteEmail(''); setShowInvite(false); } });
        }}>
          <input className={`${input} flex-1`} type="email" required value={inviteEmail} disabled={Boolean(busyKey)} onChange={(e) => setInviteEmail(e.target.value)}
            placeholder={t('lender.admin.inviteEmailPlaceholder')} aria-label={t('lender.admin.inviteEmailPlaceholder')} />
          <button type="submit" className={btnSolid} disabled={Boolean(busyKey)||!sectionReady.primary}>{t('lender.admin.proposeInviteBtn')}</button>
        </form>
      )}
      {showRaise&&grants.raises&&(
        <form className={`${panel} mt-4 grid gap-2 p-3 md:grid-cols-4`} onSubmit={(e) => {
          e.preventDefault();
          const goalCents=parseLenderUsdCents(raiseGoal),annualRateBps=safeLenderInteger(raiseRateBps,{max:100000}),termMonths=safeLenderInteger(raiseTermMonths,{min:1,max:600});
          if(!raiseTitle.trim()||goalCents===null||annualRateBps===null||termMonths===null){setMessage({ok:false,text:t('lender.admin.ov.invalidRaise')});return;}
          run('create-raise',async()=>{const result=await createLenderRaise({title:raiseTitle.trim(),goalCents,annualRateBps,termMonths});
            if(current()){setDraftRaiseId(result.raise?.id||null);setDraftStatus(result.raise?.status||null);}
          },'raises',t('lender.admin.ov.confirmRaise',{title:raiseTitle.trim(),goal:cents(goalCents),rate:annualRateBps,term:termMonths}));
        }}>
          <input className={input} required value={raiseTitle} disabled={Boolean(busyKey)} onChange={(e) => setRaiseTitle(e.target.value)} placeholder={t(`${OV}.raiseTitleLabel`)} aria-label={t(`${OV}.raiseTitleLabel`)} />
          <input className={input} required value={raiseGoal} disabled={Boolean(busyKey)} onChange={(e) => setRaiseGoal(e.target.value)} inputMode="decimal" placeholder={t('lender.admin.goalUsdPlaceholder')} aria-label={t('lender.admin.goalUsdPlaceholder')} />
          <input className={input} required value={raiseRateBps} disabled={Boolean(busyKey)} onChange={(e) => setRaiseRateBps(e.target.value)} inputMode="numeric" placeholder={t('lender.admin.rateBpsPlaceholder')} aria-label={t('lender.admin.rateBpsPlaceholder')} />
          <input className={input} required value={raiseTermMonths} disabled={Boolean(busyKey)} onChange={(e) => setRaiseTermMonths(e.target.value)} inputMode="numeric" placeholder={t('lender.admin.termMonthsPlaceholder')} aria-label={t('lender.admin.termMonthsPlaceholder')} />
          <div className="flex flex-wrap gap-2 md:col-span-4">
            <button type="submit" className={btnSolid} disabled={Boolean(busyKey)||!sectionReady.primary}>{t('lender.admin.createRaiseBtn')}</button>
            {draftRaiseId && (
              <>
                <button type="button" className={btn} disabled={Boolean(busyKey)||!sectionReady.primary||draftStatus!=='draft'} onClick={()=>run('submit-open',async()=>{const result=await submitLenderRaiseOpen(draftRaiseId);if(current())setDraftStatus(result.raise?.status||null);},'raises',t('lender.admin.ov.confirmAction',{action:t('lender.admin.submitOpenBtn'),record:draftRaiseId,amount:'—'}))}>{t('lender.admin.submitOpenBtn')}</button>
                <button type="button" className={btnDanger} disabled={Boolean(busyKey)||!sectionReady.primary||!['pending_open_approval','open','fully_funded'].includes(draftStatus)} onClick={()=>run('close-raise',async()=>{const result=await closeLenderRaise(draftRaiseId);if(current())setDraftStatus(result.raise?.status||null);},'raises',t('lender.admin.ov.closeCheck',{id:draftRaiseId}))}>{t('lender.admin.closeRaiseBtn')}</button>
              </>
            )}
          </div>
        </form>
      )}

      <section aria-label={t(`${OV}.kpi.label`)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        {kpiCards.map((k) => (
          <div key={k.label} className={`${panel} flex min-h-[92px] flex-col gap-1 p-4 ${k.warn ? 'border-line-yellow-500/85 dark:border-yellow-500/40' : ''}`}>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-fg-gray-muted dark:text-gray-400">{k.label}</p>
            <p className={`lender-amount leading-tight ${String(k.value).length>22?'lender-amount-compact':''}`}>{sectionReady.primary?k.value:'—'}</p>
            <p className={`text-[11px] ${faint}`}>{sectionReady.primary?k.sub:sectionErrors.primary?t('lender.common.loadFailed'):t('lender.common.loading')}</p>
          </div>
        ))}
      </section>

      {alerts.length > 0 && (
        <section aria-label={t(`${OV}.alert.label`)} className="mt-4 grid gap-2">
          {alerts.map((a) => (
            <p key={a.key} className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${a.tone === 'warn'
              ? 'border-line-yellow-500/75 bg-yellow-500/10 text-yellow-900 dark:text-yellow-100'
              : 'border-line-blue-500/65 bg-blue-500/10 text-blue-900 dark:text-blue-100'}`}>
              <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${a.tone === 'warn' ? 'bg-amber-500' : 'bg-blue-500'}`} />
              <span>{a.text}</span>
            </p>
          ))}
        </section>
      )}

      <div className="mt-6 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="ov-queue">
          <h2 id="ov-queue" className="text-base font-semibold">{t(`${OV}.queueTitle`)}</h2>
          <p className={`mb-2 text-xs ${faint}`}>{t(`${OV}.queueHint`)}</p>{sectionReady.primary&&<p className="lender-meta">{t('lender.admin.ov.queueScope',{count:items.length})}</p>}
          <div className={`${panel} overflow-hidden`}>
            <div role="tablist" aria-label={t(`${OV}.queueTitle`)} onKeyDown={e=>{const index=tabs.indexOf(tab),rtl=getComputedStyle(e.currentTarget).direction==='rtl',delta=e.key==='ArrowRight'?(rtl?-1:1):e.key==='ArrowLeft'?(rtl?1:-1):0;const next=e.key==='Home'?0:e.key==='End'?tabs.length-1:delta?(index+delta+tabs.length)%tabs.length:-1;if(next>=0){e.preventDefault();setTab(tabs[next]);e.currentTarget.querySelectorAll('[role=tab]')[next]?.focus();}}} className="lender-admin-tabs flex gap-1 overflow-x-auto px-2 pt-2">
              {tabs.map((id) => {
                const n = id === 'all' ? items.length : items.filter((i) => i.type === id).length;
                return (
                  <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab===id?0:-1} onClick={()=>setTab(id)}
                    className={`whitespace-nowrap border-b-2 px-2.5 py-2 text-xs font-semibold ${tab === id ? 'border-line-orange-500 text-gray-900 dark:text-white' : `border-transparent ${muted}`}`}>
                    {id === 'all' ? t(`${OV}.tabAll`) : t(`${OV}.tab.${id}`)}
                    <span className="ms-1 rounded-full bg-gray-100 px-1.5 text-[10px] dark:bg-gray-800">{sectionReady.primary?n:'—'}</span>
                  </button>
                );
              })}
            </div>
            {!sectionReady.primary?<p role="status" className="p-4 text-sm">{sectionErrors.primary?t('lender.common.loadFailed'):t('lender.common.loading')}</p>:visible.length === 0 ? (
              <p className={`p-4 text-sm ${faint}`}>{t('lender.admin.queues.empty')}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="lender-table lender-admin-table" role="table">
                  <thead>
                    <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-fg-gray-muted dark:border-gray-800">
                      {['colType', 'colItem', 'colAmount', 'colChecker', 'colAction'].map((c) => <th key={c} scope="col" className="px-2.5 py-2 text-start font-semibold">{t(`${OV}.${c}`)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((i) => (
                      <tr key={i.key} aria-selected={selectedKey === i.key}
                        className={`border-b border-gray-200 align-top last:border-0 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-white/5 ${selectedKey === i.key ? 'bg-orange-500/10' : ''}`}>
                        <td data-label={t(`${OV}.colType`)} className="px-2.5 py-2.5"><Badge className={TYPE_STYLE[i.type]}>{typeLabel(i.type)}</Badge></td>
                        <td data-label={t(`${OV}.colItem`)} className="px-2.5 py-2.5">
                          <button type="button" className="text-start font-semibold hover:underline" onClick={()=>{setSelectedKey(i.key);setRejecting(false);setRejectReason('');setSelectedLender(null);}}>{itemTitle(i)}</button>
                          <p className={`mt-0.5 ${faint}`}>{itemSub(i)}</p>
                        </td>
                        <td data-label={t(`${OV}.colAmount`)} className="px-2.5 py-2.5">{cents(itemAmount(i))}</td>
                        <td data-label={t(`${OV}.colChecker`)} className="px-2.5 py-2.5">{stepLines(i)}</td>
                        <td data-label={t(`${OV}.colAction`)} className="px-2.5 py-2.5"><ActionButtons i={i} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        <aside aria-label={t(`${OV}.detail.title`)} className={`${panel} lg:sticky lg:top-4`}>
          {selected ? (
            <>
              <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-800">
                <h3 className="text-sm font-semibold">{typeLabel(selected.type)}</h3>
                <p className={`mt-1 break-all text-[11px] ${faint}`}>{selected.id}</p>
              </div>
              <div className="space-y-4 p-4 text-xs">
                <dl className="grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1.5">
                  <dt className={faint}>{t(`${OV}.detail.item`)}</dt><dd className="font-medium">{itemTitle(selected)}</dd>
                  {itemAmount(selected)!=null && (<><dt className={faint}>{t(`${OV}.colAmount`)}</dt><dd className="font-medium">{cents(itemAmount(selected))}</dd></>)}
                  {selected.lenderName && (<><dt className={faint}>{t(`${OV}.detail.lender`)}</dt><dd className="font-medium">{selected.lenderName}</dd></>)}
                  {selected.type === 'proof' && (
                    <>
                      <dt className={faint}>{t(`${OV}.detail.raise`)}</dt><dd className="font-medium">{selected.raw.raise_title}</dd>
                      <dt className={faint}>{t(`${OV}.detail.reference`)}</dt><dd className="font-medium">{selected.raw.proof_reference || '—'}</dd>
                      <dt className={faint}>{t(`${OV}.detail.submitted`)}</dt><dd className="font-medium">{when(selected.raw.proof_submitted_at)}</dd>
                      <dt className={faint}>{t(`${OV}.detail.proof`)}</dt>
                      <dd>{Object.prototype.hasOwnProperty.call(selected.raw,'proofAuthenticatedDownload')
                        ? selected.raw.proofAuthenticatedDownload===true ? <LenderProofDownload key={selected.id} id={selected.id} allowed={grants.participation&&Boolean(sectionReady.primary)}/> : '—'
                        : selected.raw.proofDownloadUrl
                        ? <a className="font-medium text-orange-800 underline dark:text-orange-300" href={selected.raw.proofDownloadUrl} data-track-private target="_blank" rel="noreferrer">{t('lender.admin.viewProof')}</a>
                        : '—'}</dd>
                    </>
                  )}
                  {selected.type === 'payout' && (<><dt className={faint}>{t(`${OV}.detail.kind`)}</dt><dd className="font-medium">{selected.raw.kind} · {day(selected.dueDate)}</dd></>)}
                  {selected.type === 'withdrawal' && (<><dt className={faint}>{t(`${OV}.detail.kind`)}</dt><dd className="font-medium">{selected.raw.kind} · {selected.raw.status}</dd></>)}
                </dl>

                {selected.steps && (
                  <ol className="space-y-2" aria-label={t(`${OV}.detail.approvals`)}>
                    <li className={`flex gap-2 rounded-lg border p-2.5 ${selected.steps[0].done ? 'border-line-emerald-500/75' : 'border-line-yellow-500/75 bg-yellow-500/10'}`}>
                      <span className="font-bold">1</span>
                      <span>
                        <span className="block font-semibold">{t('lender.admin.firstApproval')}</span>
                        <span className={faint}>{selected.steps[0].done ? t(`${OV}.firstBy`, { name: selected.steps[0].who || '—' }) : t(`${OV}.firstNeeded`)}</span>
                      </span>
                    </li>
                    <li className={`flex gap-2 rounded-lg border p-2.5 ${selected.steps[0].done ? 'border-line-yellow-500/75 bg-yellow-500/10' : 'border-gray-200 dark:border-gray-800'}`}>
                      <span className="font-bold">2</span>
                      <span>
                        <span className="block font-semibold">{t('lender.admin.secondApproval')}</span>
                        <span className={faint}>{selected.canApprove ? t(`${OV}.detail.youCanComplete`) : t(`${OV}.waitingOther`)}</span>
                      </span>
                    </li>
                  </ol>
                )}

                {rejecting && selected.rejectable ? (
                  <form className="space-y-2" onSubmit={(e) => {
                    e.preventDefault();
                    if(!canAct(selected,'reject')||rejectReason.trim().length<3)return;run(selected.key,rejectFn(selected,rejectReason.trim()),grantFor[selected.type]).then((ok) => { if (ok) { setRejecting(false); setRejectReason(''); setSelectedKey(null); } });
                  }}>
                    <label className="block font-semibold" htmlFor="ov-reject-reason">{t(`${OV}.rejectReason`)}</label>
                    <textarea id="ov-reject-reason" className={input} rows={3} required minLength={3} maxLength={1000} value={rejectReason} disabled={Boolean(busyKey)} onChange={(e) => setRejectReason(e.target.value)} />
                    <div className="flex gap-2">
                      <button type="submit" className={btnDanger} disabled={!canAct(selected,'reject')||rejectReason.trim().length<3}>{t(`${OV}.rejectConfirm`)}</button>
                      <button type="button" className={btn} onClick={() => setRejecting(false)}>{t(`${OV}.cancel`)}</button>
                    </div>
                  </form>
                ) : (
                  <ActionButtons i={selected} withReject />
                )}
                {!selected.canApprove && <p className={faint}>{blockedTitle(selected)}</p>}

                <div className="-mx-4 -mb-4 border-t border-gray-200 px-4 py-3 dark:border-gray-800">
                  <h4 className="mb-1 font-semibold">{t(`${OV}.detail.audit`)}</h4>
                  {sectionErrors.audit ? <SectionLoadError compact onRetry={loadAudit} /> : !sectionReady.audit?<p role="status">{t('lender.common.loading')}</p>:entityAudit.length === 0 ? <p className={faint}>{t(`${OV}.auditEmpty`)}</p> : (
                    <ul className="space-y-1.5">
                      {entityAudit.map((e) => (
                        <li key={e.id} className="flex justify-between gap-2">
                          <span>{e.event_type}<span className={`block ${faint}`}>{e.actor_name || shortId(e.actor_user_id)}</span></span>
                          <span className={`shrink-0 ${faint}`}>{when(e.created_at)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          ) : lender ? (
            <>
              <div className="border-b border-gray-200 px-4 py-3 dark:border-gray-800">
                <h3 className="text-sm font-semibold">{lender.name || lender.email}</h3>
                <p className={`mt-1 text-[11px] ${faint}`}>{lender.email}</p>
              </div>
              <dl className="grid grid-cols-[7rem_1fr] gap-x-2 gap-y-1.5 p-4 text-xs">
                <dt className={faint}>{t(`${OV}.colStatus`)}</dt><dd><Badge className={STATUS_STYLE[lender.status]}>{t(`${OV}.lenderFilter.${lender.status}`,{defaultValue:lender.status})}</Badge></dd>
                <dt className={faint}>{t(`${OV}.colDidit`)}</dt><dd><Badge className={STATUS_STYLE[diditLabel(lender)]}>{t('lender.admin.ov.identityStatus.'+diditLabel(lender),{defaultValue:diditLabel(lender)})}</Badge></dd>
                <dt className={faint}>{t(`${OV}.detail.diditAt`)}</dt><dd className="font-medium">{when(lender.didit_verified_at)}</dd>
                <dt className={faint}>{t(`${OV}.colBank`)}</dt><dd className="font-medium">{lender.bank_account_linked_at ? `•••• ${lender.bank_account_last_four || ''}` : t(`${OV}.notLinked`)}</dd>
                <dt className={faint}>{t(`${OV}.detail.agreement`)}</dt><dd className="font-medium">{when(lender.agreement_signed_at)}</dd>
                <dt className={faint}>{t(`${OV}.colBook`)}</dt><dd className="font-medium">{cents(lender.active_book_cents)} · {t(`${OV}.detail.commitments`, { count: lender.active_commitments })}</dd>
                <dt className={faint}>{t(`${OV}.detail.joined`)}</dt><dd className="font-medium">{when(lender.created_at)}</dd>
              </dl>
              <div className="px-4 pb-4"><button type="button" className={btn} onClick={() => setSelectedLender(null)}>{t(`${OV}.detail.close`)}</button></div>
            </>
          ) : (
            <p className={`p-4 text-sm ${faint}`}>{t(`${OV}.detail.empty`)}</p>
          )}
        </aside>
      </div>

      <div className="mt-6 grid items-start gap-4 xl:grid-cols-[1fr_1.2fr]">
        <section aria-labelledby="ov-raises">
          <h2 id="ov-raises" className="mb-2 text-base font-semibold">{t(`${OV}.raisesTitle`)}</h2>{!sectionReady.primary&&<p className="lender-meta">{sectionErrors.primary?t('lender.common.loadFailed'):t('lender.common.loading')}</p>}{sectionReady.primary&&snapshot.raiseSummary.length===0&&<p className="lender-meta">{t('lender.admin.queues.empty')}</p>}
          <div className={`${panel} overflow-x-auto`}>
            <table className="lender-table lender-admin-table" role="table">
              <thead>
                <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-fg-gray-muted dark:border-gray-800">
                  {['colStatus', 'colGoal', 'colFunded', 'colReserved'].map((c) => <th key={c} scope="col" className="px-2.5 py-2 text-start font-semibold">{t(`${OV}.${c}`)}</th>)}
                </tr>
              </thead>
              <tbody>
                {(sectionReady.primary?snapshot.raiseSummary:[]).map((r) => {
                  const goal=exactLenderMinor(r.goal_cents),funded=exactLenderMinor(r.funded_cents),reserved=exactLenderMinor(r.reserved_cents),valid=goal!==null&&goal>0n&&funded!==null&&reserved!==null&&funded>=0n&&reserved>=0n&&funded+reserved<=goal;
                  const fundedPct=valid?Number(funded*100n/goal):0,reservedPct=valid?Number(reserved*100n/goal):0;
                  return (
                    <tr key={r.status} className="border-b border-gray-200 align-top last:border-0 dark:border-gray-800">
                      <td data-label={t(`${OV}.colStatus`)} className="px-2.5 py-2.5">
                        <Badge className="bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300">{t(`lender.raise.status.${r.status}`,{defaultValue:r.status})}</Badge>
                        <span className={`ms-1 ${faint}`}>×{r.count}</span>
                        {valid&&<svg className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800" viewBox="0 0 100 6" preserveAspectRatio="none" role="img"
                          aria-label={t(`${OV}.progressLabel`, { funded: fundedPct, reserved: reservedPct })}>
                          <rect x="0" y="0" height="6" width={fundedPct} className="fill-orange-500" />
                          <rect x={fundedPct} y="0" height="6" width={reservedPct} className="fill-fg-orange dark:fill-orange-700" />
                        </svg>}
                      </td>
                      <td data-label={t(`${OV}.colGoal`)} className="px-2.5 py-2.5">{cents(r.goal_cents)}</td>
                      <td data-label={t(`${OV}.colFunded`)} className="px-2.5 py-2.5">{cents(r.funded_cents)}</td>
                      <td data-label={t(`${OV}.colReserved`)} className="px-2.5 py-2.5">{cents(r.reserved_cents)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="ov-lenders">
          <h2 id="ov-lenders" className="mb-2 text-base font-semibold">{t(`${OV}.lendersTitle`)}</h2>{sectionReady.lenders&&<p className="lender-meta">{t('lender.admin.ov.directoryScope',{count:lenders.length})}</p>}
          {sectionErrors.lenders && <div className="mb-2"><SectionLoadError compact onRetry={loadLenders} /></div>}
          <div className={`${panel} overflow-hidden`}>
            <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 p-2.5 dark:border-gray-800">
              {['all', 'active', 'pending_activation', 'suspended'].map((s) => (
                <button key={s} type="button" aria-pressed={lenderStatus === s} onClick={() => setLenderStatus(s)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${lenderStatus === s ? 'border-line-orange-500 bg-orange-500/10' : `border-gray-300 dark:border-gray-700 ${muted}`}`}>
                  {t(`${OV}.lenderFilter.${s}`)}
                </button>
              ))}
              <input className={`${input} !w-52 !py-1.5 text-xs`} type="search" value={lenderQuery} onChange={(e) => setLenderQuery(e.target.value)}
                placeholder={t(`${OV}.lenderSearch`)} aria-label={t(`${OV}.lenderSearch`)} />
            </div>
            {!sectionReady.lenders ? (sectionErrors.lenders ? null : <p className={`p-4 text-sm ${muted}`}>{t('common.loading')}</p>) : shownLenders.length === 0 && !sectionErrors.lenders ? (
              <p className={`p-4 text-sm ${faint}`}>{t(`${OV}.lendersEmpty`)}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="lender-table lender-admin-table" role="table">
                  <thead>
                    <tr className="border-b border-gray-200 text-[10px] uppercase tracking-wider text-fg-gray-muted dark:border-gray-800">
                      {['colLender', 'colStatus', 'colBank', 'colDidit', 'colBook'].map((c) => <th key={c} scope="col" className="px-2.5 py-2 text-start font-semibold">{t(`${OV}.${c}`)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shownLenders.map((l) => (
                      <tr key={l.user_id} className={`border-b border-gray-200 last:border-0 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-white/5 ${selectedLender === l.user_id ? 'bg-orange-500/10' : ''}`}>
                        <td data-label={t(`${OV}.colLender`)} className="px-2.5 py-2.5">
                          <button type="button" className="text-start font-semibold hover:underline" onClick={() => { setSelectedLender(l.user_id); setSelectedKey(null); }}>{l.name || l.email}</button>
                          <p className={faint}>{l.email}</p>
                        </td>
                        <td data-label={t(`${OV}.colStatus`)} className="px-2.5 py-2.5"><Badge className={STATUS_STYLE[l.status]}>{t(`${OV}.lenderFilter.${l.status}`,{defaultValue:l.status})}</Badge></td>
                        <td data-label={t(`${OV}.colBank`)} className="px-2.5 py-2.5">{l.bank_account_linked_at ? `•••• ${l.bank_account_last_four || ''}` : t(`${OV}.notLinked`)}</td>
                        <td data-label={t(`${OV}.colDidit`)} className="px-2.5 py-2.5"><Badge className={STATUS_STYLE[diditLabel(l)] || 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'}>{t('lender.admin.ov.identityStatus.'+diditLabel(l),{defaultValue:diditLabel(l)})}</Badge></td>
                        <td data-label={t(`${OV}.colBook`)} className="px-2.5 py-2.5">{l.active_commitments > 0 ? cents(l.active_book_cents) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>

      <section aria-labelledby="ov-audit" className="mt-6">
        <h2 id="ov-audit" className="text-base font-semibold">{t(`${OV}.auditTitle`)}</h2>
        {sectionErrors.audit && <div className="mt-2"><SectionLoadError compact onRetry={loadAudit} /></div>}
        <div className={`${panel} mt-2`}>
          {!sectionReady.audit?(sectionErrors.audit?null:<p role="status" className="p-4">{t('lender.common.loading')}</p>):audit.length === 0 && !sectionErrors.audit ? <p className={`p-4 text-sm ${faint}`}>{t(`${OV}.auditEmpty`)}</p> : (
            <ul>
              {audit.slice(0, 8).map((e) => (
                <li key={e.id} className="flex justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs last:border-0 dark:border-gray-800">
                  <span>{e.event_type}<span className={`block ${faint}`}>{e.actor_name || shortId(e.actor_user_id)}</span></span>
                  <span className={`shrink-0 ${faint}`}>{when(e.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-labelledby="ov-sweep-failures" className="mt-6">
        <h2 id="ov-sweep-failures" className="text-base font-semibold">{t(`${OV}.sweepFailures.title`)}</h2>
        {sectionReady.sweep&&sweepRequesterConfigured===false && !sectionErrors.sweep && (
          <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t(`${OV}.sweepFailures.notConfigured`)}</p>
        )}
        {sectionErrors.sweep && <div className="mt-2"><SectionLoadError compact onRetry={loadSweep} /></div>}
        <div className={`${panel} mt-2`}>
          {!sectionReady.sweep?(sectionErrors.sweep?null:<p role="status" className="p-4">{t('lender.common.loading')}</p>):sweepFailures.length === 0 && !sectionErrors.sweep ? <p className={`p-4 text-sm ${faint}`}>{t('lender.admin.ov.noLoadedSweepFailures')}</p> : (
            <ul>
              {sweepFailures.map((f) => (
                <li key={f.id} className="flex flex-wrap justify-between gap-3 border-b border-gray-200 px-3 py-2 text-xs last:border-0 dark:border-gray-800">
                  <span>
                    <span className="font-semibold">{shortId(f.scheduled_payout_id)}</span>
                    {` · ${t(`${OV}.sweepFailures.dueOn`, { date: day(f.due_date) })}`}
                    {f.amount_cents != null && ` · ${cents(f.amount_cents)}`}
                    <span className={`block ${faint}`}>{f.error_code}: {f.error_message || '—'}</span>
                  </span>
                  <span className={`shrink-0 ${faint}`}>
                    {t(`${OV}.sweepFailures.attempts`, { count: f.attempts })} · {when(f.last_failed_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog}/>
    </main>
  );
}
