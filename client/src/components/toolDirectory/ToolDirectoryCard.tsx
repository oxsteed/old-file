import React from 'react';
import {
  Star,
  Clock,
  MapPin,
  CheckCircle2,
  Wrench,
  MessageCircle,
  CalendarCheck,
  ShieldCheck,
  Truck,
  Wallet,
  HelpCircle,
  Navigation,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ToolCardData, ToolCondition } from '../../types/toolDirectory';
import { translateToolDirectoryCategory } from '../../utils/toolRentalsTaxonomy';
import { listedRentalMoney } from './listedRentalMoney';
import ToolFavoriteButton from '../ToolFavoriteButton';

interface ToolDirectoryCardProps {
  tool: ToolCardData;
  onViewDetails: (tool: ToolCardData) => void;
  onMessage?: (ownerId: number) => void;
  /** When set, highlights the matching category on this card */
  highlightCategory?: string;
  /** 565: compare selection state for this card */
  compareSelected?: boolean;
  availableTodayConfirmed?: boolean;
  compareDisabled?: boolean;
  onToggleCompare?: (tool: ToolCardData) => void;
}

function normalizeCondition(c: string | undefined | null): ToolCondition | null {
  if (!c) return null;
  const lower = String(c).toLowerCase();
  if (lower === 'excellent' || lower === 'new' || lower === 'like new') return 'excellent';
  if (lower === 'good') return 'good';
  if (lower === 'fair') return 'fair';
  if (lower === 'poor') return 'poor';
  return null;
}

function conditionAccent(cond: ToolCondition | null): string {
  switch (cond) {
    case 'excellent': return 'bg-emerald-500/14 text-fg-emerald border-emerald-800/60';
    case 'good':      return 'bg-sky-500/14 text-fg-sky border-sky-800/60';
    case 'fair':      return 'bg-amber-500/14 text-fg-amber border-amber-800/60';
    case 'poor':      return 'bg-rose-500/14 text-fg-rose border-rose-800/60';
    default:          return 'bg-surf-gray-800 text-fg-gray-muted border-line-gray-700';
  }
}

