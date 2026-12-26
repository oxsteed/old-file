import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PackageSearch, Building2, Plus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { listSourcingRequests, listSuppliers } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import RequestPreview from '../../components/logistics/RequestPreview';
import { WorkspaceTabs, WorkspaceList, Fact } from './FulfillmentWorkspacePanels';
import { useFulfillmentList, listPayload, localNumber, numberOrNull } from './fulfillmentWorkspaceReads';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/FulfillmentWorkspace.css';

const limit=20;
const requestRead=async offset=>listPayload(await listSourcingRequests({limit,offset}),'requests');
const supplierRead=async offset=>listPayload(await listSuppliers({limit,offset}),'suppliers');
export default function SourcingPage() {
  const {user}=useAuth();
  return <SourcingWorkspace key={JSON.stringify([user?.id,user?.role,user?.logistics_role])}/>;
}
function SourcingWorkspace() {
  const {t}=useTranslation();
  const [tab,setTab]=useState('my-requests');
  const [previewId,setPreviewId]=useState(null);
  const tabs=[{key:'my-requests',label:t('logistics.sourcing.myRequests')},{key:'suppliers',label:t('logistics.sourcing.suppliers')}];
  const selectTab=next=>{setPreviewId(null);setTab(next);};
  return <PageShell><LogisticsLayout className="logistics-experience logistics-fulfillment" title={t('logistics.sourcing.title')} subtitle={t('logistics.sourcing.subtitle')}
    actions={<Link className="lx-btn-primary lx-next-step-action" to="/logistics/requests/new"><Plus size={18} aria-hidden="true"/>{t('logistics.sourcing.newRequest')}</Link>}>
    <WorkspaceTabs tabs={tabs} selected={tab} onSelect={selectTab} id="sourcing-views" label={t('logistics.sourcing.tabsLabel')}/>
    <div role="tabpanel" id="sourcing-views-panel" aria-labelledby={'sourcing-views-'+tab}>
      <SourcingResults key={tab} tab={tab} onPreview={setPreviewId}/>
    </div>
    </LogisticsLayout>
    <RequestPreview key={previewId} id={previewId} open={previewId!==null} onClose={()=>setPreviewId(null)}/>
  </PageShell>;
}
function SourcingResults({tab,onPreview}){
  const {t,i18n}=useTranslation();
  const [offset,setOffset]=useState(0);
  const requests=tab==='my-requests';
  const state=useFulfillmentList(requests?requestRead:supplierRead,offset);
  const onPage=next=>{setOffset(next);onPreview(null);};
  return <WorkspaceList state={state} limit={limit} paged offset={offset} onPage={onPage} emptyLabel={t(requests?'logistics.sourcing.noRequests':'logistics.sourcing.noSuppliers')}
    emptyAction={requests&&<Link className="lx-btn-primary lx-next-step-action" to="/logistics/requests/new">{t('logistics.sourcing.startFirst')}</Link>}>
    <div className="lx-fulfillment-grid">
      {state.records?.map(row=> requests ? <article key={row.id} className="lx-fulfillment-record">
        <header><span className="lx-fulfillment-icon"><PackageSearch aria-hidden="true" size={22}/></span><div className="lx-fulfillment-title"><p className="lx-code" dir="auto">{row.reference||'—'}</p><h2>{row.title||'—'}</h2></div><LogisticsStatusPill status={row.status}/></header>
        <dl className="lx-fulfillment-facts">
          <Fact label={t('logistics.sourcing.headers.category')}>{row.category||'—'}</Fact>
          <Fact label={t('logistics.sourcing.headers.lane')}>{row.origin_country&&row.destination_country?<bdi>{row.origin_country} → {row.destination_country}</bdi>:row.lane_name||'—'}</Fact>
          <Fact label={t('logistics.sourcing.headers.qty')}>{numberOrNull(row.target_qty)===null?'—':<bdi>{localNumber(row.target_qty,i18n.language)} {row.target_unit||''}</bdi>}</Fact>
          <Fact label={t('logistics.sourcing.headers.quotes')}><bdi>{localNumber(row.quote_count,i18n.language)}</bdi></Fact></dl>
        <footer><Link to={`/logistics/requests/${encodeURIComponent(row.id)}`} className="lx-btn-secondary" aria-label={t('logistics.sourcing.openRequest',{ref:row.reference||row.id})}>{t('logistics.sourcing.viewRow')}</Link>
          <button type="button" className="lx-action-ghost" onClick={()=>onPreview(row.id)} data-track="ui.7e3ec538d9.1">{t('logistics.tables.preview')}</button></footer>
      </article> : <article key={row.id} className="lx-fulfillment-record">
        <header><span className="lx-fulfillment-icon"><Building2 aria-hidden="true" size={22}/></span><div className="lx-fulfillment-title"><p className="logistics-muted">{[row.city,row.country].filter(Boolean).join(', ')||'—'}</p><h2>{row.company_name||'—'}</h2></div></header>
        <dl className="lx-fulfillment-facts"><Fact label={t('logistics.fulfillment.quality')}>{numberOrNull(row.quality_score)!=null&&numberOrNull(row.quality_score)>=0&&numberOrNull(row.quality_score)<=5?<bdi>{localNumber(row.quality_score,i18n.language)} / 5</bdi>:'—'}</Fact>
          <Fact label={t('logistics.fulfillment.products')}><bdi>{localNumber(row.product_count,i18n.language)}</bdi></Fact></dl>
        {!!row.approved_categories?.length&&<div className="lx-fulfillment-tags">{row.approved_categories.map((c,i)=><span key={c+i} className="lx-tag">{c}</span>)}</div>}
      </article>)}
    </div>
  </WorkspaceList>;
}
