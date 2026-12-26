import { useRef, useState } from 'react';
import './CreditLicenceOversight.css';
import { useAuth } from '../../../../../hooks/useAuth';
import { createStableIdempotencyKeyStore } from '../../creditIdempotency';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, inputClass, requestOversight, useLicenceAction, useLicenceGet,
} from './licenceShared';
import { actionTypeLabel, templateFor } from './oversightTemplates';

// JSON.parse can silently round a number before the administrator approves it.
// Compare original decimal tokens with their serialized representation, without
// treating quoted IDs or references as numbers.
function exactJsonNumbers(text) {
  const normalize=(token)=>{
    const [,sign,whole,fraction='',exponent='0']=/^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
    const digits=(whole+fraction).replace(/^0+/,'');
    if(!digits)return '0';
    const significant=digits.replace(/0+$/,'');
    const exp=BigInt(exponent)-BigInt(fraction.length)+BigInt(digits.length-significant.length);
    return sign+significant+'e'+exp.toString();
  };
  return [...text.matchAll(/"(?:\\.|[^"\\])*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/g)].every(([token])=>{
    if(token.startsWith('"'))return true;
    const value=Number(token);
    return Number.isFinite(value)&&(!Number.isInteger(value)||Number.isSafeInteger(value))&&normalize(token)===normalize(JSON.stringify(value));
  });
}

/**
 * Two-administrator oversight queue for every licence control: request an
 * action with its payload, then a different admin approves (with a fresh
 * step-up code) or rejects with a reason. Self-approval is refused by the
 * server.
 */
