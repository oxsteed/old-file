import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, CalendarClock, Package, Repeat } from 'lucide-react';
import toast from 'react-hot-toast';
import { listSourcingRequests, listRecurringPrograms, createRecurringProgram, updateRecurringProgramStatus, listLanes, getBusinessProcurementAccess } from '../../api/logistics';
import { formatMoney } from '../../lib/format';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import UnsavedChangesGuard from '../../components/logistics/UnsavedChangesGuard';
import WorkspaceOverviewStrip from '../../components/logistics/LogisticsWorkspacePanels';
import { useAuth } from '../../context/AuthContext';
import { canAccessBusinessProcurementWorkspace, isBusinessProcurementEligibleMembership } from '../../utils/logisticsWorkspaces';
import { useMarketplaceReads, readRows, confirmedSection, confirmedRows } from './marketplaceWorkspaceReads';
import { MarketplaceReadState, MarketplaceMetrics, MarketplacePanel } from './MarketplaceDashboardPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/MarketplaceDashboard.css';

const CADENCE_OPTIONS = ['weekly', 'biweekly', 'monthly', 'quarterly', 'custom'];
const ACCESS_READERS = { access: () => getBusinessProcurementAccess().then(response => {
  const businesses = readRows(response, 'businesses');
  return { businesses, eligibleBusinesses: businesses.filter(isBusinessProcurementEligibleMembership) };
}) };
const PROGRAM_READERS = {
  requests: () => listSourcingRequests({ limit: 50 }).then(response => readRows(response, 'requests')),
  programs: () => listRecurringPrograms().then(readRows),
  lanes: () => listLanes().then(readRows),
};
const emptyForm = (businessId = '') => ({ business_id: businessId, title:'',category:'',cadence:'monthly',lane_id:'',target_qty:'',target_unit:'unit',destination_country:'',destination_city:'',budget_max_usd:'',next_run_date:'',notes:'',sourcing_request_id:'' });

