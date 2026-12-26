import { useState } from 'react';
import { AdminActionDialog, useCreditDialog } from '../shared';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, downloadLicenceFile, inputClass, useLicenceAction, useLicenceGet,
} from './licenceShared';

function isoDay(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

/**
 * Regulator report packs (§9) with a SHA-256 over every file, and the
 * daily external anchors of the audit hash chains with their last
 * verification result.
 */
export default function ReportsSection() {
  const { t } = useTranslation('credit');
  const packs = useLicenceGet('/report-packs', { limit: 100 },data=>Array.isArray(data?.types)&&Array.isArray(data?.packs));
  const anchors = useLicenceGet('/audit-anchors', { limit: 60 },data=>Array.isArray(data?.anchors));
  const action = useLicenceAction();
  const {dialog,requestDialog,resolveDialog}=useCreditDialog();
  const [form, setForm] = useState({ packType: '', from: isoDay(-30), to: isoDay(0) });
  const [anchorRecord,setAnchorRecord]=useState(null);
  const anchor=anchors.ready&&anchorRecord?.scope===anchors.scopeKey&&anchorRecord?.isCurrent()&&anchors.data?.anchors.some(row=>row.anchor_date===anchorRecord?.data?.anchor_date)?anchorRecord.data:null;
  const packRows=packs.ready?packs.data.packs:[];
  const anchorRows=anchors.ready?anchors.data.anchors:[];
  const isoValid=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
  const periodValid=isoValid(form.from)&&isoValid(form.to)&&form.from<=form.to&&(Date.parse(form.to)-Date.parse(form.from))/86400000<=400;
  const generateReady=action.canWrite&&packs.ready&&packs.data?.types.includes(form.packType)&&periodValid;
  const anchorActionsReady=action.canWrite&&anchors.ready&&!action.busy;

  const generate = async (event) => {
    event.preventDefault();
    if(!generateReady||action.busy||!packs.isCurrent())return;
    const done=await action.run(()=>action.guard()&&packs.isCurrent()?adminApi.post(`${LICENCE_API}/report-packs`,form):null,'adminLicence.generated');
    if(done)packs.reload();
  };
  const download=(pack,name)=>{
    if(action.busy||!packs.isCurrent()||!pack.files?.includes(name))return;
    return action.runRead(()=>downloadLicenceFile(`/report-packs/${encodeURIComponent(pack.id)}/files/${encodeURIComponent(name)}`,`${pack.pack_type}-${pack.period_from}-${pack.period_to}-${name}`,undefined,()=>packs.isCurrent()&&action.readGuard()));
  };
  const anchorNow = async () => {
    if(!anchorActionsReady||!anchors.isCurrent())return;
    const done=await action.run(async()=>{
      const confirmed=await requestDialog({kind:'confirm',title:t('adminLicence.anchorNow'),description:t('adminLicence.anchorNowConfirm')});
      if(!confirmed||!action.guard()||!anchors.isCurrent())return null;
      return adminApi.post(`${LICENCE_API}/audit-anchors/run`);
    },'adminLicence.done');
    if(done){setAnchorRecord(null);anchors.reload();}
  };
  // Gap fill 10: open one day's anchor (GET /audit-anchors/:date) to read
  // the exact payload whose SHA-256 was sent out of band.
  const openAnchor = async (row) => {
    if(action.busy||!anchors.isCurrent())return;
    if(anchor?.anchor_date===row.anchor_date){setAnchorRecord(null);return;}
    setAnchorRecord(null);
    const result=await action.runRead(()=>adminApi.get(`${LICENCE_API}/audit-anchors/${encodeURIComponent(row.anchor_date)}`));
    if(result?.data?.anchor_date===row.anchor_date&&anchors.isCurrent())setAnchorRecord({scope:anchors.scopeKey,isCurrent:anchors.isCurrent,data:result.data});
    else if(result&&anchors.isCurrent())action.setError(t('adminLicence.loadFailed'));
  };
  const verify = async () => {
    if(!anchorActionsReady||!anchors.isCurrent())return;
    const done=await action.run(()=>action.guard()&&anchors.isCurrent()?adminApi.post(`${LICENCE_API}/audit-anchors/verify`,{limit:30}):null,'adminLicence.done');
    if(done){setAnchorRecord(null);anchors.reload();}
  };

  return (
    <div className="space-y-4">
      <Notices notice={action.notice} error={action.error || packs.error || anchors.error} />
      <Panel title={t('adminLicence.packsTitle')} detail={t('adminLicence.packsDetail')}>
        {action.canWrite&&<form onSubmit={generate} className="flex flex-wrap items-end gap-3">
          <Field label={t('adminLicence.col.type')}>
            <select required disabled={action.busy||!packs.ready} value={form.packType} onChange={(e) => setForm((f) => ({ ...f, packType: e.target.value }))} className={inputClass}>
              <option value="">{t('adminLicence.chooseType')}</option>
              {(packs.data?.types || []).map((type) => <option key={type} value={type}>{t(`adminLicence.pack.${type}`, { defaultValue: type })}</option>)}
            </select>
          </Field>
          <Field label={t('adminLicence.from')}><input type="date" disabled={action.busy||!packs.ready} required value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} className={inputClass} /></Field>
          <Field label={t('adminLicence.to')}><input type="date" disabled={action.busy||!packs.ready} required value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} className={inputClass} /></Field>
          <ActionButton type="submit" tone="primary" disabled={action.busy||!generateReady}>{t('adminLicence.generate')}</ActionButton>
        </form>}
        {action.canWrite&&!periodValid&&<p role="status">{t('adminLicence.reportPeriodInvalid')}</p>}
        {packs.ready&&<p className="text-sm text-fg-gray-muted">{t('adminLicence.loadedRecords',{count:packRows.length})}</p>}
        <LicenceTable
          loading={packs.loading}
          error={packs.error}
          onRetry={packs.reload}
          rows={packRows}
          columns={[
            { key: 'pack_type', label: 'type', render: (v) => t(`adminLicence.pack.${v}`, { defaultValue: v }) },
            { key: 'period_from', label: 'from' },
            { key: 'period_to', label: 'to' },
            { key: 'sha256', label: 'sha', render: (v) => <code dir="ltr" className="break-all">{v}</code> },
            { key: 'generated_at', label: 'created', kind: 'date' },
          ]}
          actions={(pack) => (pack.files || []).map((name) => (
            <ActionButton key={name} readOnly disabled={action.busy||!packs.ready} onClick={() => download(pack, name)}>{t('adminLicence.downloadFile', { file: name })}</ActionButton>
          ))}
        />
      </Panel>
      <Panel
        title={t('adminLicence.anchorsTitle')}
        detail={t('adminLicence.anchorsDetail')}
        actions={action.canWrite?(
          <>
            <ActionButton disabled={!anchorActionsReady} onClick={anchorNow}>{t('adminLicence.anchorNow')}</ActionButton>
            <ActionButton disabled={!anchorActionsReady} onClick={verify}>{t('adminLicence.verifyAnchors')}</ActionButton>
          </>
        ):undefined}
      >
        {anchors.ready&&<p className="text-sm text-fg-gray-muted">{t('adminLicence.loadedRecords',{count:anchorRows.length})}</p>}
        <LicenceTable
          loading={anchors.loading}
          error={anchors.error}
          onRetry={anchors.reload}
          rows={anchorRows}
          columns={[
            { key: 'anchor_date', label: 'date' },
            { key: 'payload_sha256', label: 'sha', render: (v) => <code dir="ltr" className="break-all">{v}</code> },
            {key:'email_status',label:'emailCopy',render:v=>v?t(`adminLicence.status.${v}`,{defaultValue:v}):'—'},
            {key:'r2_status',label:'storageCopy',render:v=>v?t(`adminLicence.status.${v}`,{defaultValue:v}):'—'},
            { key: 'last_verification', label: 'result', render: (v) => (v?.ok===true?t('adminLicence.verifiedOk'):v?.ok===false?t('adminLicence.verifyProblems',{problems:(v.problems||[]).join(', ')}):'—') },
            { key: 'last_verified_at', label: 'checked', kind: 'date' },
          ]}
          actions={(row) => (
            <ActionButton readOnly disabled={action.busy||!anchors.ready} onClick={() => openAnchor(row)}>
              {anchor?.anchor_date === row.anchor_date ? t('adminLicence.hide') : t('adminLicence.viewAnchor')}
            </ActionButton>
          )}
        />
        {anchor && (
          <section data-track-private aria-label={t('adminLicence.anchorDetailTitle', { date: anchor.anchor_date })} data-anchor={anchor.anchor_date} className="space-y-2">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t('adminLicence.anchorDetailTitle', { date: anchor.anchor_date })}</h3>
            <p className="text-xs text-fg-gray-muted">{t('adminLicence.anchorDetailHelp')}</p>
            <p className="text-xs"><span className="font-semibold">{t('adminLicence.col.sha')}</span> <code dir="ltr" className="break-all">{anchor.payload_sha256}</code></p>
            <pre dir="ltr" className="max-h-96 overflow-auto rounded-lg bg-gray-50 dark:bg-gray-950 p-3 text-start text-xs">{JSON.stringify(anchor.payload, null, 2)}</pre>
          </section>
        )}
      </Panel>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog}/>
    </div>
  );
}
