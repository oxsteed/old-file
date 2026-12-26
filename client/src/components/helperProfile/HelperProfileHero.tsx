import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  BadgeCheck,
  CalendarCheck,
  Heart,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Star,
  Zap,
} from 'lucide-react';
import type { HelperProfile, LocationInfo } from '../../types/helperProfile';
import { placeLabel, radiusLabel } from '../../utils/helperPublicProfile';

const BADGE_STYLES: Record<string, string> = {
  verified:
    'bg-emerald-500/15 text-emerald-700 border-line-emerald-500/65 dark:text-emerald-400',
  top_rated: 'bg-amber-500/15 text-amber-700 border-line-amber-500/65 dark:text-amber-400',
  fast_responder: 'bg-sky-500/15 text-sky-700 border-line-sky-500/65 dark:text-sky-400',
  trusted: 'bg-violet-500/15 text-violet-700 border-line-violet-500/65 dark:text-violet-400',
  new: 'bg-gray-500/15 text-fg-gray border-gray-500/30 dark:text-gray-400',
};

const BADGE_ICONS: Record<string, React.ElementType> = {
  verified: BadgeCheck,
  top_rated: Star,
  fast_responder: Zap,
  trusted: ShieldCheck,
  new: Sparkles,
};

interface HelperProfileHeroProps {
  helper: HelperProfile;
  location: LocationInfo;
  isSaved: boolean;
  savingHelper: boolean;
  /** Book button shows only when the helper accepts bookings and has a service to book (or the template allows booking without one). */
  showBook: boolean;
  /** Template primary CTA label ("Book service" for the default template). */
  primaryCtaLabel: string;
  onMessageHelper: () => void;
  onBookNow: () => void;
  onToggleSaved: () => void;
}

/**
 * Redesigned public-profile hero: cover, avatar with a real presence dot,
 * name, tagline, verification pills, actions, and the 4-stat strip
 * (Rating, Jobs done, Typical response, Service radius). Every number comes
 * from the profile payload; a missing value renders as an honest empty
 * ("–" / "No reviews yet"), never a fabricated figure.
 */