export default function BusinessProcurementPage() {
  const { user } = useAuth();
  return <ProcurementWorkspace user={user} key={`${user?.id || 'guest'}:${user?.role || ''}`}/>;
}
function ProcurementWorkspace({ user }) {
  const { t, i18n } = useTranslation();
  const { sections:accessSections,reload:reloadAccess } = useMarketplaceReads(ACCESS_READERS);
  const accessSection = accessSections.access;
  const accessKnown = confirmedSection(accessSection);
  const businessAccess = accessKnown ? accessSection.value : null;
  const eligibleBusinesses = businessAccess?.eligibleBusinesses || [];
  const eligibleIds = new Set(eligibleBusinesses.map(entry=>String(entry.business_id)));
  const hasAccess = accessKnown && canAccessBusinessProcurementWorkspace(user,businessAccess);
  const admin = ['admin','super_admin'].includes(user?.role);
  const { sections,reload,reloadSection } = useMarketplaceReads(PROGRAM_READERS,hasAccess);
  const programs = hasAccess ? confirmedRows(sections.programs) : [];
  const lanes = hasAccess ? confirmedRows(sections.lanes) : [];
  const requests = hasAccess ? confirmedRows(sections.requests).filter(row => row.business_id != null && eligibleIds.has(String(row.business_id))) : [];
  const [showForm,setShowForm] = useState(false);
  const [form,setForm] = useState(()=>emptyForm());
  const [dirty,setDirty] = useState(false);
  const [saving,setSaving] = useState(false);
  const [toggling,setToggling] = useState(null);
  const writeBusy = useRef(false);
  const mounted = useRef(false);
  const plannerRef = useRef(null);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const canPlan = hasAccess && eligibleBusinesses.length > 0;
  useEffect(()=>{if(showForm&&canPlan&&plannerRef.current){const node=plannerRef.current;node.scrollIntoView({block:'start',behavior:'auto'});node.querySelector('h2')?.focus({preventScroll:true});}},[showForm,canPlan]);
  useEffect(()=>{
    if (!accessKnown) return;
    setForm(previous=>{
      if (previous.business_id && eligibleIds.has(String(previous.business_id))) return previous;
      if (previous.business_id || previous.sourcing_request_id) return {...previous,business_id:'',sourcing_request_id:''};
      return dirty || eligibleBusinesses.length !== 1 ? previous : {...previous,business_id:String(eligibleBusinesses[0].business_id)};
    });
  },[accessKnown,businessAccess]); // keep user-entered draft, only invalidate lost authority.
  const linkedRequests = requests.filter(row=>String(row.business_id) === String(form.business_id));
  const currentBusiness = eligibleBusinesses.find(row=>String(row.business_id) === String(form.business_id));
  const activePrograms = confirmedSection(sections.programs) ? programs.filter(row=>row.status==='active').length : null;
  const upcomingRuns = confirmedSection(sections.programs) ? programs.filter(row=>{
    if (!row.next_run_date || row.status!=='active') return false;
    const now=new Date(), horizon=new Date(now);
    // Date-only program schedule dates are compared as calendar days.
    now.setHours(0,0,0,0); horizon.setDate(now.getDate()+21); horizon.setHours(23,59,59,999);
    const value=String(row.next_run_date).slice(0,10);
    const localDate = new Date(`${value}T00:00:00`);
    return localDate>=now && localDate<=horizon;
  }).length : null;
  const metrics = [
    {label:t('logistics.procurement.metrics.programs.label'),value:confirmedSection(sections.programs)?programs.length:null,icon:Package,note:t('logistics.marketplace.loadedRecords')},
    {label:t('logistics.procurement.stats.activePrograms.label'),value:activePrograms,icon:Repeat,note:t('logistics.marketplace.loadedRecords')},
    {label:t('logistics.procurement.stats.eligibleBusinesses.label'),value:eligibleBusinesses.length,icon:Building2},
    {label:t('logistics.procurement.stats.upcomingRuns.label'),value:upcomingRuns,icon:CalendarClock,note:t('logistics.marketplace.loadedRecords')},
  ];
  const nextStep = activePrograms == null || upcomingRuns == null ? null : upcomingRuns>0
    ? {kind:'link',href:'#lx-procurement-programs',label:t('logistics.workspace.business.nextStep.reviewRuns.label'),hint:t('logistics.workspace.business.nextStep.reviewRuns.hint',{count:upcomingRuns})}
    : programs.length===0 && canPlan
      ? {kind:'action',onClick:()=>setShowForm(true),label:t('logistics.workspace.business.nextStep.createProgram.label'),hint:t('logistics.workspace.business.nextStep.createProgram.hint')}
      : {kind:'link',href:'/logistics/requests/new',label:t('logistics.workspace.business.nextStep.newRequest.label'),hint:t('logistics.workspace.business.nextStep.newRequest.hint')};
  const recentActivity=[
    ...programs.map(row=>({key:`p-${row.id}`,label:row.title,href:'#lx-procurement-programs',date:row.updated_at||row.created_at})),
    ...requests.map(row=>({key:`r-${row.id}`,label:row.title,href:`/logistics/requests/${row.id}`,date:row.updated_at||row.created_at})),
  ].filter(row=>row.date&&!Number.isNaN(new Date(row.date).getTime())).sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,5);
  const update = key => event => { const value=event.target.value; setDirty(true); setForm(previous=>({...previous,[key]:value,...(key==='business_id'?{sourcing_request_id:''}:{})})); };
  const validLinked = !form.sourcing_request_id || (confirmedSection(sections.requests)&&linkedRequests.some(row=>String(row.id)===String(form.sourcing_request_id)));
  const validLane = !form.lane_id || (confirmedSection(sections.lanes)&&lanes.some(row=>String(row.id)===String(form.lane_id)));
  const saveAllowed = canPlan && !!currentBusiness && validLinked && validLane && !saving && toggling===null;
  const create = async (event) => {
    event.preventDefault();
    if (writeBusy.current || !saveAllowed) return;
    if (!form.title.trim()) { toast.error(t('logistics.procurement.form.businessRequired')); return; }
    writeBusy.current=true; setSaving(true);
    try {
      await createRecurringProgram({...form,business_id:Number(form.business_id),lane_id:form.lane_id||null,target_qty:form.target_qty||null,budget_max_usd:form.budget_max_usd||null,sourcing_request_id:form.sourcing_request_id||null,status:'active'});
      if (!mounted.current) return;
      toast.success(t('logistics.procurement.form.created')); setDirty(false); setShowForm(false); setForm(emptyForm(String(currentBusiness.business_id))); reload();
    } catch { if(mounted.current) toast.error(t('logistics.marketplace.error')); }
    finally {writeBusy.current=false;if(mounted.current)setSaving(false);}
  };
  const canToggle = program => hasAccess && confirmedSection(sections.programs) && (admin || eligibleIds.has(String(program.business_id)));
  const toggle = async program=>{
    if(writeBusy.current || !canToggle(program))return;
    writeBusy.current=true;setToggling(program.id);
    const nextStatus=program.status==='active'?'paused':'active';
    try { await updateRecurringProgramStatus(program.id,nextStatus);if(mounted.current){toast.success(t('logistics.procurement.program.statusChanged',{status:nextStatus}));reloadSection('programs');} }
    catch {if(mounted.current)toast.error(t('logistics.marketplace.error'));}
    finally{writeBusy.current=false;if(mounted.current)setToggling(null);}
  };
  const date = value=>value && !Number.isNaN(new Date(value).getTime())?new Date(String(value).slice(0,10)+'T00:00:00').toLocaleDateString(i18n.language):'—';
  const money=value=>formatMoney(value,{currency:'USD',locale:i18n.language,fallback:'—'});

  return <PageShell><LogisticsLayout className="logistics-experience lxm-dashboard lxm-procurement" title={t('logistics.procurement.title')} subtitle={t('logistics.procurement.subtitle')} businessAccess={businessAccess} actions={hasAccess&&<><button type="button" className="lx-btn-primary lx-next-step-action" onClick={()=>setShowForm(v=>!v)} disabled={!canPlan||saving} data-track="ui.dfab316fe8.1">{t(showForm?'logistics.procurement.actions.closePlanner':'logistics.procurement.actions.newProgram')}</button><Link to="/logistics/requests/new" className="lx-action-ghost">{t('logistics.procurement.actions.newRequest')}</Link><button type="button" className="lx-btn-secondary" onClick={()=>{reloadAccess();reload();}} disabled={saving||toggling!==null} data-track-private>{t('common.refresh')}</button></>}>
    <UnsavedChangesGuard when={dirty&&!saving}/>
    <div className="lx-workspaces lxm-content">
      <MarketplaceReadState section={accessSection} onRetry={reloadAccess}/>
      {accessKnown&&!hasAccess&&<div className="logistics-panel lxm-access-denied"><h2 className="logistics-section">{t('logistics.procurement.noAccess.title')}</h2><p>{t('logistics.procurement.noAccess.body')}</p><dl className="lxm-summary-grid"><div><dt>{t('logistics.procurement.noAccess.eligibleCount')}</dt><dd>{eligibleBusinesses.length}</dd></div><div><dt>{t('logistics.procurement.noAccess.howDetermined')}</dt><dd>{t('logistics.procurement.noAccess.howDeterminedHint')}</dd></div></dl><div className="logistics-toolbar"><Link to="/logistics" className="lx-btn-secondary">{t('logistics.procurement.noAccess.backToLogistics')}</Link><Link to="/business-hub" className="lx-btn-primary">{t('logistics.procurement.noAccess.openBusinessHub')}</Link></div></div>}
      {hasAccess&&<>
        <MarketplaceMetrics metrics={metrics}/>
        <WorkspaceOverviewStrip loading={sections.programs.loading||sections.requests.loading} loadError={sections.programs.error||sections.requests.error} nextStep={nextStep} recentActivity={recentActivity} emptyActivityText={t('logistics.workspace.business.recentActivity.empty')}/>
        <MarketplacePanel title={t('logistics.procurement.eligibleLanes.title')}>
          {eligibleBusinesses.length ? <div className="lxm-record-list">{eligibleBusinesses.map(row=><article key={row.business_id} className="lxm-record"><div><strong>{row.business_name}</strong><small>{row.is_owner?t('logistics.procurement.eligibleLanes.ownerAccess'):t('logistics.procurement.eligibleLanes.roleAccess',{role:row.role})}</small></div></article>)}</div>:<p className="lxm-empty">{t('logistics.procurement.eligibleLanes.empty')}</p>}
        </MarketplacePanel>
        {showForm&&canPlan&&<section ref={plannerRef} className="logistics-panel lxm-planner">
          <h2 tabIndex={-1} className="logistics-section">{t('logistics.procurement.form.title')}</h2>
          <form onSubmit={create}>
            <div className="lx-form-grid-2">
              <div className="lx-form-group lxm-full"><label className="lx-label" htmlFor="lx-program-business">{t('logistics.procurement.form.business')}</label><select id="lx-program-business" className="lx-select" value={form.business_id} onChange={update('business_id')} disabled={saving} required><option value="">{t('logistics.procurement.form.chooseBusiness')}</option>{eligibleBusinesses.map(row=><option value={row.business_id} key={row.business_id}>{row.business_name}</option>)}</select></div>
              {!currentBusiness&&<p className="lxm-full logistics-muted">{t('logistics.marketplace.businessSelectionRequired')}</p>}
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-title">{t('logistics.procurement.form.programTitle')}</label><input id="lx-program-title" className="lx-input" value={form.title} onChange={update('title')} maxLength={240} required disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-category">{t('logistics.procurement.form.category')}</label><input id="lx-program-category" className="lx-input" value={form.category} onChange={update('category')} maxLength={120} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-cadence">{t('logistics.procurement.form.cadence')}</label><select id="lx-program-cadence" className="lx-select" value={form.cadence} onChange={update('cadence')} disabled={saving}>{CADENCE_OPTIONS.map(option=><option key={option} value={option}>{t(`businessHub.procurement.cadences.${option}`,option)}</option>)}</select></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-lane">{t('logistics.procurement.form.lane')}</label><select id="lx-program-lane" className="lx-select" value={form.lane_id} onChange={update('lane_id')} disabled={saving||!confirmedSection(sections.lanes)}><option value="">{t('logistics.procurement.form.anyLane')}</option>{lanes.map(lane=><option value={lane.id} key={lane.id}>{lane.name} ({lane.origin_country} → {lane.destination_country})</option>)}</select><MarketplaceReadState section={sections.lanes} onRetry={()=>reloadSection('lanes')}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-qty">{t('logistics.procurement.form.targetQty')}</label><input id="lx-program-qty" className="lx-input" type="number" min="1" step="1" value={form.target_qty} onChange={update('target_qty')} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-unit">{t('logistics.procurement.form.unit')}</label><input id="lx-program-unit" className="lx-input" maxLength={40} value={form.target_unit} onChange={update('target_unit')} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-country">{t('logistics.procurement.form.destCountry')}</label><input id="lx-program-country" className="lx-input" maxLength={2} value={form.destination_country} onChange={event=>{setDirty(true);setForm(f=>({...f,destination_country:event.target.value.toUpperCase()}));}} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-city">{t('logistics.procurement.form.destCity')}</label><input id="lx-program-city" className="lx-input" maxLength={100} value={form.destination_city} onChange={update('destination_city')} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-budget">{t('logistics.procurement.form.budgetMax')}</label><input id="lx-program-budget" className="lx-input" type="number" min="0" step=".01" value={form.budget_max_usd} onChange={update('budget_max_usd')} disabled={saving}/></div>
              <div className="lx-form-group"><label className="lx-label" htmlFor="lx-program-nextrun">{t('logistics.procurement.form.nextRun')}</label><input id="lx-program-nextrun" className="lx-input" type="date" value={form.next_run_date} onChange={update('next_run_date')} disabled={saving}/></div>
              <div className="lx-form-group lxm-full"><label className="lx-label" htmlFor="lx-program-linked">{t('logistics.procurement.form.linkedRequest')}</label><select id="lx-program-linked" className="lx-select" value={form.sourcing_request_id} onChange={update('sourcing_request_id')} disabled={saving||!currentBusiness||!confirmedSection(sections.requests)}><option value="">{t('logistics.procurement.form.noLinkedRequest')}</option>{linkedRequests.map(row=><option value={row.id} key={row.id}>{row.reference} · {row.title}</option>)}</select><MarketplaceReadState section={sections.requests} onRetry={()=>reloadSection('requests')}/></div>
              <div className="lx-form-group lxm-full"><label className="lx-label" htmlFor="lx-program-notes">{t('logistics.procurement.form.notes')}</label><textarea id="lx-program-notes" className="lx-textarea" value={form.notes} onChange={update('notes')} disabled={saving}/></div>
            </div>
            <div className="logistics-toolbar lxm-form-actions"><button type="submit" className="lx-btn-primary" disabled={!saveAllowed} data-track="ui.dfab316fe8.2">{t(saving?'logistics.procurement.form.saving':'logistics.procurement.form.create')}</button><button type="button" className="lx-btn-secondary" onClick={()=>setShowForm(false)} disabled={saving} data-track="ui.dfab316fe8.3">{t('common.cancel')}</button></div>
          </form>
        </section>}
        <div id="lx-procurement-programs"><MarketplacePanel title={t('logistics.procurement.programs.title')} link="/logistics/sourcing" linkLabel={t('logistics.procurement.programs.openSourcing')} section={sections.programs} onRetry={()=>reloadSection('programs')} rows={programs} emptyLabel={t('logistics.procurement.programs.empty')}>
          <div className="lxm-record-list">{programs.map(row=><article key={row.id} className="lxm-record lxm-program-row"><div><strong>{row.title}</strong><small>{row.business_name || '—'}{row.category?` · ${row.category}`:''}</small><small>{t(`businessHub.procurement.cadences.${row.cadence}`,row.cadence)} · {date(row.next_run_date)}</small></div><div><small>{t('logistics.procurement.form.targetQty')}</small><b>{row.target_qty ?? '—'} {row.target_unit || ''}</b></div><div><small>{t('logistics.procurement.form.budgetMax')}</small><b className="logistics-amount">{money(row.budget_max_usd)} {row.budget_max_usd!=null && row.budget_max_usd!==''?'USD':''}</b></div><small>{row.sourcing_reference || '—'}</small><LogisticsStatusPill status={row.status} label={t(`businessHub.procurement.statuses.${row.status}`,row.status)}/>{canToggle(row)&&<button type="button" className="lx-action-secondary" disabled={toggling!==null||saving} onClick={()=>toggle(row)} data-track="ui.dfab316fe8.4">{t(row.status==='active'?'logistics.procurement.programs.pause':'logistics.procurement.programs.activate')}</button>}</article>)}</div>
        </MarketplacePanel></div>
        <MarketplacePanel title={t('logistics.procurement.linkedRequests.title')} link="/logistics/requests/new" linkLabel={t('logistics.procurement.linkedRequests.new')} section={sections.requests} onRetry={()=>reloadSection('requests')} rows={requests} emptyLabel={t('logistics.procurement.linkedRequests.empty')}>
          <p className="logistics-muted">{t('logistics.marketplace.loadedRecords')}: {requests.length}</p>
          <div className="lxm-record-list">{requests.map(row=><article className="lxm-record" key={row.id}><div><strong><Link to={`/logistics/requests/${row.id}`}>{row.reference || '—'}</Link></strong><small>{row.title}</small><small>{eligibleBusinesses.find(b=>String(b.business_id)===String(row.business_id))?.business_name || '—'}</small></div><LogisticsStatusPill status={row.status}/><span>{row.converted_to || '—'}</span></article>)}</div>
        </MarketplacePanel>
      </>}
    </div>
  </LogisticsLayout></PageShell>;
}