const ToolDirectoryCard: React.FC<ToolDirectoryCardProps> = ({
  tool,availableTodayConfirmed=false,
  onViewDetails,
  onMessage,
  highlightCategory,
  compareSelected = false,
  compareDisabled = false,
  onToggleCompare,
}) => {
  const { t,i18n } = useTranslation();
  const ownerName =
    tool.owner_name || tool.first_name || t('toolRentalsDir.unknownOwner');
  const money=(amount:number|string|null|undefined)=>listedRentalMoney(amount,tool.currency,i18n.language,t('toolRentalsDir.compareNotListed'),t('toolRentalsDir.currencyUnknown'));
  const isExactMatch = !!(highlightCategory && tool.category === highlightCategory);
  const cond = normalizeCondition(tool.condition);
  const condLabel = cond ? t(`toolRentalsDir.condition.${cond}`) : tool.condition;

  return (
    <article
      className={`group bg-surf-gray-900 border rounded-2xl overflow-hidden transition-all hover:shadow-xl hover:shadow-black/30 flex flex-col ${
        isExactMatch ? 'border-brand-700/70 hover:border-brand-500' : 'border-line-gray-800 hover:border-line-gray-600'
      }`}
      aria-label={t('toolRentalsDir.toolCardAria', { name: tool.name })}
    >
      {/* ── Image / colour band ─────────────────────────── */}
      <div className="relative h-40 overflow-hidden flex-shrink-0 bg-gradient-to-br from-surf-gray-800 to-surf-gray-900">
        {tool.image_url ? (
          <img
            src={tool.image_url}
            alt={tool.name}
            className="w-full h-full object-cover"
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <Wrench className="w-12 h-12 text-gray-700" aria-hidden="true" />
          </div>
        )}
        {/* Category color accent */}
        <div
          className={`absolute inset-y-0 start-0 w-1 ${isExactMatch ? 'bg-brand-400' : 'bg-brand-500'}`}
          aria-hidden="true"
        />

        {/* Available now badge */}
        {tool.is_available && (
          <span className="absolute top-2.5 start-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-emerald-900/70 text-fg-emerald border border-emerald-800 rounded-full text-xs font-medium backdrop-blur-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            {t(availableTodayConfirmed?'toolRentalsDir.availableTodayBadge':'toolRentalsDir.listedBadge')}
          </span>
        )}
        {!tool.is_available && (
          <span className="absolute top-2.5 start-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-gray-900/80 text-fg-gray border border-line-gray-700 rounded-full text-xs font-medium backdrop-blur-sm">
            {t('toolRentalsDir.unavailableBadge')}
          </span>
        )}

        {/* Exact match badge */}
        {tool.is_available && isExactMatch && (
          <span className="absolute bottom-2.5 start-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-brand-900/70 text-fg-brand border border-brand-700 rounded-full text-xs font-medium backdrop-blur-sm">
            {t('toolRentalsDir.exactMatch')}
          </span>
        )}

        {/* 559: gallery size badge — the card shows the cover; the detail
            modal renders the full gallery. */}
        {Array.isArray(tool.image_gallery) && tool.image_gallery.length > 1 && (
          <span className="absolute bottom-2.5 end-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-gray-900/80 text-fg-gray-strong border border-line-gray-700 rounded-full text-xs font-medium backdrop-blur-sm">
            {t('toolRentalsDir.galleryPhotoCount', { count: tool.image_gallery.length })}
          </span>
        )}

        {/* Favorite button */}
        <div className="absolute top-2.5 end-3 z-10">
          <ToolFavoriteButton toolId={tool.id} />
        </div>
      </div>

      {/* ── Body ─────────────────────────────────────────── */}
      <div className="px-4 pt-3 pb-4 flex flex-col flex-1 gap-3">

        {/* Name + price */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <button
              onClick={() => onViewDetails(tool)}
              className="text-start font-semibold text-fg-white text-base hover:text-fg-brand-muted transition-colors line-clamp-1" data-track="ui.8326ed7c64.1"
            >
              {tool.name}
            </button>
            <p className="text-fg-gray-muted text-xs mt-0.5 line-clamp-1">
              {translateToolDirectoryCategory(t, tool.category)}
              {tool.brand ? ` - ${tool.brand}` : ''}
            </p>
          </div>
          <div className="text-end min-w-0 pb-0.5">
            <p className="text-xs text-fg-gray-muted leading-none">{t('toolRentalsDir.startingFrom')}</p>
            <p className="text-lg font-bold text-fg-white leading-tight">
              {money(tool.daily_rate)}
              <span className="text-xs font-normal text-fg-gray-muted">{t('toolRentalsDir.perDay')}</span>
            </p>
          </div>
        </div>

        {/* Condition + delivery + deposit pills */}
        <div className="flex flex-wrap gap-1.5">
          {cond && (
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border font-medium ${conditionAccent(cond)}`}
              title={t(`toolRentalsDir.conditionDescription.${cond}`)}
            >
              <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" />
              {condLabel}
            </span>
          )}
          {tool.delivery_available && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border bg-sky-500/12 text-fg-sky border-sky-800/60">
              <Truck className="w-2.5 h-2.5" aria-hidden="true" />
              {t('toolRentalsDir.deliveryShort')}
            </span>
          )}
          {tool.requires_deposit && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border bg-violet-500/12 text-fg-violet border-violet-800/60">
              <Wallet className="w-2.5 h-2.5" aria-hidden="true" />
              {t('toolRentalsDir.depositShort')}
            </span>
          )}
          {tool.requires_deposit===false && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border bg-surf-gray-800 text-fg-gray-muted border-line-gray-700">
              {t('toolRentalsDir.noDeposit')}
            </span>
          )}
        </div>

        {/* Description */}
        {tool.description && (
          <p className="text-xs text-fg-gray-muted leading-relaxed line-clamp-2">{tool.description}</p>
        )}

        {/* Capacity / size specs (563) */}
        {(tool.capacity_value != null || tool.weight_kg != null || tool.size_length_cm != null) && (
          <p className="text-xs text-fg-gray-muted leading-relaxed">
            {[
              tool.capacity_value != null && tool.capacity_unit
                ? t('toolRentalsDir.capacityLabel', { value: Number(tool.capacity_value), unit: tool.capacity_unit })
                : null,
              tool.weight_kg != null
                ? t('toolRentalsDir.weightLabel', { value: Number(tool.weight_kg) })
                : null,
              tool.size_length_cm != null
                ? (() => {
                    const dims = [tool.size_length_cm, tool.size_width_cm, tool.size_height_cm]
                      .filter((v) => v != null)
                      .map((v) => Number(v));
                    return `${dims.join(' x ')} cm`;
                  })()
                : null,
            ].filter(Boolean).join(' · ')}
          </p>
        )}

        {/* Rate breakdown */}
        {((tool.weekly_rate && tool.weekly_rate > 0) || (tool.monthly_rate && tool.monthly_rate > 0)) && (
          <ul className="space-y-1" aria-label={t('toolRentalsDir.rateBreakdownAria')}>
            {tool.weekly_rate && tool.weekly_rate > 0 ? (
              <li className="flex items-center justify-between text-xs">
                <span className="text-fg-gray-muted">{t('toolRentalsDir.weeklyRate')}</span>
                <span className="font-medium text-fg-white">{money(tool.weekly_rate)}</span>
              </li>
            ) : null}
            {tool.monthly_rate && tool.monthly_rate > 0 ? (
              <li className="flex items-center justify-between text-xs">
                <span className="text-fg-gray-muted">{t('toolRentalsDir.monthlyRate')}</span>
                <span className="font-medium text-fg-white">{money(tool.monthly_rate)}</span>
              </li>
            ) : null}
          </ul>
        )}

        {/* Trust row */}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-gray-muted">
          {tool.requires_deposit ? (
            <span className="flex items-center gap-1 text-fg-violet-muted">
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              {tool.deposit_amount && tool.deposit_amount > 0
                ? t('toolRentalsDir.depositAmount', { amount: money(tool.deposit_amount) })
                : t('toolRentalsDir.depositRequired')}
            </span>
          ) : null}
          {tool.delivery_available ? (
            <span className="flex items-center gap-1 text-fg-sky-muted">
              <Truck className="w-3 h-3" aria-hidden="true" />
              {t('toolRentalsDir.deliveryAvailable')}
            </span>
          ) : null}
        </div>

        {/* Location + response */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-fg-gray-muted">
          <span className="flex items-center gap-1">
            <MapPin className="w-3 h-3" aria-hidden="true" />
            {tool.location_city || t('toolRentalsDir.locationUnknown')}
            {tool.location_state ? `, ${tool.location_state}` : ''}
          </span>
          {tool.distance_miles != null && (
            <span className="flex items-center gap-1 text-fg-emerald-muted">
              <Navigation className="w-3 h-3" aria-hidden="true" />
              {t('toolRentalsDir.distanceLabel', { distance: Number(tool.distance_miles).toFixed(1) })}
            </span>
          )}
          {tool.avg_response_time_hours ? (
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3" aria-hidden="true" />
              {t('toolRentalsDir.respondsInHours', { hours: tool.avg_response_time_hours })}
            </span>
          ) : null}
        </div>

        {/* Owner row */}
        <div className="flex items-center gap-2.5 pt-1 border-t border-line-gray-800">
          <div className="relative">
            <div className="w-9 h-9 rounded-xl border border-line-gray-800 overflow-hidden bg-surf-gray-800 shadow">
              {tool.avatar_url ? (
                <img src={tool.avatar_url} alt={ownerName} className="w-full h-full object-cover" loading="lazy" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-xs font-semibold text-fg-gray">
                  {(tool.first_name?.[0] || '').toUpperCase()}
                  {(tool.last_name?.[0] || '').toUpperCase()}
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-fg-white truncate">{ownerName}</p>
            <div className="flex items-center gap-2 text-xs text-fg-gray-muted">
              {tool.avg_rating!=null && Number.isFinite(Number(tool.avg_rating)) && Number(tool.avg_rating)>0 && (
                <span className="flex items-center gap-1">
                  <Star className="w-3 h-3 fill-yellow-400 text-fg-yellow-muted" aria-hidden="true" />
                  {t('toolRentalsDir.toolRating',{rating:Number(tool.avg_rating).toFixed(1)})}
                </span>
              )}
              {tool.review_count!=null && Number.isSafeInteger(Number(tool.review_count)) && Number(tool.review_count)>0 && (
                <span>({tool.review_count})</span>
              )}
            </div>
          </div>
        </div>

        {/* Compare toggle (565) */}
        {onToggleCompare && (
          <label className="flex items-center gap-2 pt-1 cursor-pointer group">
            <input
              type="checkbox"
              checked={compareSelected}
              disabled={compareDisabled}
              onChange={() => onToggleCompare(tool)}
              className="w-4 h-4 rounded border-line-gray-600 bg-surf-gray-800 text-fg-brand-muted focus:ring-brand-500 focus:ring-offset-gray-900 cursor-pointer disabled:opacity-85"
              aria-label={t('toolRentalsDir.compareAdd')} data-track="ui.8326ed7c64.4"
            />
            <span className={`text-xs transition-colors ${compareSelected ? 'text-fg-white' : 'text-fg-gray-muted group-hover:text-fg-gray-strong'}`}>
              {t('toolRentalsDir.compareAdd')}
            </span>
          </label>
        )}

        {/* Actions */}
        <div className="flex gap-2 pt-1 mt-auto">
          <button
            onClick={() => tool.owner_id && onMessage?.(tool.owner_id)}
            disabled={!tool.owner_id}
            className="flex items-center justify-center gap-1.5 flex-1 py-2 rounded-xl border border-line-gray-700 text-fg-gray text-xs font-medium hover:bg-surf-gray-800 hover:text-fg-white transition-colors disabled:opacity-85"
            aria-label={t('toolRentalsDir.messageOwnerAria', { name: ownerName })} data-track="ui.8326ed7c64.2"
          >
            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
            {t('toolRentalsDir.message')}
          </button>
          <button
            onClick={() => onViewDetails(tool)}
            disabled={!tool.is_available}
            className="flex items-center justify-center gap-1.5 flex-[2] py-2 rounded-xl text-on-solid text-xs font-semibold transition-colors bg-solid-brand hover:bg-solid-brand-hover disabled:opacity-85"
            aria-label={t('toolRentalsDir.viewAndBookAria', { name: tool.name })} data-track="ui.8326ed7c64.3"
          >
            <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />
            {tool.is_available ? t('toolRentalsDir.viewAndBook') : t('toolRentalsDir.unavailableBadge')}
          </button>
        </div>
      </div>
    </article>
  );
};

export default React.memo(ToolDirectoryCard);
