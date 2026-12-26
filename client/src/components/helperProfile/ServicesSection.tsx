import React from 'react';
import { useTranslation } from 'react-i18next';
import { Flame, Clock, ChevronRight } from 'lucide-react';
import type { Service, PriceUnit } from '../../types/helperProfile';
import SectionCard from './ui/SectionCard';
import { formatMoney } from '../../lib/format';

interface ServicesSectionProps {
  services: Service[];
  onSelectService?: (service: Service) => void;
  /** Render only the content, with no card chrome or header (for embedding inside an accordion panel). */
  bare?: boolean;
}

function formatPrice(
  price: number,
  unit: PriceUnit,
  t: (key: string, opts?: any) => string,
  currency?: string,
): string {
  if (unit === 'quote') return t('helperProfile.services.quote');
  const formatted = formatMoney(price, {
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  switch (unit) {
    case 'hour':       return `${formatted}/hr`;
    case 'flat':       return formatted;
    case 'starting_at': return t('helperProfile.services.from', { price: formatted });
    default:           return formatted;
  }
}

const categoryOrder = ['Landscaping', 'Cleaning', 'Painting', 'Home Repair'];

const ServicesSection: React.FC<ServicesSectionProps> = ({ services, onSelectService, bare = false }) => {
  const { t } = useTranslation();

  if (!services || services.length === 0) {
    return (
      <SectionCard
        bare={bare}
        id="services"
        title={t('helperProfile.services.title')}
        subtitle={t('helperProfile.services.subtitle')}
      >
        <div className="py-6 text-center">
          <p className="text-sm text-fg-gray-muted">{t('helperProfile.services.emptySub')}</p>
        </div>
      </SectionCard>
    );
  }

  const grouped = categoryOrder.reduce<Record<string, Service[]>>((acc, cat) => {
    const items = services.filter((s) => s.category === cat);
    if (items.length) acc[cat] = items;
    return acc;
  }, {});

  // Catch any categories not in the ordered list
  services.forEach((s) => {
    if (!grouped[s.category]) {
      grouped[s.category] = [];
    }
    if (!grouped[s.category].includes(s)) {
      grouped[s.category].push(s);
    }
  });

  return (
    <SectionCard
      bare={bare}
      id="services"
      title={t('helperProfile.services.title')}
      subtitle={t('helperProfile.services.subtitle')}
    >
      <div className="space-y-6">
        {Object.entries(grouped).map(([category, items]) => (
          <div key={category}>
            <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-3">
              {category}
            </p>
            <ul className="space-y-2" role="list" aria-label={`${category} services`}>
              {items.map((service) => (
                <li key={service.id}>
                  <button
                    onClick={() => onSelectService?.(service)}
                    className="w-full text-start group flex items-start gap-3 p-4 rounded-xl bg-surf-gray-800/50 hover:bg-surf-gray-800 border border-line-gray-700/80 hover:border-line-gray-600 transition-all"
                    aria-label={`${service.name} - ${formatPrice(service.price, service.priceUnit, t)}`} data-track="ui.625cf9dd47.1"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-fg-white text-sm">{service.name}</span>
                        {service.popular && (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 bg-orange-500/14 text-fg-orange-muted border border-orange-800 rounded-full text-xs font-medium"
                            aria-label={t('helperProfile.services.popularAria')}
                          >
                            <Flame className="w-3 h-3" aria-hidden="true" />
                            {t('helperProfile.services.popular')}
                          </span>
                        )}
                      </div>
                      <p className="text-fg-gray-muted text-xs mt-1 leading-relaxed">
                        {service.description}
                      </p>
                      {service.duration && (
                        <span className="inline-flex items-center gap-1 text-xs text-fg-gray-muted mt-1.5">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          {service.duration}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0 pt-0.5">
                      <span
                        className={`text-sm font-semibold whitespace-nowrap ${
                          service.priceUnit === 'quote' ? 'text-fg-brand-muted' : 'text-fg-white'
                        }`}
                      >
                        {formatPrice(service.price, service.priceUnit, t)}
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-fg-gray group-hover:text-fg-gray-muted transition-colors"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </SectionCard>
  );
};

export default ServicesSection;
