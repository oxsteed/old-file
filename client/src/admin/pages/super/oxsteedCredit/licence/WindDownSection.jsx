import { useRef, useState } from 'react';
import { createStableIdempotencyKeyStore } from '../../creditIdempotency';
import { actionTypeLabel } from './oversightTemplates';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, inputClass, requestOversight, useLicenceAction, useLicenceGet,
} from './licenceShared';

/**
 * Orderly wind-down and redemption (§10). Start needs at least 30 days'
 * notice; every step (start, issue redemptions, hand unpaid holders to
 * unclaimed property, complete, cancel) is a two-admin oversight action.
 */
export default function WindDownSection() {
  const { t } = useTranslation('credit');
  const status = useLicenceGet('/wind-down',undefined,data=>data&&Object.hasOwn(data,'plan')&&(data.plan===null||typeof data.plan?.id==='string')&&Array.isArray(data.byStatus)&&Array.isArray(data.redeemable?.totals));
  const action = useLicenceAction();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [form, setForm] = useState({ reason: '', redemptionDeadline: '' });
  const [holdersFor, setHoldersFor] = useState(null);
  const keys=useRef(createStableIdempotencyKeyStore());
  const plan=status.ready?status.data?.plan:null;
  const active=status.ready&&plan?.status==='active';
  const canStart=status.ready&&action.canWrite&&(!plan||['completed','cancelled','canceled'].includes(plan.status));
  const deadlineValid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value&&(Date.parse(value+'T00:00:00Z')-Date.now())/86400000>=29;
  const startReady=canStart&&form.reason.trim().length>=10&&deadlineValid(form.redemptionDeadline)&&!action.busy;
  const planActionsReady=active&&action.canWrite&&!action.busy;
  const visibleHolders=active&&String(holdersFor)===String(plan?.id);
  const queue=async(type,payload)=>{
    const intent={type,payload};
    const result=await requestOversight(type,payload,keys.current.get('licence-wind-down',intent));
    if(result)keys.current.clear('licence-wind-down',intent);
    return result;
  };

  const start = async (event) => {
    event.preventDefault();
    if(!startReady||!status.isCurrent())return;
    const done=await action.run(async()=>{
      const ok=await requestDialog({kind:'confirm',title:t('adminLicence.windDownStart'),description:t('adminLicence.windDownStartConfirm',{date:form.redemptionDeadline})});
      if(!ok||!action.guard()||!status.isCurrent()||!deadlineValid(form.redemptionDeadline))return null;
      return queue('credit_wind_down_start',{reason:form.reason.trim(),redemptionDeadline:form.redemptionDeadline});
    },'adminLicence.requested');
    if(done){setForm({reason:'',redemptionDeadline:''});status.reload();}
  };
  const step=async(type)=>{
    if(!planActionsReady||!status.isCurrent())return;
    const done=await action.run(async()=>{
      const ok=await requestDialog({kind:'confirm',title:actionTypeLabel(t,type),description:t('adminLicence.windDownStepConfirm',{type:actionTypeLabel(t,type),id:plan.id})});
      if(!ok||!action.guard()||!status.isCurrent())return null;
      return queue(type,{planId:plan.id});
    },'adminLicence.requested');
    if(done)status.reload();
  };
  const cancel=async()=>{
    if(!planActionsReady||!status.isCurrent())return;
    const done=await action.run(async()=>{
      const reason=await requestDialog({kind:'text',title:t('adminLicence.windDownCancel'),description:t('adminLicence.windDownCancelHelp'),label:t('adminLicence.col.reason'),maxLength:4000});
      if(!reason?.trim()||!action.guard()||!status.isCurrent())return null;
      return queue('credit_wind_down_cancel',{planId:plan.id,reason:reason.trim()});
    },'adminLicence.requested');
    if(done)status.reload();
  };
  const notify=async()=>{
    if(!planActionsReady||!status.isCurrent())return;
    const done=await action.run(async()=>{
      const ok=await requestDialog({kind:'confirm',title:t('adminLicence.notifyHolders'),description:t('adminLicence.notifyHoldersConfirm',{id:plan.id})});
      if(!ok||!action.guard()||!status.isCurrent())return null;
      return adminApi.post(`${LICENCE_API}/wind-down/${encodeURIComponent(plan.id)}/notify`,{limit:500});
    },'adminLicence.done');
    if(done)status.reload();
  };

  return (
    <div className="space-y-4">
      <Notices notice={action.notice} error={action.error || status.error} />
      <Panel title={t('adminLicence.windDownTitle')} detail={t('adminLicence.windDownDetail')}>
        {status.loading?<p role="status" className="text-sm text-fg-gray-muted">{t('adminLoading')}</p>
          :status.error?<p role="alert">{status.error}</p>
          :status.ready&&plan?(
          <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div><dt className="text-xs text-fg-gray-muted">{t('adminLicence.col.status')}</dt><dd>{t(`adminLicence.status.${plan.status}`, { defaultValue: plan.status })}</dd></div>
            <div><dt className="text-xs text-fg-gray-muted">{t('adminLicence.col.deadline')}</dt><dd><bdi>{plan.redemption_deadline?String(plan.redemption_deadline).slice(0,10):'—'}</bdi></dd></div>
            <div><dt className="text-xs text-fg-gray-muted">{t('adminLicence.col.holders')}</dt><dd>{plan.holder_count??'—'}</dd></div>
            <div><dt className="text-xs text-fg-gray-muted">{t('adminLicence.col.reason')}</dt><dd>{plan.reason||'—'}</dd></div>
          </dl>
        ):status.ready?<p className="text-sm text-fg-gray-muted">{t('adminLicence.windDownNone')}</p>:null}
        {active && (
          <div className="flex flex-wrap gap-2">
            {action.canWrite&&<><ActionButton disabled={!planActionsReady} onClick={notify}>{t('adminLicence.notifyHolders')}</ActionButton>
            <ActionButton disabled={!planActionsReady} onClick={() => step('credit_wind_down_issue_redemptions')}>{t('adminLicence.issueRedemptions')}</ActionButton>
            <ActionButton disabled={!planActionsReady} onClick={() => step('credit_wind_down_mark_unclaimed')}>{t('adminLicence.markUnclaimed')}</ActionButton>
            <ActionButton disabled={!planActionsReady} onClick={() => step('credit_wind_down_complete')}>{t('adminLicence.windDownComplete')}</ActionButton>
            <ActionButton tone="danger" disabled={!planActionsReady} onClick={cancel}>{t('adminLicence.windDownCancel')}</ActionButton></>}
            <ActionButton readOnly disabled={action.busy} onClick={() => setHoldersFor(visibleHolders?null:plan.id)}>{visibleHolders ? t('adminLicence.hide') : t('adminLicence.viewHolders')}</ActionButton>
          </div>
        )}
        <LicenceTable
          loading={status.loading}
          error={status.error}
          onRetry={status.reload}
          rows={(status.data?.byStatus || []).map((r) => ({ ...r, id: `${r.status}-${r.currency}` }))}
          columns={[
            {key:'status',render:v=>v?t(`adminLicence.status.${v}`,{defaultValue:v}):'—'}, { key: 'currency' }, { key: 'holders' },
            { key: 'snapshot_minor', label: 'amount', kind: 'money' },
            { key: 'redeemed_minor', label: 'redeemed', kind: 'money' },
          ]}
        />
      </Panel>
      {visibleHolders&&<Holders key={plan.id} planId={plan.id}/>}
      <Panel title={t('adminLicence.redeemableTitle')} detail={t('adminLicence.redeemableDetail')}>
        <LicenceTable
          loading={status.loading}
          error={status.error}
          onRetry={status.reload}
          rows={(status.data?.redeemable?.totals || []).map((r) => ({ ...r, id: `${r.account_type}-${r.currency}` }))}
          columns={[
            {key:'account_type',label:'type',render:v=>v?t(`adminLicence.accountType.${v}`,{defaultValue:v}):'—'}, { key: 'currency' }, { key: 'holders' },
            { key: 'total_minor', label: 'amount', kind: 'money' },
            { key: 'reserved_minor', label: 'reserved', kind: 'money' },
          ]}
        />
      </Panel>
      {canStart&&(
        <Panel title={t('adminLicence.windDownStart')} detail={t('adminLicence.windDownStartRequestHelp')}>
          <form onSubmit={start} className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] sm:items-end">
            <Field label={t('adminLicence.col.reason')}><input required disabled={action.busy} data-track-private minLength={10} maxLength={4000} value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} className={inputClass} /></Field>
            <Field label={t('adminLicence.col.deadline')}><input required disabled={action.busy} type="date" value={form.redemptionDeadline} onChange={(e) => setForm((f) => ({ ...f, redemptionDeadline: e.target.value }))} className={inputClass} /></Field>
            <ActionButton type="submit" tone="danger" disabled={!startReady}>{t('adminLicence.windDownStart')}</ActionButton>
          </form>
        </Panel>
      )}
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
    </div>
  );
}

