import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, RotateCcw } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { formatCreditDateTime } from '../../../lib/creditDateTime';
import { formatAdminMinor } from '../../lib/creditAdminAmounts';
import {useAuth} from '../../../hooks/useAuth';
import '../../../styles/CreditAdminExperience.css';
import { safeCreditErrorMessage } from '../../../lib/creditErrors';

const PAGE_LIMIT = 100;

function money(cents,currency,locale){return formatAdminMinor(cents,currency,locale);}

function dateTime(value, t) {
  return formatCreditDateTime(value, value ? t('adminCreditBackfill.unknownDate') : t('adminCreditBackfill.notAvailable'), t.lng);
}

export default function OxsteedCreditBackfill({busy=false}){const {user}=useAuth();return <BackfillWorkspace key={JSON.stringify([user?.id,user?.role])} busy={busy}/>;}
function BackfillWorkspace({ busy = false }) {
  const {t,i18n}=useTranslation('credit');
  const epoch=useRef(0),live=useRef(true),lock=useRef(false),confirmed=useRef(null);
  useEffect(()=>{live.current=true;return()=>{live.current=false;epoch.current++;confirmed.current=null;}},[]);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [readError,setReadError]=useState(false);
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [confirmMode, setConfirmMode] = useState(null);
  const [page, setPage] = useState(0);

  const load = async (nextPage = page) => {
    if(!live.current)return;
    const token=++epoch.current;confirmed.current=null;setLoading(true);setError('');setReadError(false);setRows([]);setTotal(null);setSelected(new Set());setConfirmMode(null);
    try{
      const response=await adminApi.get('/admin/super/oxsteed-credit/backfill/parked',{params:{limit:PAGE_LIMIT,offset:nextPage*PAGE_LIMIT}});
      if(!live.current||token!==epoch.current)return;
      if(!Array.isArray(response.data?.rows))throw Error('Unavailable parked rows');
      const nextRows=response.data.rows;
      const nextTotal=response.data?.total==null?null:Number(response.data.total);
      if(!Number.isSafeInteger(nextTotal)||nextTotal<0)throw Error('Unavailable parked total');
      if(!nextRows.length&&nextPage>0&&nextTotal>0){await load(Math.max(0,Math.min(nextPage-1,Math.ceil(nextTotal/PAGE_LIMIT)-1)));return;}
      setRows(nextRows);setTotal(nextTotal);setPage(nextPage);confirmed.current={rows:nextRows,total:nextTotal};
    }catch(err){if(live.current&&token===epoch.current){setReadError(true);setError(safeCreditErrorMessage(err,t('adminCreditBackfill.loadError')));}}
    finally{if(live.current&&token===epoch.current)setLoading(false);}
  };
  useEffect(()=>{load();},[]);
  const readReady=!!confirmed.current&&!loading&&!readError;
  const decideMode=mode=>{if(readReady&&!lock.current&&!busy)setConfirmMode({mode,ids:mode==='selected'?[...selected]:null,total,source:confirmed.current});};
  const toggleRow = (id) => {
    if(!readReady||confirmMode||saving||busy)return;
    setSelected((prev) => {
      const next = new Set(prev);
      const key = String(id);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if(!readReady||confirmMode||saving||busy)return;
    setSelected((prev) => {
      if (prev.size === rows.length && rows.length > 0) return new Set();
      return new Set(rows.map((row) => String(row.id)));
    });
  };

  const confirmRequeue = async () => {
    if (!confirmMode||!readReady||confirmMode.source!==confirmed.current||lock.current||busy) return;
    const {ids,mode}=confirmMode;
    if(mode==='selected'&&(!ids?.length||ids.some(id=>!rows.some(row=>String(row.id)===id))))return;
    lock.current=true;setSaving(true);
    setError('');
    setNotice('');
    try {
      // Domain 7 #17: requeue-everything is an explicit all: true; the
      // server no longer defaults a missing id list to the whole queue.
      const response = await adminApi.post('/admin/super/oxsteed-credit/backfill/requeue', { ids, all: mode === 'all' });
      const requeued = response.data?.requeued;
      if(!Number.isSafeInteger(Number(requeued))||requeued==null||Number(requeued)<0)throw Error('Unavailable requeue result');
      if(!live.current)return;
      setNotice(t('adminCreditBackfill.requeued', { count: requeued }));
      setConfirmMode(null);
      await load();
    } catch (err) {
      if(live.current){await load();setError(safeCreditErrorMessage(err,t('adminCreditBackfill.requeueError')));}
    } finally {
      lock.current=false;if(live.current)setSaving(false);
    }
  };

  const allSelected = rows.length > 0 && selected.size === rows.length;

  return <div className="credit-admin-experience ca-backfill space-y-6">
    {error && <p className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{error}</p>}
    {notice && <p className="rounded-xl border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</p>}

    <section className="ca-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-fg-orange-muted">{t('adminCreditBackfill.eyebrow')}</p>
          <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{t('adminCreditBackfill.title')}</h2>
          <p className="mt-1 max-w-2xl text-xs leading-5 text-fg-gray-muted">{t('adminCreditBackfill.description')}</p>
        </div>
        <button type="button" onClick={() => load()} disabled={loading || saving || busy || !!confirmMode} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"><RefreshCw className="h-3.5 w-3.5" />{t('adminCreditBackfill.refresh')}</button>
      </div>

      <div className="mt-4 ca-actions">
        <button type="button" className="ca-secondary" aria-pressed={allSelected} onClick={toggleAll} disabled={!readReady||saving||busy||!!confirmMode||!rows.length}>{t('adminCreditBackfill.selectAll')}</button>
        <button type="button" onClick={() => decideMode('selected')} disabled={!readReady || saving || busy || selected.size === 0 || !!confirmMode} className="ca-primary"><RotateCcw className="h-3.5 w-3.5" />{t('adminCreditBackfill.requeueSelected', { count: selected.size })}</button>
        <button type="button" onClick={() => decideMode('all')} disabled={!readReady || saving || busy || total===0 || !!confirmMode} className="ca-secondary"><RotateCcw className="h-3.5 w-3.5" />{t('adminCreditBackfill.requeueAll')}</button>
        <span className="text-xs text-fg-gray-muted">{t('adminCreditBackfill.selectedCount', { selected: selected.size, total: rows.length })}</span>
        <span className="text-xs text-fg-gray-muted">{t('adminCreditBackfill.parkedTotal', { total:total??'—' })}</span>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => load(page - 1)} disabled={!readReady || saving || busy || page===0 || !!confirmMode} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminCreditBackfill.previousPage')}</button>
        <span className="text-xs text-fg-gray-muted">{t('adminCreditBackfill.pageInfo', { page: page + 1, pages: total==null?'—':Math.max(1, Math.ceil(total / PAGE_LIMIT)) })}</span>
        <button type="button" onClick={() => load(page + 1)} disabled={!readReady || saving || busy || total==null || (page + 1) * PAGE_LIMIT >= total || !!confirmMode} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminCreditBackfill.nextPage')}</button>
      </div>

      {confirmMode && <div className="mt-4 rounded-xl border border-line-amber-500/65 bg-amber-500/5 p-3">
        <p className="text-xs text-fg-amber-strong">{confirmMode.mode === 'selected' ? t('adminCreditBackfill.confirmSelected', { count: confirmMode.ids.length }) : t('adminCreditBackfill.confirmAll', { count: confirmMode.total })}</p>
        <p className="mt-1 text-[11px] leading-4 text-fg-gray-muted">{t('adminCreditBackfill.confirmDetail')}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={confirmRequeue} disabled={!readReady||saving || busy} className="ca-primary px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-amber-hover disabled:opacity-85">{t('adminCreditBackfill.confirmRequeue')}</button>
          <button type="button" onClick={() => setConfirmMode(null)} disabled={saving || busy} className="rounded-lg border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('adminCreditBackfill.cancel')}</button>
        </div>
      </div>}

      <div className="mt-5 ca-table-wrap ca-table-mobile">
        {loading ? <div className="py-14 text-center text-sm text-fg-gray-muted">{t('adminCreditBackfill.loading')}</div> : readError ? null : (
          <table className="ca-table" role="table">
            <thead role="rowgroup" className="bg-gray-50/70 dark:bg-gray-950/70 text-fg-gray-muted">
              <tr>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium"><input type="checkbox" aria-label={t('adminCreditBackfill.selectAll')} checked={allSelected} onChange={toggleAll} disabled={!readReady||saving||busy||!!confirmMode||rows.length===0} className="h-4 w-4 accent-emerald-600" /></th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.rowId')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.ledgerEntry')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.restaurant')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.entryType')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.referenceType')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.amount')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.attempts')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.lastError')}</th>
                <th scope="col" role="columnheader" className="px-3 py-3 font-medium">{t('adminCreditBackfill.created')}</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-gray-200 dark:divide-gray-800">
              {!rows.length ? <tr><td colSpan="10" className="px-3 py-10 text-center text-fg-gray-muted">{t('adminCreditBackfill.noRows')}</td></tr> :
                rows.map((row) => {
                  const key = String(row.id);
                  return <tr key={key}>
                    <td role="cell" data-label={t('adminCreditBackfill.selectAll')} className="px-3 py-3"><input type="checkbox" aria-label={t('adminCreditBackfill.selectRow', { id: key })} checked={selected.has(key)} disabled={!readReady||saving||busy||!!confirmMode} onChange={() => toggleRow(row.id)} className="h-4 w-4 accent-emerald-600" /></td>
                    <td role="cell" data-label={t('adminCreditBackfill.rowId')} className="px-3 py-3 font-mono text-[10px] text-fg-gray">{key}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.ledgerEntry')} className="px-3 py-3 font-mono text-[10px] text-fg-gray">{row.ledger_entry_id || row.ledgerEntryId || t('adminCreditBackfill.notAvailable')}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.restaurant')} className="px-3 py-3 font-mono text-[10px] text-fg-gray">{row.restaurant_id || row.restaurantId || t('adminCreditBackfill.notAvailable')}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.entryType')} className="px-3 py-3 text-gray-700 dark:text-gray-300">{row.entry_type || row.entryType || t('adminCreditBackfill.notAvailable')}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.referenceType')} className="px-3 py-3 text-gray-700 dark:text-gray-300">{row.reference_type || row.referenceType || t('adminCreditBackfill.notAvailable')}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.amount')} className="px-3 py-3 font-semibold text-gray-900 dark:text-white">{money(row.amount_cents ?? row.amountCents,row.currency_code||row.currencyCode,i18n.language)}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.attempts')} className="px-3 py-3 text-fg-gray dark:text-gray-400">{row.attempts ?? 0}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.lastError')} className="max-w-[320px] px-3 py-3 text-[11px] leading-4 text-fg-red">{row.last_error || row.lastError || t('adminCreditBackfill.notAvailable')}</td>
                    <td role="cell" data-label={t('adminCreditBackfill.created')} className="px-3 py-3 text-fg-gray-muted">{dateTime(row.created_at || row.createdAt, t)}</td>
                  </tr>;
                })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  </div>;
}