export default function OversightSection() {
  const { t } = useTranslation('credit');
  const {user}=useAuth();
  const [status, setStatus] = useState('pending');
  const [offset,setOffset]=useState(0);
  const keys=useRef(createStableIdempotencyKeyStore());
  const pageSize=100;
  const types = useLicenceGet('/oversight-actions/types',undefined,data=>Array.isArray(data?.actionTypes));
  const list = useLicenceGet('/oversight-actions', { status: status || undefined, limit: pageSize, offset },data=>Array.isArray(data?.pendingActions));
  const action = useLicenceAction();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [actionType, setActionType] = useState('');
  const [payload, setPayload] = useState('{}');

  const requestReady=types.ready&&types.data?.actionTypes.includes(actionType)&&action.canWrite;
  const canDecide=(row)=>Boolean(list.ready&&action.canWrite&&user?.id&&row.requestedBy&&String(row.requestedBy)!==String(user.id)&&row.status==='pending'&&(!row.expiresAt||Date.parse(row.expiresAt)>Date.now()));
  const rows=list.ready?list.data.pendingActions:[];
  const chooseType = (value) => { setActionType(value); setPayload(templateFor(value)); };

  const submit = async (event) => {
    event.preventDefault();
    if(!requestReady||action.busy||!types.isCurrent())return;
    let parsed;
    try { parsed = JSON.parse(payload); } catch { action.setError(t('adminLicence.invalidJson')); return; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { action.setError(t('adminLicence.invalidJson')); return; }
    if(!exactJsonNumbers(payload)){action.setError(t('adminLicence.unsafeNumber'));return;}
    const intent={actionType,payload:parsed};
    const done = await action.run(async()=>{
      if(!action.guard()||!types.isCurrent())return null;
      const confirmed=await requestDialog({kind:'confirm',title:t('adminLicence.submitRequest'),description:t('adminLicence.requestConfirm',{type:actionTypeLabel(t,actionType)})});
      if(!confirmed||!action.guard()||!types.isCurrent())return null;
      return requestOversight(actionType,parsed,keys.current.get('licence-oversight',intent));
    },'adminLicence.requested');
    if(done){keys.current.clear('licence-oversight',intent);list.reload();}
  };

  const approve = async (row) => {
    if(!canDecide(row)||action.busy||!list.isCurrent())return;
    const done=await action.run(async () => {
      const ok=await requestDialog({kind:'confirm',title:t('adminLicence.approve'),description:t('adminLicence.decisionConfirm',{type:actionTypeLabel(t,row.actionType),id:row.id})});
      if(!ok||!action.guard()||!list.isCurrent()||!canDecide(row))return null;
      const { data } = await adminApi.post('/admin/super/oxsteed-credit/stepup-challenges', { actionType: 'pending_action_approve', pendingActionId: row.id });
      if(!data?.challenge?.id)throw new Error('challenge unavailable');
      if(!action.guard()||!list.isCurrent()||!canDecide(row))return null;
      const code = await requestDialog({ kind: 'text', title: t('agentAdjQueueStepupTitle'), description: t('adminLicence.stepupDescription', { type: actionTypeLabel(t, row.actionType) }), label: t('agentAdjQueueStepupLabel') });
      if (!code?.trim()||!action.guard()||!list.isCurrent()||!canDecide(row))return null;
      return adminApi.post(`${LICENCE_API}/oversight-actions/${encodeURIComponent(row.id)}/decision`, {
        decision: 'approve', stepupChallengeId: data.challenge.id, stepupCode: code.trim(),
      });
    }, 'adminLicence.decided');
    if(done)list.reload();
  };
  const reject = async (row) => {
    if(!canDecide(row)||action.busy||!list.isCurrent())return;
    const done=await action.run(async()=>{
      const reason = await requestDialog({kind:'text',title:t('adminLicence.reject'),description:t('adminLicence.rejectDescription'),label:t('adminLicence.col.reason'),maxLength:2000});
      if(!reason?.trim()||!action.guard()||!list.isCurrent()||!canDecide(row))return null;
      return adminApi.post(`${LICENCE_API}/oversight-actions/${encodeURIComponent(row.id)}/decision`,{decision:'reject',reason:reason.trim()});
    },'adminLicence.decided');
    if(done)list.reload();
  };

  return (
    <div className="space-y-4 licence-oversight">
      <Notices notice={action.notice} error={action.error || types.error || list.error} />
      {action.canWrite&&<Panel title={t('adminLicence.requestTitle')} detail={t('adminLicence.twoAdminNote')}>
        <form onSubmit={submit} className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Field label={t('adminLicence.col.type')}>
            <select required value={actionType} onChange={(e) => chooseType(e.target.value)} disabled={!types.ready||action.busy} className={inputClass}>
              <option value="">{t('adminLicence.chooseType')}</option>
              {(types.data?.actionTypes || []).map((type) => <option key={type} value={type}>{actionTypeLabel(t, type)}</option>)}
            </select>
          </Field>
          <Field label={t('adminLicence.payload')}>
            <textarea required disabled={!types.ready||action.busy} rows={8} data-track-private dir="ltr" spellCheck={false} value={payload} onChange={(e) => setPayload(e.target.value)} className={`${inputClass} font-mono`} />
          </Field>
          <div><ActionButton type="submit" tone="primary" disabled={action.busy||!requestReady}>{t('adminLicence.submitRequest')}</ActionButton></div>
        </form>
        {types.loading&&<p role="status">{t('adminLicence.loading')}</p>}{types.error&&<ActionButton readOnly onClick={types.reload}>{t('adminLicence.retry')}</ActionButton>}
      </Panel>}
      <Panel
        title={t('adminLicence.queueTitle')}
        actions={(
          <select value={status} disabled={action.busy} onChange={(e) => {setStatus(e.target.value);setOffset(0);}} className={inputClass} aria-label={t('adminLicence.col.status')}>
            {['pending', 'approved', 'rejected', 'expired', ''].map((s) => <option key={s || 'all'} value={s}>{s ? t(`adminLicence.status.${s}`) : t('adminLicence.status.all')}</option>)}
          </select>
        )}
      >
        <LicenceTable
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rows={rows}
          columns={[
            { key: 'actionType', label: 'type', render:(v,row)=><span className="licence-oversight-type"><span title={v}>{actionTypeLabel(t,v)}</span><code dir="ltr" className="text-xs text-fg-gray-muted" title={row.id}>{row.id?.slice(0,8)}</code></span> },
            {key:'status',render:v=>v?t(`adminLicence.status.${v}`,{defaultValue:v}):'—'},
            { key: 'payload', render: (v) => <code dir="ltr" data-track-private className="licence-oversight-payload">{JSON.stringify(Object.fromEntries(Object.entries(v || {}).filter(([k]) => k !== 'idempotencyKey')))}</code> },
            { key: 'requestedBy', label: 'requestedBy' },
            { key: 'requestedAt', label: 'created', kind: 'date' },
            { key:'expiresAt', label:'deadline',kind:'date' },
            { key: 'decisionReason', label: 'reason' },
          ]}
          actions={action.canWrite?(row)=>row.status==='pending'&&(String(row.requestedBy)===String(user?.id)?<span>{t('adminLicence.ownRequest')}</span>
            : !canDecide(row) ? <span>{t('adminLicence.decisionUnavailable')}</span>:(
            <>
              <ActionButton tone="primary" disabled={action.busy} onClick={() => approve(row)}>{t('adminLicence.approve')}</ActionButton>
              <ActionButton tone="danger" disabled={action.busy} onClick={() => reject(row)}>{t('adminLicence.reject')}</ActionButton>
            </>
          )):undefined}
        />
        {list.ready&&<div className="flex flex-wrap items-center gap-2"><p>{t('adminLicence.loadedPage',{count:rows.length,offset})}</p>{offset>0&&<ActionButton readOnly disabled={action.busy} onClick={()=>setOffset(Math.max(0,offset-pageSize))}>{t('adminPrevious')}</ActionButton>}{rows.length===pageSize&&<ActionButton readOnly disabled={action.busy} onClick={()=>setOffset(offset+pageSize)}>{t('adminLicence.nextPage')}</ActionButton>}</div>}
      </Panel>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
    </div>
  );
}