const HOLDER_PAGE = 200;

function Holders({ planId }) {
  const { t } = useTranslation('credit');
  const [afterId, setAfterId] = useState(null);
  const holders = useLicenceGet(`/wind-down/${encodeURIComponent(planId)}/holders`, { limit: HOLDER_PAGE, after_id: afterId || undefined },data=>Array.isArray(data?.holders));
  const rows=holders.ready?holders.data.holders:[];
  return (
    <Panel
      title={t('adminLicence.holdersTitle')}
      actions={(
        <>
          {afterId && <ActionButton readOnly disabled={!holders.ready} onClick={() => setAfterId(null)}>{t('adminLicence.firstPage')}</ActionButton>}
          {rows.length === HOLDER_PAGE && <ActionButton readOnly disabled={!holders.ready} onClick={() => setAfterId(rows[rows.length - 1].id)}>{t('adminLicence.nextPage')}</ActionButton>}
        </>
      )}
    >
      {holders.ready&&<p className="text-sm text-fg-gray-muted">{t('adminLicence.loadedRecords',{count:rows.length})}</p>}
      <LicenceTable
          loading={holders.loading}
          error={holders.error}
          onRetry={holders.reload}
        rows={rows}
        columns={[
          {key:'account_type',label:'type',render:v=>v?t(`adminLicence.accountType.${v}`,{defaultValue:v}):'—'}, {key:'status',render:v=>v?t(`adminLicence.status.${v}`,{defaultValue:v}):'—'},
          { key: 'snapshot_balance_minor', label: 'amount', kind: 'money', currencyKey: 'currency_code' },
          { key: 'redeemed_minor', label: 'redeemed', kind: 'money', currencyKey: 'currency_code' },
          { key: 'notice_sent_at', label: 'notified', kind: 'date' },
          { key: 'paid_at', label: 'date', kind: 'date' },
        ]}
      />
    </Panel>
  );
}
