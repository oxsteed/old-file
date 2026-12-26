import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, FileText, AlertTriangle, Building2, MapPin } from 'lucide-react';
import { listLanes, listTradeRules } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import PageMeta from '../../components/PageMeta';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import { useMarketplaceReads, readRows, confirmedRows, confirmedSection } from './marketplaceWorkspaceReads';
import { MarketplacePanel, MarketplaceReadState } from './MarketplaceDashboardPanels';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/MarketplaceDashboard.css';

const RISK_TIERS = ['low', 'managed', 'restricted', 'prohibited'];
const READERS = { lanes: () => listLanes().then(readRows), rules: () => listTradeRules().then(readRows) };
export default function CompliancePage() {
  const { t } = useTranslation();
  const [selectedLane,setSelectedLane] = useState('');
  const [country,setCountry] = useState('');
  const { sections,reload,reloadSection } = useMarketplaceReads(READERS);
  const lanes = confirmedRows(sections.lanes);
  const countryCode = country.trim().toUpperCase();
  // This lists published records; it is not the access decision. Global
  // lane/country-null rows remain visible under a specific filter because
  // the existing evaluateAccess policy includes them with lane-scoped rules.
  const matchingRules = confirmedRows(sections.rules).filter(row =>
    (!selectedLane || !row.lane_id || String(row.lane_id)===String(selectedLane)) &&
    (!countryCode || !row.country_code || String(row.country_code).trim().toUpperCase()===countryCode)
  );
  const activeRules = matchingRules.filter(row=>row.is_active===true);
  const inactiveRules = matchingRules.filter(row=>row.is_active!==true);
  const renderRule = row => <article key={row.id} className="lxm-rule-record">
    <div className="lxm-rule-head"><div><strong>{row.rule_type?.replace(/_/g,' ') || '—'}</strong><small><MapPin size={14} aria-hidden="true"/>{row.lane_name || (row.lane_id==null ? t('logistics.compliance.global') : `#${row.lane_id}`)} · {row.country_code || t('logistics.compliance.global')}</small></div><LogisticsStatusPill status={row.severity}/></div>
    <dl className="lxm-summary-grid"><div><dt>{t('logistics.compliance.headers.category')}</dt><dd>{row.category || '—'}</dd></div><div><dt>{t('logistics.compliance.headers.docRequired')}</dt><dd>{row.doc_required || '—'}</dd></div></dl>
    {row.notes&&<p className="logistics-muted">{row.notes}</p>}
  </article>;
  return <PageShell>
    <PageMeta title={t('logistics.compliance.title')} description={t('logistics.compliance.subtitle')} url="https://oxsteed.com/logistics/compliance" noIndex/>
    <LogisticsLayout className="logistics-experience lxm-dashboard lxm-compliance" title={t('logistics.compliance.title')} subtitle={t('logistics.compliance.subtitle')} actions={<button type="button" className="lx-btn-secondary" onClick={reload} data-track="ui.0262853349.1">{t('common.refresh')}</button>}>
      <div className="lx-workspaces lxm-content">
        <div className="logistics-panel lxm-guidance"><ShieldCheck size={24} aria-hidden="true"/><div><p>{t('logistics.compliance.explainer')}</p><p className="logistics-muted">{t('logistics.marketplace.publishedRulesHint')}</p></div></div>
        <MarketplacePanel title={t('logistics.compliance.lanesRisk')} section={sections.lanes} onRetry={()=>reloadSection('lanes')} rows={lanes} emptyLabel={t('logistics.compliance.noLanes')}>
          <div className="lxm-lane-grid">{lanes.map(lane=><article key={lane.id} className="lxm-lane-card" data-risk={RISK_TIERS.includes(lane.risk_tier)?lane.risk_tier:'unknown'}>
            <small>{lane.origin_country || '—'} → {lane.destination_country || '—'}</small><h3>{lane.name}</h3><div className="logistics-toolbar"><LogisticsStatusPill status={lane.risk_tier} label={RISK_TIERS.includes(lane.risk_tier)?t(`logistics.complianceWorkspace.risk.${lane.risk_tier}`):undefined}/><small>{t('logistics.compliance.customsComplexity')}: {lane.customs_complexity != null ? `${lane.customs_complexity}/5` : '—'}</small></div>
            {lane.requires_business_verification&&<p className="lxm-lane-warning"><Building2 size={16} aria-hidden="true"/>{t('logistics.compliance.businessVerificationRequired')}</p>}
            {lane.requires_manual_approval&&<p className="lxm-lane-warning"><AlertTriangle size={16} aria-hidden="true"/>{t('logistics.compliance.manualApprovalRequired')}</p>}
          </article>)}</div>
        </MarketplacePanel>
        <MarketplacePanel title={t('logistics.compliance.tradeRules')}>
          <div className="lx-filter-bar lxm-filter" role="search"><div className="lx-form-group"><label htmlFor="lx-compliance-lane" className="lx-label">{t('logistics.compliance.laneFilter')}</label><select id="lx-compliance-lane" className="lx-select" value={selectedLane} onChange={event=>setSelectedLane(event.target.value)} disabled={!confirmedSection(sections.lanes)}><option value="">{t('logistics.compliance.allLanes')}</option>{lanes.map(lane=><option key={lane.id} value={lane.id}>{lane.name}</option>)}</select></div>
            <div className="lx-form-group"><label htmlFor="lx-compliance-country" className="lx-label">{t('logistics.compliance.countryFilter')}</label><input id="lx-compliance-country" className="lx-input" placeholder={t('logistics.compliance.countryPlaceholder')} value={country} onChange={event=>setCountry(event.target.value)} maxLength={2}/></div></div>
          <MarketplaceReadState section={sections.rules} onRetry={()=>reloadSection('rules')}/>
          {confirmedSection(sections.rules)&&(
            <>{activeRules.length ? <div className="lxm-rule-grid">{activeRules.map(renderRule)}</div>:<p className="lxm-empty">{t('logistics.compliance.noRules')}</p>}
              {inactiveRules.length>0&&<details className="lxm-inactive-rules"><summary>{t('logistics.marketplace.inactiveRules')} ({inactiveRules.length})</summary><div className="lxm-rule-grid">{inactiveRules.map(renderRule)}</div></details>}
            </>
          )}
        </MarketplacePanel>
        <div className="lxm-two-col">
          <MarketplacePanel title={t('logistics.compliance.docRequirements.title')}><div className="lxm-guidance"><FileText size={22} aria-hidden="true"/><p>{t('logistics.compliance.docRequirements.body')}</p></div></MarketplacePanel>
          <MarketplacePanel title={t('logistics.compliance.riskTiers.title')}><div className="lxm-detail-list">{RISK_TIERS.map(tier=><div key={tier} className="logistics-toolbar"><LogisticsStatusPill status={tier} label={t(`logistics.complianceWorkspace.risk.${tier}`)}/><span>{t(`logistics.compliance.riskTiers.${tier}`)}</span></div>)}</div></MarketplacePanel>
        </div>
      </div>
    </LogisticsLayout>
  </PageShell>;
}
