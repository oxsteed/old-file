/**
 * CustomerReliabilityBadge.tsx
 * Shows customer reliability level (helpful for helpers deciding whether to bid)
 * Displays completion rate, cancellation rate, and caution level
 */

import React, { useState, useEffect } from 'react';
import { AlertCircle, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';

interface ReliabilityData {
  completionRate: number;
  cancellationRate: number;
  reliabilityLevel: 'excellent' | 'good' | 'fair' | 'caution' | 'warning';
  cancellationPattern?: string;
}

interface CustomerReliabilityBadgeProps {
  customerId: string;
  compact?: boolean; // if true, show as small badge; if false, show with tooltip
}

const CustomerReliabilityBadge: React.FC<CustomerReliabilityBadgeProps> = ({
  customerId,
  compact = true,
}) => {
  const { t } = useTranslation();
  const [reliability, setReliability] = useState<ReliabilityData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showTooltip, setShowTooltip] = useState(false);

  useEffect(() => {
    const fetchReliability = async () => {
      try {
        const { data } = await api.get(`/reputation/customers/${customerId}/reliability`);
        setReliability(data.data);
      } catch (err) {
        console.error('Failed to fetch customer reliability', err);
      } finally {
        setLoading(false);
      }
    };

    fetchReliability();
  }, [customerId]);

  if (loading || !reliability) {
    return null; // Don't render if not loaded
  }

  const getBadgeColor = () => {
    switch (reliability.reliabilityLevel) {
      case 'excellent':
        return 'bg-green-500/14 border-line-green-700/75 text-fg-green-strong';
      case 'good':
        return 'bg-emerald-500/14 border-emerald-700/40 text-fg-emerald-strong';
      case 'fair':
        return 'bg-blue-500/14 border-blue-700/40 text-fg-blue-strong';
      case 'caution':
        return 'bg-yellow-500/14 border-yellow-700/40 text-fg-yellow-strong';
      case 'warning':
        return 'bg-red-500/14 border-line-red-700/75 text-fg-red-strong';
      default:
        return 'bg-surf-gray-800 border-line-gray-700 text-fg-gray';
    }
  };

  const getIcon = () => {
    switch (reliability.reliabilityLevel) {
      case 'excellent':
      case 'good':
        return <CheckCircle2 className="w-3 h-3" />;
      case 'caution':
      case 'warning':
        return <AlertTriangle className="w-3 h-3" />;
      default:
        return <AlertCircle className="w-3 h-3" />;
    }
  };

  const getLabel = () => {
    switch (reliability.reliabilityLevel) {
      case 'excellent':
        return t('customerReliability.excellent');
      case 'good':
        return t('customerReliability.good');
      case 'fair':
        return t('customerReliability.fair');
      case 'caution':
        return t('customerReliability.caution');
      case 'warning':
        return t('customerReliability.warning');
      default:
        return t('customerReliability.unknown');
    }
  };

  if (compact) {
    return (
      <div className="relative">
        <button
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          onClick={() => setShowTooltip(!showTooltip)}
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold transition-colors ${getBadgeColor()}`}
          aria-label={t('customerReliability.ariaLabel', { level: getLabel() })} data-track="ui.7646f46a87.1"
        >
          {getIcon()}
          <span className="hidden sm:inline">{getLabel()}</span>
        </button>

        {showTooltip && (
          <div className="absolute bottom-full start-0 mb-2 bg-surf-gray-950 border border-line-gray-700 rounded-lg p-3 text-xs text-fg-gray z-10 whitespace-nowrap">
            <div className="font-semibold text-fg-white mb-1">{getLabel()}</div>
            <div className="space-y-0.5">
              <div>{t('customerReliability.completionRate')}: {reliability.completionRate}%</div>
              <div>{t('customerReliability.cancellationRate')}: {reliability.cancellationRate}%</div>
              {reliability.cancellationPattern && (
                <div className="text-fg-gray-muted italic">{reliability.cancellationPattern}</div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border ${getBadgeColor()}`}
    >
      {getIcon()}
      <div>
        <p className="font-semibold text-xs">{getLabel()}</p>
        <p className="text-[10px] text-fg-gray-muted">
          {reliability.completionRate}% {t('customerReliability.completion')}
        </p>
      </div>
    </div>
  );
};

export default CustomerReliabilityBadge;
