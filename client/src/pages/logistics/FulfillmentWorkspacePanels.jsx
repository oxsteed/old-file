import { useRef } from 'react';
import { AlertCircle, Inbox, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function WorkspaceTabs({tabs,selected,onSelect,id,label}) {
  const refs=useRef({});
  const selectKey=(e,key)=>{
    const i=tabs.findIndex(tab=>tab.key===key);
    const rtl=window.getComputedStyle(e.currentTarget).direction==='rtl';
    let next;
    if(e.key==='Home')next=0;
    else if(e.key==='End')next=tabs.length-1;
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      const shift=(e.key==='ArrowRight')!==rtl?1:-1;
      next=(i+shift+tabs.length)%tabs.length;
    }else return;
    e.preventDefault();const target=tabs[next].key;onSelect(target);refs.current[target]?.focus();
  };
  return <div className="lx-tabs lx-fulfillment-tabs" role="tablist" aria-label={label}>{tabs.map(({key,label})=><button key={key} ref={el=>{refs.current[key]=el;}} role="tab" type="button" id={id+'-'+key} aria-controls={id+'-panel'} aria-selected={selected===key} tabIndex={selected===key?0:-1} className="lx-tab" onClick={()=>onSelect(key)} onKeyDown={e=>selectKey(e,key)} data-track="ui.50f09c5961.1">{label}</button>)}</div>;
}
export function WorkspaceList({state,emptyLabel,accessLabel,offset=0,limit,paged=false,onPage,children,emptyAction}) {
  const {t,i18n}=useTranslation();const format=n=>new Intl.NumberFormat(i18n.language).format(n);
  if(state.loading)return <div className="lx-fulfillment-empty" role="status" aria-live="polite"><span className="lx-spinner" aria-hidden="true"/><p>{t('logistics.modal.loading')}</p></div>;
  if(state.error)return <div className="lx-fulfillment-error" role="alert"><AlertCircle aria-hidden="true" size={24}/><div><h2>{t('logistics.workspace.dataError.title')}</h2><p>{state.error==='forbidden' ? accessLabel||t('logistics.fulfillment.accessUnavailable'):t('logistics.marketplace.scopeUnavailable')}</p></div><button type="button" className="lx-btn-secondary" onClick={state.retry} data-track-private>{t('logistics.workspace.dataError.retry')}</button></div>;
  const rows=state.records||[];
  const hasMore=state.total != null ? offset+rows.length<state.total : Boolean(limit&&rows.length===limit);
  return <>
    <div className="lx-fulfillment-listhead"><p className="logistics-muted" role="status">{state.total!=null ? t('logistics.fulfillment.listRange',{from:format(rows.length?offset+1:0),to:format(rows.length?offset+rows.length:0),total:format(state.total)}):t('logistics.fulfillment.loadedRecords',{count:format(rows.length)})}</p>
      {!paged&&hasMore&&<p className="logistics-muted">{t('logistics.fulfillment.limitedRecords')}</p>}</div>
    {rows.length===0?<div className="lx-fulfillment-empty"><Inbox size={32} aria-hidden="true"/><p>{emptyLabel}</p>{emptyAction}</div>:children}
    {paged&&(offset>0||hasMore)&&<nav className="lx-fulfillment-pagination" aria-label={t('logistics.fulfillment.pagination')}><button type="button" className="lx-btn-secondary" onClick={()=>onPage(Math.max(0,offset-limit))} disabled={offset===0} data-track="ui.50f09c5961.2"><ChevronLeft aria-hidden="true" className="lx-direction-icon" size={18}/>{t('logistics.fulfillment.previous')}</button><button type="button" className="lx-btn-secondary" onClick={()=>onPage(offset+limit)} disabled={!hasMore} data-track="ui.50f09c5961.3"><ChevronRight aria-hidden="true" className="lx-direction-icon" size={18}/>{t('common.next')}</button></nav>}
  </>;
}
export function Fact({label,children,tone}) {return <div className="lx-fulfillment-fact"><dt>{label}</dt><dd data-tone={tone}>{children ?? '—'}</dd></div>;}
