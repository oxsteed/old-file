import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Inbox } from 'lucide-react';
import { confirmedSection,confirmedRows } from './marketplaceWorkspaceReads';
import { MarketplaceReadState } from './MarketplaceDashboardPanels';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';

export function OperatorShortcuts({label,links}){
 return <nav className="lxo-shortcuts" aria-label={label}>{links.map(({to,label,icon:Icon})=><Link className="lxo-shortcut" key={to} to={to}><span className="lxo-shortcut-icon"><Icon size={21} aria-hidden="true"/></span><strong>{label}</strong><ArrowUpRight className="lxo-arrow" size={16} aria-hidden="true"/></Link>)}</nav>;
}
export function OperatorReadPanel({title,section,onRetry,empty,limit=10,link,children}){
 const {t,i18n}=useTranslation();const rows=confirmedRows(section);
 const number=n=>new Intl.NumberFormat(i18n.language).format(n);
 return <section className="lxo-panel"><header><h2>{title}</h2>{link&&<Link className="lx-btn-secondary" to={link}>{t('logistics.operatorOverview.viewAll')}</Link>}</header><MarketplaceReadState section={section} onRetry={onRetry}/>
  {confirmedSection(section)&&(rows.length?<><p className="logistics-muted lxo-count">{t('logistics.operatorOverview.previewCount',{shown:number(Math.min(rows.length,limit)),total:number(rows.length)})}</p><div className="lxo-records">{rows.slice(0,limit).map(children)}</div></>:<div className="lxo-empty"><Inbox size={27} aria-hidden="true"/><p>{empty}</p></div>)}
 </section>;
}
export function RuleRow({rule,kind}){
 const {t}=useTranslation();
 const country=rule.country_code||[rule.origin_country,rule.destination_country].filter(Boolean).join(' → ')||t('logistics.compliance.global');
 const isPurchasable=rule.is_purchasable;
 const flags=[isPurchasable===false?t('logistics.operatorOverview.notPurchasable'):isPurchasable===true?t('logistics.operatorOverview.purchasable'):null,rule.requires_approval===true?t('logistics.complianceWorkspace.status.approvalRequired'):null,rule.is_visible===false?t('logistics.operatorOverview.hidden'):null].filter(Boolean);
 const badge=kind==='pricing'?(rule.is_active===true?'active':rule.is_active===false?'paused':null):rule.risk_tier||rule.severity;
 return <article className="lxo-record"><div className="lxo-record-main"><strong>{kind==='pricing'?rule.name||rule.scope||t('logistics.adminControl.pricing.ruleFallback',{id:rule.id}):rule.category||rule.rule_type?.replace(/_/g,' ')||'—'}</strong><small>{kind==='pricing'?rule.kind:country}</small>{flags.length>0&&<small>{flags.join(' · ')}</small>}</div><LogisticsStatusPill status={badge} label={kind==='pricing'&&rule.is_active===false?t('logistics.adminControl.pricing.inactive'):kind==='pricing'&&rule.is_active===true?t('logistics.adminControl.pricing.active'):undefined}/></article>;
}
export function safeCountSum(rows){
 if(!Array.isArray(rows))return null;
 let total=0;for(const r of rows){if(r.count==null||String(r.count).trim()===''||!Number.isSafeInteger(Number(r.count))||Number(r.count)<0)return null;total+=Number(r.count);if(!Number.isSafeInteger(total))return null;}return total;
}
