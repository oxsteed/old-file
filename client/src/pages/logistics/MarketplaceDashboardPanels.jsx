import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Inbox } from 'lucide-react';
import { confirmedSection } from './marketplaceWorkspaceReads';

export function MarketplaceReadState({ section, onRetry }) {
  const { t } = useTranslation();
  if (!section || section.loading) return <p className="lxm-read-state" role="status"><span className="lx-spinner" aria-hidden="true" /> {t('logistics.modal.loading')}</p>;
  if (section.error || section.value == null) return <div className="lxm-read-error" role="alert"><AlertCircle size={18} aria-hidden="true" /><span>{t('logistics.marketplace.scopeUnavailable')}</span>{onRetry && <button type="button" className="lx-btn-secondary" onClick={onRetry} data-track-private>{t('logistics.workspace.dataError.retry')}</button>}</div>;
  return null;
}

export function MarketplaceMetrics({ metrics, scopeLabel }) {
  return <section className="lxm-metrics-wrap">{scopeLabel && <p className="logistics-muted">{scopeLabel}</p>}<div className="lxm-metrics">{metrics.map(({label,value,note,icon:Icon,tone}) => <div key={label} className="logistics-panel lxm-metric"><div className="lxm-metric-top"><span>{label}</span>{Icon && <span className="lxm-metric-icon" data-tone={tone || 'info'}><Icon size={20} aria-hidden="true" /></span>}</div><strong className="logistics-amount"><bdi>{value ?? '—'}</bdi></strong>{note && <p>{note}</p>}</div>)}</div></section>;
}
export function MarketplacePanel({ title, link, linkLabel, section, onRetry, rows, emptyLabel, children }) {
  return <section className="logistics-panel lxm-panel"><header className="lxm-panel-heading"><h2 className="logistics-section">{title}</h2>{link && <Link className="lx-link" to={link}>{linkLabel}</Link>}</header>
    {section && <MarketplaceReadState section={section} onRetry={onRetry} />}
    {(!section || confirmedSection(section)) && (rows && rows.length === 0 ? <div className="lxm-empty"><Inbox size={24} aria-hidden="true" /><p>{emptyLabel}</p></div> : children)}
  </section>;
}
