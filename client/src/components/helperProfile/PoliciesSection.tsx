import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarX,
  CreditCard,
  ShieldCheck,
  Shield,
  FileText,
} from 'lucide-react';
import type { Policy } from '../../types/helperProfile';
import SectionCard from './ui/SectionCard';

interface PoliciesSectionProps {
  policies: Policy[];
  /** Render only the content, with no card chrome or header (for embedding inside an accordion panel). */
  bare?: boolean;
}

const iconMap: Record<string, React.ElementType> = {
  'calendar-x': CalendarX,
  'credit-card': CreditCard,
  'shield-check': ShieldCheck,
  shield: Shield,
};

const PoliciesSection: React.FC<PoliciesSectionProps> = ({ policies, bare = false }) => {
  const { t } = useTranslation();
  if (!policies || policies.length === 0) return null;

  return (
  <SectionCard id="policies" title={t('helperProfile.policies.title')} bare={bare}>
    <dl className="space-y-4">
      {policies.map((policy) => {
        const Icon = iconMap[policy.icon] ?? FileText;
        return (
          <div
            key={policy.id}
            className="flex gap-3 p-4 rounded-xl bg-surf-gray-800/50 border border-line-gray-700/80"
          >
            <div className="flex-shrink-0 w-8 h-8 rounded-lg bg-surf-gray-700/80 flex items-center justify-center mt-0.5">
              <Icon className="w-4 h-4 text-fg-brand-muted" aria-hidden="true" />
            </div>
            <div>
              <dt className="text-sm font-semibold text-fg-white">{policy.title}</dt>
              <dd className="text-sm text-fg-gray-muted mt-1 leading-relaxed">{policy.content}</dd>
            </div>
          </div>
        );
      })}
    </dl>
  </SectionCard>
  );
};

export default PoliciesSection;
