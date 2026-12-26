import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings, SlidersHorizontal, ShieldAlert, Building2, Crown, Package, Ship, Scale } from 'lucide-react';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import { useAuth } from '../../context/AuthContext';
import { adminGetStats, adminListMarkupRules, adminListFeeRules, adminListRestrictions } from '../../api/logistics';
import { useMarketplaceReads,confirmedRows,confirmedSection,readRows } from './marketplaceWorkspaceReads';
import { MarketplaceMetrics, MarketplaceReadState } from './MarketplaceDashboardPanels';
import { OperatorShortcuts,OperatorReadPanel,RuleRow,safeCountSum } from './OperatorOverviewPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/MarketplaceDashboard.css';
import '../../styles/logistics/OperatorOverview.css';

const readers={
 stats:async()=>{const r=await adminGetStats();if(!r?.data||typeof r.data!=='object')throw Error('Unavailable stats');return r.data;},
 markups:async()=>readRows(await adminListMarkupRules()),
 fees:async()=>readRows(await adminListFeeRules()),
 restrictions:async()=>readRows(await adminListRestrictions()),
};
export default function AdminControlWorkspacePage(){
 const {user}=useAuth();
 return <AdminControlWorkspace key={JSON.stringify([user?.id,user?.role,user?.internal_access_route])} user={user}/>;
}
function AdminControlWorkspace({user}){
 const {t,i18n}=useTranslation(), tr=(key,o)=>t('logistics.adminControl.'+key,o);
 const isOperator=['admin','super_admin'].includes(user?.role),isSuperAdmin=user?.role==='super_admin';
 const {sections,reloadSection}=useMarketplaceReads(readers,isOperator);
 const number=n=>n==null?null:new Intl.NumberFormat(i18n.language).format(n);
 const links=[{to:'/admin/logistics',label:tr('routes.adminDashboard'),icon:Settings},{to:'/admin/logistics/pricing',label:tr('routes.pricingRules'),icon:SlidersHorizontal},{to:'/admin/logistics/restrictions',label:tr('routes.restrictions'),icon:ShieldAlert},{to:'/admin/logistics/suppliers',label:tr('routes.supplierApprovals'),icon:Building2},...(isSuperAdmin?[{to:'/admin/logistics/control',label:tr('routes.superControl'),icon:Crown}]:[])];
 const stats=confirmedSection(sections.stats)?sections.stats.value:null;
 const metric=(key,source,icon)=>({label:tr('kpis.'+key),value:number(confirmedSection(source)?confirmedRows(source).length:null),icon});
 const metrics=[metric('markupRules',sections.markups,SlidersHorizontal),metric('feeRules',sections.fees,Scale),metric('restrictions',sections.restrictions,ShieldAlert),{label:tr('kpis.trackedPOs'),value:number(safeCountSum(stats?.purchaseOrders)),icon:Package},{label:tr('kpis.trackedShipments'),value:number(safeCountSum(stats?.shipments)),icon:Ship},{label:tr('kpis.claimsPosture'),value:number(safeCountSum(stats?.claims)),icon:Scale}];
 return <PageShell><LogisticsLayout className="logistics-experience logistics-operator lxo-overview" title={tr('title')} subtitle={tr('subtitle')}>
 {!isOperator?<section className="lxo-panel"><h2>{tr('restricted.title')}</h2><p>{tr('restricted.body')}</p><Link to="/logistics" className="lx-btn-primary">{tr('restricted.returnToHub')}</Link></section>:<>
 <OperatorShortcuts label={tr('routesLabel')} links={links}/>
 <MarketplaceMetrics metrics={metrics} scopeLabel={t('logistics.operatorOverview.adminScope')}/>
 <MarketplaceReadState section={sections.stats} onRetry={()=>reloadSection('stats')}/>
 <div className="lxo-panels"><OperatorReadPanel title={tr('kpis.markupRules')} section={sections.markups} onRetry={()=>reloadSection('markups')} empty={tr('pricing.empty')} limit={6} link="/admin/logistics/pricing">{rule=><RuleRow key={rule.id} rule={{...rule,kind:tr('pricing.markup')}} kind="pricing"/>}</OperatorReadPanel>
 <OperatorReadPanel title={tr('kpis.feeRules')} section={sections.fees} onRetry={()=>reloadSection('fees')} empty={tr('pricing.empty')} limit={6} link="/admin/logistics/pricing">{rule=><RuleRow key={rule.id} rule={{...rule,kind:tr('pricing.fee')}} kind="pricing"/>}</OperatorReadPanel>
 <OperatorReadPanel title={tr('restrictions.title')} section={sections.restrictions} onRetry={()=>reloadSection('restrictions')} empty={tr('restrictions.empty')} limit={10} link="/admin/logistics/restrictions">{rule=><RuleRow key={rule.id} rule={rule}/>}</OperatorReadPanel></div>
 </>}
 </LogisticsLayout></PageShell>;
}
