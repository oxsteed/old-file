import { useTranslation } from 'react-i18next';
import { ClipboardList,ShieldAlert,ScanLine,Route,ShieldCheck } from 'lucide-react';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import { useAuth } from '../../context/AuthContext';
import { listLanes,listTradeRules,adminListRestrictions,getDashboardCounts } from '../../api/logistics';
import { canAccessComplianceWorkspace } from '../../utils/logisticsWorkspaces';
import { useMarketplaceReads,confirmedRows,confirmedSection,readRows,readCounts,exactCount } from './marketplaceWorkspaceReads';
import { MarketplaceMetrics, MarketplaceReadState } from './MarketplaceDashboardPanels';
import { OperatorShortcuts,OperatorReadPanel,RuleRow } from './OperatorOverviewPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/MarketplaceDashboard.css';
import '../../styles/logistics/OperatorOverview.css';

const publicReaders={
 lanes:async()=>readRows(await listLanes()),
 rules:async()=>readRows(await listTradeRules()).filter(rule=>rule.is_active===true),
};
const operatorReaders={lanes:publicReaders.lanes,restrictions:async()=>readRows(await adminListRestrictions()),queue:async()=>readCounts(await getDashboardCounts('compliance'))};
export default function ComplianceWorkspacePage(){
 const {user}=useAuth();
 return <ComplianceWorkspace key={JSON.stringify([user?.id,user?.role,user?.internal_access_route,user?.logistics_role])} user={user}/>;
}
function ComplianceWorkspace({user}){
 const {t,i18n}=useTranslation(),tr=(key,o)=>t('logistics.complianceWorkspace.'+key,o);
 const isOperator=canAccessComplianceWorkspace(user);
 const {sections,reloadSection}=useMarketplaceReads(isOperator?operatorReaders:publicReaders);
 const number=n=>n==null?null:new Intl.NumberFormat(i18n.language).format(n);
 const lanes=confirmedRows(sections.lanes),known=new Set(['low','managed','restricted','prohibited']);
 const links=[{to:'/logistics/compliance',label:tr('nav.tradeRules'),icon:ClipboardList},...(isOperator?[{to:'/logistics/compliance-workspace/review',label:tr('nav.reviewQueue'),icon:ShieldCheck},{to:'/logistics/compliance-workspace/customs',label:tr('nav.customsOps'),icon:ScanLine},{to:'/logistics/compliance-workspace/restrictions',label:tr('nav.restrictions'),icon:ShieldAlert}]:[])];
 const count=confirmedSection(sections.queue)?exactCount(sections.queue.value,'reviewQueue'):null;
 const metrics=[...['low','managed','restricted','prohibited'].map(tier=>({label:tr('kpis.'+(tier==='low'?'lowRisk':tier)),value:number(confirmedSection(sections.lanes)?lanes.filter(l=>l.risk_tier===tier).length:null),icon:Route,tone:tier==='low'?'success':tier==='prohibited'?'danger':'info'})),{label:t('logistics.operatorOverview.unknownRisk'),value:number(confirmedSection(sections.lanes)?lanes.filter(l=>!known.has(l.risk_tier)).length:null),icon:ShieldAlert}];
 if(isOperator)metrics.push({label:t('logistics.operatorOverview.visibleQueue'),value:number(count),icon:ScanLine});
 return <PageShell><LogisticsLayout className="logistics-experience logistics-operator lxo-overview" title={tr('title')} subtitle={tr('subtitle')}>
 <OperatorShortcuts label={tr('navLabel')} links={links}/>
 <MarketplaceMetrics metrics={metrics} scopeLabel={t('logistics.operatorOverview.reviewScope')}/>
 {isOperator&&<MarketplaceReadState section={sections.queue} onRetry={()=>reloadSection('queue')}/>}
 <div className="lxo-panels"><OperatorReadPanel title={tr('cardTitleLaneMarketRules')} section={sections.lanes} onRetry={()=>reloadSection('lanes')} empty={tr('empty.noLanes')} limit={12} link="/logistics/compliance">{lane=>{
  const flags=[lane.requires_business_verification===true?tr('flags.businessVerification'):null,lane.requires_manual_approval===true?tr('flags.manualApproval'):null,lane.requires_reseller_approval===true?t('logistics.operatorOverview.resellerApproval'):null].filter(Boolean);
  return <article key={lane.id} className="lxo-record"><div className="lxo-record-main"><strong>{lane.name||'—'}</strong><small><bdi>{lane.origin_country||'—'} → {lane.destination_country||'—'}</bdi></small>{flags.length>0&&<small>{flags.join(' · ')}</small>}</div><LogisticsStatusPill status={known.has(lane.risk_tier)?lane.risk_tier:null}/></article>}}</OperatorReadPanel>
 {isOperator?<OperatorReadPanel title={tr('cardTitleOperator')} section={sections.restrictions} onRetry={()=>reloadSection('restrictions')} empty={tr('empty.noRestrictions')} limit={12} link="/logistics/compliance-workspace/restrictions">{rule=><RuleRow key={rule.id} rule={rule}/>}</OperatorReadPanel>:<OperatorReadPanel title={t('logistics.compliance.tradeRules')} section={sections.rules} onRetry={()=>reloadSection('rules')} empty={t('logistics.compliance.noRules')} limit={12} link="/logistics/compliance">{rule=><RuleRow key={rule.id} rule={rule}/>}</OperatorReadPanel>}
 </div></LogisticsLayout></PageShell>;
}
