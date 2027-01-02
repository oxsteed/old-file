import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, Boxes, PackageCheck, Truck } from 'lucide-react';
import { canAccessOperationsWorkspace } from '../../utils/logisticsWorkspaces';
import { useAuth } from '../../context/AuthContext';
import { listWarehouses, listInventoryReceipts, listAllocations, listDeliveries } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import WarehouseClient from './WarehouseClient';
import { WorkspaceTabs, WorkspaceList, Fact } from './FulfillmentWorkspacePanels';
import { useFulfillmentList,listPayload,numberOrNull,localNumber,localDate } from './fulfillmentWorkspaceReads';
const ProcurementCourierReconciliation=import.meta.env.VITE_DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED==='true'?lazy(()=>import('./ProcurementCourierReconciliation')):null;
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/FulfillmentWorkspace.css';

const HubTrial=import.meta.env.VITE_HUB_TRIAL==='true'&&import.meta.env.VITE_HUB_OPERATIONS!=='true'&&import.meta.env.VITE_HUB_COMMERCE!=='true'?lazy(()=>import('./hub/HubTrial')):null;
const HubOperations=import.meta.env.VITE_HUB_OPERATIONS==='true'&&import.meta.env.VITE_HUB_TRIAL!=='true'?lazy(()=>import('./hub/HubOperations')):null;
const HubExistingObligations=import.meta.env.VITE_HUB_TRIAL!=='true'?lazy(()=>import('./hub/HubExistingObligations')):null;
const receiptLimit=30;
const readers={
  receipts:async offset=>listPayload(await listInventoryReceipts({limit:receiptLimit,offset})),
  allocations:async()=>listPayload(await listAllocations()),
  deliveries:async()=>listPayload(await listDeliveries()),
  warehouses:async()=>{const response=await listWarehouses();return {records:response?.data,total:Array.isArray(response?.data)?response.data.length:null};},
};
const iconMap={receipts:PackageCheck,allocations:Boxes,deliveries:Truck,warehouses:Building2};
const names={receipts:'noReceipts',allocations:'noAllocations',deliveries:'noDeliveries',warehouses:'noWarehouses'};
export default function WarehousingPage(){
  const {user}=useAuth();
  return <WarehouseWorkspace key={JSON.stringify([user?.id,user?.role,user?.logistics_role])}/>;
}
function WarehouseWorkspace(){
  const {user}=useAuth();
  const {t,i18n}=useTranslation();
  // Inventory receipts are operations-only. Start with the customer allocation
  // view and read each selected section independently. A denied receipts call
  // cannot prevent the user from opening other authorized views.
  const {search}=useLocation();
  const openObligations=!!(user?.id&&HubExistingObligations&&new URLSearchParams(search).get('hubObligations')==='1');
  const [tab,setTab]=useState(()=>openObligations?'hubObligations':'allocations');
  useEffect(()=>{if(openObligations)setTab('hubObligations');},[search,openObligations]);
  const tabs=['allocations','deliveries','warehouses','receipts'].map(key=>({key,label:t('logistics.warehousing.'+key)}));
  if(user?.id)tabs.push({key:'client',label:t('logistics.wmsClient.title')});
  if(user?.id&&HubOperations)tabs.push({key:'hubOperations',label:({fr:'Opérations OxSteed Hub',ht:'Operasyon OxSteed Hub',es:'Operaciones OxSteed Hub',ar:'عمليات OxSteed Hub'}[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||'OxSteed Hub operations')});
  if(user?.id&&HubTrial)tabs.push({key:'hub',label:'OxSteed Hub'});
  if(user?.id&&HubExistingObligations)tabs.push({key:'hubObligations',label:({fr:'Obligations Hub existantes',ht:'Dèt Hub ki egziste',es:'Obligaciones Hub existentes',ar:'التزامات Hub القائمة'}[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||'Existing Hub obligations')});
  return <PageShell><LogisticsLayout className="logistics-experience logistics-fulfillment" title={t('logistics.warehousing.title')} subtitle={t('logistics.warehousing.subtitle')}>
    {canAccessOperationsWorkspace(user)&&user?.logistics_role!=='sourcing_operator'&&
      <Link className="lx-btn-secondary" to="/logistics/operations/warehouse-ops">{t('logistics.custody.title')}</Link>}
    <WorkspaceTabs tabs={tabs} selected={tab} onSelect={setTab} id="warehouse-views" label={t('logistics.warehousing.tabsLabel')}/>
    <div role="tabpanel" id="warehouse-views-panel" aria-labelledby={'warehouse-views-'+tab}>
      {tab==='hubOperations'&&HubOperations?<Suspense fallback={<p role="status">…</p>}><HubOperations operatorTools={canAccessOperationsWorkspace(user)&&user?.logistics_role!=='sourcing_operator'} adminTools={['admin','super_admin'].includes(user?.role)} commerceAdminTools={user?.role==='super_admin'}/></Suspense>:tab==='hub'&&HubTrial?<Suspense fallback={<p role="status">…</p>}><HubTrial/></Suspense>:tab==='hubObligations'&&HubExistingObligations?<Suspense fallback={<p role="status">…</p>}><HubExistingObligations/></Suspense>:tab==='client'?<WarehouseClient/>:<WarehouseResults key={tab} tab={tab}/>}
    </div>
  </LogisticsLayout></PageShell>;
}
function WarehouseResults({tab}){
  const {user}=useAuth();
  const {t,i18n}=useTranslation();const [offset,setOffset]=useState(0);
  const state=useFulfillmentList(readers[tab],offset), Icon=iconMap[tab];
  const n=value=> <bdi>{localNumber(value,i18n.language)}</bdi>;
  const h=field=>t('logistics.warehousing.headers.'+field);
  return <WorkspaceList state={state} offset={offset} limit={tab==='receipts'?receiptLimit:undefined} paged={tab==='receipts'} onPage={setOffset}
    emptyLabel={t('logistics.warehousing.'+names[tab])} accessLabel={tab==='receipts'?t('logistics.fulfillment.receiptAccess'):undefined}>
    <div className="lx-fulfillment-grid">
    {state.records?.map(row=>{
      const receipt=tab==='receipts',allocation=tab==='allocations',delivery=tab==='deliveries',warehouse=tab==='warehouses';
      const title=warehouse?row.name:receipt?row.warehouse_name:allocation?row.warehouse_name:row.recipient_name_full||row.recipient_name;
      const reference=row.reference||row.code||(allocation&&row.id!=null?'#'+row.id:null);
      const expected=numberOrNull(row.expected_qty),received=numberOrNull(row.received_qty),shortage=numberOrNull(row.shortage_qty);
      return <article key={row.id} className="lx-fulfillment-record">
        <header><span className="lx-fulfillment-icon"><Icon size={22} aria-hidden="true"/></span><div className="lx-fulfillment-title"><p className="lx-code" dir="auto">{reference||'—'}</p><h2>{title||'—'}</h2></div>
          {warehouse?(row.is_bonded===true&&<span className="lx-tag lx-tag--warning">{t('logistics.warehousing.bonded')}</span>):<LogisticsStatusPill status={row.status}/>}
        </header>
        <dl className="lx-fulfillment-facts">
        {receipt&&<><Fact label={h('expected')}>{n(row.expected_qty)}</Fact><Fact label={h('received')} tone={expected!=null&&received!=null&&received>=expected?'positive':undefined}>{n(row.received_qty)}</Fact><Fact label={h('shortage')} tone={shortage!=null&&shortage>0?'negative':undefined}>{n(row.shortage_qty)}</Fact></>}
        {allocation&&<><Fact label={h('buyer')}>{row.buyer_name||'—'}</Fact><Fact label={h('qty')}>{n(row.allocated_qty)}</Fact><Fact label={h('releaseMethod')}>{row.release_method?.replace(/_/g,' ')||'—'}</Fact><Fact label={h('released')}>{localDate(row.released_at,i18n.language)}</Fact></>}
        {delivery&&<><Fact label={t('logistics.fulfillment.destination')}>{[row.delivery_city,row.delivery_country].filter(Boolean).join(', ')||'—'}</Fact><Fact label={t('logistics.fulfillment.deliveryMethod')}>{row.method?.replace(/_/g,' ')||'—'}</Fact>{(row.carrier||row.tracking_number)&&<><Fact label={t('logistics.fulfillment.carrier')}>{row.carrier||'—'}</Fact><Fact label={t('logistics.fulfillment.tracking')}><bdi>{row.tracking_number||'—'}</bdi></Fact></>}</>}
        {warehouse&&<><Fact label={t('logistics.fulfillment.location')}>{[row.city,row.country].filter(Boolean).join(', ')||'—'}</Fact><Fact label={t('logistics.fulfillment.activeReceipts')}>{n(row.active_receipts)}</Fact>{row.total_sqft!=null&&<Fact label={t('logistics.warehousing.sqft')}>{n(row.total_sqft)}</Fact>}</>}
        </dl>
        {delivery&&import.meta.env.VITE_DELIVERY_PROCUREMENT_SOURCE_ENABLED==='true'&&String(row.recipient_user_id)===String(user?.id)&&user?.id&&row.method==='ship_to_buyer'&&row.allocation_id!=null&&row.id!=null&&<footer><Link className="lx-btn-secondary" to={'/delivery?sourceType=procurement_delivery_order&sourceId='+encodeURIComponent(String(row.id))+'&leg=dispatch'}>{t('delivery.source.linkedSource')}</Link></footer>}
        {delivery&&ProcurementCourierReconciliation&&canAccessOperationsWorkspace(user)&&user?.logistics_role!=='sourcing_operator'&&row.method==='ship_to_buyer'&&row.allocation_id!=null&&<Suspense fallback={<p role="status">…</p>}><ProcurementCourierReconciliation key={row.id} deliveryId={row.id} deliveryState={row.status} onReconciled={state.retry}/></Suspense>}
        {allocation&&row.id!=null&&<footer><Link to={`/logistics/allocations/${encodeURIComponent(row.id)}`} className="lx-btn-secondary">{t('logistics.fulfillment.viewAllocation')}</Link></footer>}
      </article>;
    })}
    </div>
  </WorkspaceList>;
}
