// Groups 5-6 business owner console (items 201-300 owner side). Each section is its own
// server-authorized panel; a section the caller cannot use renders its error.
// Groups 7-8 (items 301-350) property console lives alongside it.
import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import { G56Workspace, G56PanelBoundary } from './G56Workspace';
import BusinessLaunchConsole from './BusinessLaunchConsole';
import OwnerOversight from './OwnerOversight';
import OwnerPolicies from './OwnerPolicies';
import OwnerFinance from './OwnerFinance';
import OwnerExpansion from './OwnerExpansion';
import OwnerContinuity from './OwnerContinuity';
import OwnerReports from './OwnerReports';
import OwnerTeamWork from './OwnerTeamWork';
import PropertyConsolePanel from './PropertyConsolePanel';

export default function BusinessOwnerConsole({ businessId, role, template, permissions=[] }) {
  const {t}=useTranslation();
  const [section,setSection]=useState('operations');
  const has=code=>role==='owner'||permissions.includes(code);
  const sections=[
    {id:'operations',label:'bizG56.oversight.title',visible:true},
    {id:'approvals',label:'bizG56.policies.title',visible:has('business.view')},
    {id:'finance',label:'bizG56.finance.title',visible:['invoices.view','payments.view','payouts.view'].some(has)},
    {id:'reports',label:'bizG56.reports.title',visible:['analytics.view_ops','analytics.view_financial'].some(has)},
    {id:'launch',label:'bizG56.launch.title',visible:has('business.view')},
    {id:'expansion',label:'bizG56.expansion.title',visible:has('business.view')},
    {id:'properties',label:'bizG56.properties.title',visible:template==='property_manager'},
    {id:'continuity',label:'bizG56.continuity.title',visible:['settings.view','team.view','jobs.assign'].some(has)}
  ].filter(s=>s.visible);
  const active=sections.some(s=>s.id===section)?section:sections[0]?.id;
  return <G56Workspace businessId={businessId} role={role} kind="ownerConsole">
    <nav className="g56-row" aria-label={t('bizG56.tabs.ownerConsole')}>{sections.map(s=><button key={s.id} type="button" aria-pressed={active===s.id} disabled={active===s.id} onClick={()=>setSection(s.id)} data-track-private>{t(s.label)}</button>)}</nav>
    {active==='operations'&&<><G56PanelBoundary labelKey="bizG56.oversight.title"><OwnerOversight businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.team.dispatch"><OwnerTeamWork businessId={businessId} role={role} /></G56PanelBoundary></>}
    {active==='approvals'&&<G56PanelBoundary labelKey="bizG56.policies.title"><OwnerPolicies businessId={businessId} role={role}/></G56PanelBoundary>}
    {active==='finance'&&<G56PanelBoundary labelKey="bizG56.finance.title"><OwnerFinance businessId={businessId} role={role} permissions={permissions}/></G56PanelBoundary>}
    {active==='reports'&&<G56PanelBoundary labelKey="bizG56.reports.title"><OwnerReports businessId={businessId} /></G56PanelBoundary>}
    {active==='launch'&&<G56PanelBoundary labelKey="bizG56.launch.title"><BusinessLaunchConsole businessId={businessId} /></G56PanelBoundary>}
    {active==='expansion'&&<G56PanelBoundary labelKey="bizG56.expansion.title"><OwnerExpansion businessId={businessId} role={role} permissions={permissions}/></G56PanelBoundary>}
    {active==='properties'&&<G56PanelBoundary labelKey="bizG56.properties.title"><PropertyConsolePanel businessId={businessId} /></G56PanelBoundary>}
    {active==='continuity'&&<G56PanelBoundary labelKey="bizG56.continuity.title"><OwnerContinuity businessId={businessId} role={role}/></G56PanelBoundary>}
  </G56Workspace>;
}