const HelperProfileHero: React.FC<HelperProfileHeroProps> = ({
  helper,
  location,
  isSaved,
  savingHelper,
  showBook,
  primaryCtaLabel,
  onMessageHelper,
  onBookNow,
  onToggleSaved,
}) => {
  const { t } = useTranslation();
  const displayName = helper.businessName || helper.ownerName;
  const memberYear = helper.memberSince ? String(helper.memberSince).slice(0, 4) : '';
  const place = placeLabel(location);
  const radius = radiusLabel(location);
  const isOnline = helper.availabilityStatus === 'online';
  const initials = (displayName || '?').trim().charAt(0).toUpperCase();

  const stats: Array<{ value: string; label: string; sub: string }> = [
    {
      value: helper.reviewCount > 0 ? (helper.rating || 0).toFixed(1) : '–',
      label: t('helperProfile.header.rating'),
      sub:
        helper.reviewCount > 0
          ? t('helperProfile.reviews.reviewCount', { count: helper.reviewCount })
          : t('helperProfile.header.noReviewsYet'),
    },
    {
      value: String(helper.jobsCompleted || 0),
      label: t('helperProfile.header.jobsDoneLabel'),
      sub:
        (helper.jobsCompleted || 0) > 0
          ? t('helperProfile.trust.jobsCompletedCount', { count: helper.jobsCompleted })
          : t('helperProfile.trust.noJobsYet'),
    },
    {
      value: helper.responseTime || t('helperProfile.header.responseVaries'),
      label: t('helperProfile.redesign.stats.response'),
      sub:
        (helper.jobsCompleted || 0) > 0 && typeof helper.responseRate === 'number'
          ? t('helperProfile.redesign.stats.replyRate', { rate: helper.responseRate })
          : '',
    },
    {
      value: radius || '–',
      label: t('helperProfile.redesign.stats.radius'),
      sub: place || t('helperProfile.header.areaFallback'),
    },
  ];

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900">
      {/* Cover: photo when the helper set one, warm gradient otherwise. */}
      {helper.coverImage ? (
        <img src={helper.coverImage} alt="" className="h-48 w-full object-cover sm:h-56" />
      ) : (
        <div
          className="h-48 w-full bg-gradient-to-br from-orange-500 via-orange-600 to-amber-600 sm:h-56"
          aria-hidden
        />
      )}

      <div className="px-5 pb-5 sm:px-6">
        <div className="-mt-10 flex items-end">
          <div className="relative">
            {helper.avatar ? (
              <img
                src={helper.avatar}
                alt={displayName}
                className="h-20 w-20 rounded-full object-cover ring-4 ring-white dark:ring-gray-900"
              />
            ) : (
              <span className="flex h-20 w-20 items-center justify-center rounded-full bg-solid-brand text-2xl font-bold text-on-solid ring-4 ring-white dark:ring-gray-900">
                {initials}
              </span>
            )}
            {isOnline && (
              <span
                className="absolute bottom-1 right-1 h-4 w-4 rounded-full bg-emerald-400 ring-2 ring-white dark:ring-gray-900"
                title={t('helperProfile.chat.onlineNow')}
                aria-label={t('helperProfile.chat.onlineNow')}
              />
            )}
          </div>
        </div>

        <h1 className="mt-3 text-2xl font-bold text-gray-900 dark:text-white">{displayName}</h1>
        <p className="mt-1 text-sm text-fg-gray-muted dark:text-gray-400">
          {helper.tagline || t('helperProfile.redesign.hero.newHelperTagline')}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {isOnline && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-emerald-500/65 bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden />
              {t('helperProfile.chat.onlineNow')}
            </span>
          )}
          {(helper.badges || []).map((badge) => {
            const Icon = BADGE_ICONS[badge.variant] || BadgeCheck;
            return (
              <span
                key={badge.id}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                  BADGE_STYLES[badge.variant] || BADGE_STYLES.new
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {badge.label}
              </span>
            );
          })}
          {memberYear && (
            <span className="inline-flex items-center rounded-full border border-gray-300 px-2.5 py-1 text-xs font-medium text-fg-gray dark:border-gray-700 dark:text-gray-300">
              {t('helperProfile.header.memberSince', { year: memberYear })}
            </span>
          )}
          {(helper.categories || []).map((category) => (
            <span
              key={category}
              className="inline-flex items-center rounded-full border border-gray-300 px-2.5 py-1 text-xs font-medium text-fg-gray dark:border-gray-700 dark:text-gray-300"
            >
              {category}
            </span>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onMessageHelper}
            className="inline-flex items-center gap-1.5 rounded-xl bg-solid-brand px-4 py-2.5 text-sm font-semibold text-on-solid transition-colors hover:bg-solid-brand-hover" data-track="ui.7efcbc921b.1"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            {t('helperProfile.header.message')}
          </button>
          {showBook && (
            <button
              type="button"
              onClick={onBookNow}
              className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800" data-track="ui.7efcbc921b.2"
            >
              <CalendarCheck className="h-4 w-4" aria-hidden />
              {primaryCtaLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleSaved}
            disabled={savingHelper}
            aria-pressed={isSaved}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-85 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800" data-track="ui.7efcbc921b.3"
          >
            <Heart className={`h-4 w-4 ${isSaved ? 'fill-red-500 text-fg-red-muted' : ''}`} aria-hidden />
            {isSaved ? t('helperProfile.header.savedHelper') : t('helperProfile.header.saveHelper')}
          </button>
        </div>

        <dl className="mt-5 grid grid-cols-4 divide-x divide-gray-200 rounded-2xl border border-gray-200 bg-gray-50 dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900/50">
          {stats.map((stat) => (
            <div key={stat.label} className="min-w-0 px-2 py-3 text-center">
              <dt className="sr-only">{stat.label}</dt>
              <dd className="truncate text-base font-bold text-gray-900 sm:text-lg dark:text-white">
                {stat.value}
              </dd>
              <dd className="text-[11px] font-medium uppercase tracking-wide text-fg-gray-muted sm:text-xs dark:text-gray-400">
                {stat.label}
              </dd>
              <dd className="mt-0.5 min-h-4 truncate text-[11px] text-fg-gray-muted dark:text-gray-400">
                {stat.sub || ' '}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
};

export default HelperProfileHero;
