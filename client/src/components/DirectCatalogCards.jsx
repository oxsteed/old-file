import { Link } from 'react-router-dom';
import { ArrowRight, Clock3, CheckCircle2, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { directCatalogIcon } from './DirectCatalogIcons';
import { formatDirectCents } from '../utils/directCustomerExperience';

export function DirectServiceCard({ service }) {
  const { t, i18n } = useTranslation();
  const query = new URLSearchParams({ service: service.name, serviceSlug: service.slug, serviceId: service.id });
  const requestable = service.requestable === true;
  const bookable = service.bookable === true;
  const workdays = service.typicalWorkdays || service.availabilityDays;
  const price = service.priceCents == null ? t('directCatalog.quoteRequired') : formatDirectCents(service.priceCents, service.currencyCode, i18n.resolvedLanguage);
  return <article className="ox-explore-card direct-record">
    <div className="direct-record-heading">
      <div>
        <h3 className="direct-record-title">{service.name}</h3>
        {service.categoryName && <p className="direct-record-meta">{service.categoryName}</p>}
        <p className="direct-record-description">{service.description}</p>
      </div>
      <strong dir="auto" className="direct-record-price">{price}</strong>
    </div>
    <div className="direct-record-details">
      <span><Clock3 size={16} aria-hidden="true"/>{workdays?.length ? t('directCatalog.typicalWorkdays', { days: workdays.join(' · ') }) : t('directCatalog.scheduleByQuote')}</span>
      {bookable && service.nextSlotStartsAt && <span className="direct-state" data-tone="ok">{t('directCatalog.nextSlot')}</span>}
      {requestable && !bookable && service.offerabilityStatus === 'error' && <span className="direct-state" data-tone="notice">{t('directCatalog.loadSlotsError')}</span>}
      {requestable && !bookable && service.isBookable && service.offerabilityStatus !== 'error' && <span>{t('directCatalog.instantBookFull')}</span>}
      {!requestable && !bookable && <span className="direct-state" data-tone="notice">{t(service.lifecycleStatus === 'paused' ? 'directCatalog.paused' : 'directCatalog.currentlyUnavailable')}</span>}
    </div>
    {(bookable || requestable) && <div className="ox-explore-toolbar direct-record-actions">
      {bookable && <Link to={`/direct/book-slot?${query}`} className="ox-explore-action ox-explore-action--primary">{t('directCatalog.book')} <ArrowRight size={16} className="direct-directional" aria-hidden="true"/></Link>}
      {requestable && <Link to={`/direct/request-quote?${query}`} className={`ox-explore-action ox-explore-action--${bookable?'secondary':'primary'}`}>{t('directCatalog.request')}</Link>}
    </div>}
  </article>;
}

export function DirectToolCard({ tool, category }) {
  const { t } = useTranslation();
  const Icon = directCatalogIcon(tool.iconKey);
  return <article className="ox-explore-card direct-record direct-tool">
    <span className="direct-record-icon"><Icon size={22} aria-hidden="true"/></span>
    <div>
      <h3 className="direct-record-title">{tool.name}</h3>
      {category && <p className="direct-record-meta">{category}</p>}
      <p className="direct-record-description">{tool.description}</p>
      <span className="direct-state" data-tone={tool.isOperationallyAvailable === true ? 'ok' : 'notice'}>
        {tool.isOperationallyAvailable === true && <CheckCircle2 size={14} aria-hidden="true"/>}
        {t(tool.isOperationallyAvailable === true ? 'directCatalog.availableWhenScheduled' : 'directCatalog.currentlyUnavailable')}
      </span>
    </div>
  </article>;
}

export function DirectSearch({ value, onChange, label, placeholder }) {
  return <label className="direct-search">
    <span className="direct-search-label">{label}</span>
    <span className="direct-search-field"><Search size={18} aria-hidden="true"/><input type="search" className="ox-explore-control" value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder || label} aria-label={label}/></span>
  </label>;
}
