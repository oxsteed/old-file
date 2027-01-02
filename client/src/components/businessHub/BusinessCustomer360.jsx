// Business Hub > Clients > All customers: the business-scoped Customer 360.
// Shows only this business's own relationship with each customer (CRM record,
// appointments, invoices, restaurant orders) as allowed by the caller's
// permissions and store scope. Read-only; every read is audited server-side.

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getBusinessCustomer360, listBusinessCustomers360 } from '../../api/businesses';
import { formatDate, formatMoney } from '../../lib/format';
import { formatMoney as formatMinorMoney } from '../../shared/money.js';
import '../../styles/BusinessCustomer360.css';

const K = 'businessCustomer360';

function Section({ title, state, children, copy }) {
  return (
    <section className="bc360-section" data-section-state={state}>
      <h4>{title}</h4>
      {state === 'restricted' ? <p className="bc360-muted">{copy('restricted')}</p>
        : state === 'none' ? <p className="bc360-muted">{copy('none')}</p> : children}
    </section>
  );
}

export default function BusinessCustomer360({ bizId, currency }) {
  const { t } = useTranslation();
  const copy = (key, o) => t(`${K}.${key}`, o);
  const [search, setSearch] = useState('');
  const [list, setList] = useState({ customers: [], nextCursor: null });
  const [state, setState] = useState('loading');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailState, setDetailState] = useState('idle');
  // Domain 1 #9: a failed "Load more" must not wipe the loaded list; the
  // failure is an inline notice and the More button stays for a retry.
  const [moreError, setMoreError] = useState(false);
  const latest = useRef(0);
  const listSeq = useRef(0),moreLock=useRef(false),listAbort=useRef(null);
  const [loadingMore,setLoadingMore]=useState(false),[retry,setRetry]=useState(0);
  const activeScope=useRef('');
  const scope=JSON.stringify([bizId,search]);
  activeScope.current=scope;
  const load = async (cursor = null, expectedScope=scope) => {
    if(cursor&&moreLock.current)return;
    const n=++listSeq.current; if(cursor){moreLock.current=true;setLoadingMore(true);}
    else listAbort.current?.abort();
    const controller=new AbortController();listAbort.current=controller;
    const current=()=>activeScope.current===expectedScope&&listSeq.current===n&&!controller.signal.aborted;
    setMoreError(false);
    try{
      const data=await listBusinessCustomers360(bizId,{search:search||undefined,cursor:cursor||undefined},{signal:controller.signal});
      if(!current())return;
      if(!Array.isArray(data?.customers))throw Error('invalid customer list');
      setList(prev=>{const merged=cursor?[...prev.customers,...data.customers]:data.customers;return {...data,customers:[...new Map(merged.map(c=>[c.key,c])).values()]};});
      if(!cursor)setState('ready');
    }catch(e){if(current()){if(cursor)setMoreError(true);else setState(e?.response?.status===403?'forbidden':'error');}}
    finally{if(current()){moreLock.current=false;setLoadingMore(false);}}
  };
  useEffect(()=>{
    if(!bizId)return;
    ++listSeq.current;listAbort.current?.abort();moreLock.current=false;setLoadingMore(false);
    ++latest.current;setSelected(null);setDetail(null);setDetailState('idle');setList({customers:[],nextCursor:null});setState('loading');
    const timer=setTimeout(()=>load(null,scope),search?250:0);
    return()=>{clearTimeout(timer);++listSeq.current;++latest.current;listAbort.current?.abort();moreLock.current=false;};
  },[bizId,search,retry]);

  const open = async (key) => {
    const id = ++latest.current,expectedScope=scope;
    setDetail(null);
    setSelected(key);
    setDetailState('loading');
    try {
      const d = await getBusinessCustomer360(bizId, key);
      if (latest.current === id&&activeScope.current===expectedScope) { setDetail(d); setDetailState('ready'); }
    } catch {
      if (latest.current === id&&activeScope.current===expectedScope) setDetailState('error');
    }
  };
  const money = (minor, cur) => {if(!cur || minor==null || !Number.isSafeInteger(Number(minor)))return '—';return formatMinorMoney(Number(minor),cur);};

  return (
    <div className="bc360-root">
      <p className="bc360-intro">{copy('intro')}</p>
      <label className="bc360-search">
        <span>{copy('search')}</span>
        <input type="search" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
      </label>
      {state === 'loading' && <p role="status">{copy('loading')}</p>}
      {state === 'error' && <div><p role="alert">{copy('loadFailed')}</p><button type="button" onClick={()=>setRetry(x=>x+1)} data-track-private>{copy('retry')}</button></div>}
      {state === 'forbidden' && <p role="alert">{copy('forbidden')}</p>}
      {state === 'ready' && (
        <div className="bc360-layout">
          <div className="bc360-list">
            {list.access?.customers === 'assigned' && <p className="bc360-muted">{copy('assignedOnly')}</p>}
            {!list.customers.length ? <p>{copy('empty')}</p> : (
              <ul>
                {list.customers.map((c) => (
                  <li key={c.key}>
                    <button type="button" aria-pressed={selected === c.key} onClick={() => open(c.key)} data-customer={c.key} data-track="ui.31436a55e3.1">
                      <strong><bdi>{c.name || copy('unnamed')}</bdi></strong>
                      <span>{(c.via || []).map((v) => copy(`via.${v}`)).join(' · ')}</span>
                      {c.lastAt && <span>{copy('lastSeen', { date: formatDate(c.lastAt) })}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list.nextCursor && (
              <button type="button" className="bct-btn ghost" disabled={loadingMore} onClick={() => load(list.nextCursor)} data-track="ui.31436a55e3.2">{copy('more')}</button>
            )}
            {moreError && <p role="alert">{copy('moreFailed')}</p>}
          </div>
          <div className="bc360-detail" aria-live="polite">
            {detailState === 'idle' && <p className="bc360-muted">{copy('pick')}</p>}
            {detailState === 'loading' && <p role="status">{copy('loading')}</p>}
            {detailState === 'error' && (
              <div>
                <p role="alert">{copy('loadFailed')}</p>
                <button type="button" onClick={() => selected && open(selected)} data-track="ui.31436a55e3.3">{copy('retry')}</button>
              </div>
            )}
            {detailState === 'ready' && detail && (
              <article data-panel="business-customer360">
                <h3><bdi>{detail.customer.name || copy('unnamed')}</bdi></h3>
                <p className="bc360-muted">{copy('scopeNote')}</p>
                {detail.customer.client ? (
                  <dl className="bc360-facts">
                    <div><dt>{copy('status')}</dt><dd>{t(`businessClients.status.${detail.customer.client.status}`, { defaultValue: detail.customer.client.status })}</dd></div>
                    {detail.customer.client.email && <div><dt>{copy('email')}</dt><dd><bdi>{detail.customer.client.email}</bdi></dd></div>}
                    {detail.customer.client.phone && <div><dt>{copy('phone')}</dt><dd><bdi dir="ltr">{detail.customer.client.phone}</bdi></dd></div>}
                    <div><dt>{copy('lifetime')}</dt><dd>{t('common.unavailable')}</dd></div>
                    {detail.customer.client.notes && <div><dt>{copy('notes')}</dt><dd>{detail.customer.client.notes}</dd></div>}
                  </dl>
                ) : <p className="bc360-muted">{copy('noCrm')}</p>}
                {detail.sections.messages&&<Section title={t('messages.title')} state={detail.sections.messages.state} copy={copy}><ul>{(detail.sections.messages.items||[]).map(m=><li key={m.id}><Link to={`/business/${bizId}/workspace/messages?conversationId=${encodeURIComponent(m.id)}`}>{t('messages.title')} · {formatDate(m.at)}</Link></li>)}</ul></Section>}
                <Section title={copy('appointments', { count: detail.sections.appointments.total || 0 })} state={detail.sections.appointments.state} copy={copy}>
                  {detail.sections.appointments.noShows > 0 && <p>{copy('noShows', { count: detail.sections.appointments.noShows })}</p>}
                  <ul>{(detail.sections.appointments.items || []).map((a) => (
                    <li key={a.id}><bdi>{a.service || '—'}</bdi> · {formatDate(a.at)} · {copy(`appointmentStatus.${a.status}`)}</li>
                  ))}</ul>
                </Section>
                <Section title={copy('orders', { count: detail.sections.orders.total || 0 })} state={detail.sections.orders.state} copy={copy}>
                  <p>{copy('paid', { amount: (detail.sections.orders.paidByCurrency||[]).map(x=>x.currency?money(x.amount,x.currency):'—').join(' · ')||'—' })}</p>
                  {detail.sections.orders.partialStores && <p className="bc360-muted">{copy('partialStores')}</p>}
                  <ul>{(detail.sections.orders.items || []).map((o) => (
                    <li key={o.id}><bdi>{o.restaurant}</bdi> · {formatDate(o.at)} · {money(o.totalCents, o.currency)} · {copy(`orderStatus.${o.status}`)}</li>
                  ))}</ul>
                </Section>
                <Section title={copy('invoices', { count: detail.sections.invoices.total || 0 })} state={detail.sections.invoices.state} copy={copy}>
                  <p>{copy('outstanding', { amount: (detail.sections.invoices.outstandingByCurrency||[]).map(x=>x.currency?formatMoney(x.amount,{currency:x.currency}):'—').join(' · ')||'—' })}</p>
                  <ul>{(detail.sections.invoices.items || []).map((i) => (
                    <li key={i.id}><bdi dir="ltr">{i.number}</bdi> · {formatDate(i.issued)} · {i.currency?formatMoney(i.total,{currency:i.currency}):'—'} · {copy(`invoiceStatus.${i.status}`)}</li>
                  ))}</ul>
                </Section>
              </article>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
