import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarCheck,
  Check,
  Heart,
  MessageCircle,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { HelperProfile, LocationInfo, Service } from '../../types/helperProfile';
import {
  cheapestPricedService,
  formatAmount,
  placeLabel,
  radiusLabel,
} from '../../utils/helperPublicProfile';
import ProfileShareControls from './ProfileShareControls';

interface BookingRailProps {
  helper: HelperProfile;
  services: Service[];
  location: LocationInfo;
  shareUrl: string;
  shareTitle: string;
  qrImageUrl?: string;
  payUrl: string | null;
  isSaved: boolean;
  savingHelper: boolean;
  showBook: boolean;
  primaryCtaLabel: string;
  onMessageHelper: () => void;
  onBookNow: () => void;
  onToggleSaved: () => void;
  onPostJobPublic: () => void;
}

/**
 * Sticky booking rail for the public helper profile: price line, Message /
 * Book / Save, the trust checklist, share controls, and the "post a job
 * instead" card. The price line shows the cheapest priced service or an
 * honest "Contact for pricing" when nothing is priced.
 */
const BookingRail: React.FC<BookingRailProps> = ({
  helper,
  services,
  location,
  shareUrl,
  shareTitle,
  qrImageUrl,
  payUrl,
  isSaved,
  savingHelper,
  showBook,
  primaryCtaLabel,
  onMessageHelper,
  onBookNow,
  onToggleSaved,
  onPostJobPublic,
}) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const cheapest = cheapestPricedService(services);
  const place = placeLabel(location);
  const radius = radiusLabel(location);

  const trustRows: Array<{ text: string; muted?: boolean }> = [
    {
      text: helper.verified
        ? t('helperProfile.header.verifiedTitle')
        : t('helperProfile.redesign.rail.identityPending'),
      muted: !helper.verified,
    },
    {
      text: helper.responseTime
        ? t('helperProfile.cta.respondsIn', { time: helper.responseTime })
        : t('helperProfile.cta.responseVaries'),
    },
    ...(radius
      ? [
          {
            text: place
              ? t('helperProfile.redesign.rail.servesWithin', { radius, place })
              : t('helperProfile.redesign.rail.servesWithinNoPlace', { radius }),
          },
        ]
      : []),
    {
      text:
        (helper.reviewCount || 0) > 0
          ? `${(helper.rating || 0).toFixed(1)} · ${t('helperProfile.reviews.reviewCount', {
              count: helper.reviewCount,
            })}`
          : t('helperProfile.cta.noReviews'),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <div>
          {cheapest ? (
            <>
              <p className="text-lg font-bold text-gray-900 dark:text-white">
                {t('helperProfile.cta.startingAtPrice', {
                  amount: formatAmount(cheapest.price, 'USD', locale) ?? '',
                })}
                {cheapest.priceUnit === 'hour' && (
                  <span className="text-sm font-medium text-gray-500 dark:text-gray-400">
                    {t('helperProfile.cta.perHour')}
                  </span>
                )}
                {cheapest.priceUnit === 'flat' && (
                  <span className="text-sm font-medium text-gray-500 dark:text-gray-400">
                    {' '}
                    {t('helperProfile.cta.flatRate')}
                  </span>
                )}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('helperProfile.services.from', {
                  price: formatAmount(cheapest.price, 'USD', locale) ?? '',
                })}
              </p>
            </>
          ) : (
            <>
              <p className="text-lg font-bold text-gray-900 dark:text-white">
                {t('helperProfile.redesign.rail.contactForPricing')}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {t('helperProfile.redesign.rail.askForQuote')}
              </p>
            </>
          )}
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={onMessageHelper}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-600"
          >
            <MessageCircle className="h-4 w-4" aria-hidden />
            {t('helperProfile.header.message')}
          </button>
          {showBook && (
            <button
              type="button"
              onClick={onBookNow}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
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
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <Heart className={`h-4 w-4 ${isSaved ? 'fill-red-500 text-red-500' : ''}`} aria-hidden />
            {isSaved ? t('helperProfile.header.savedHelper') : t('helperProfile.header.saveHelper')}
          </button>
          {payUrl && (
            <a
              href={payUrl}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <Wallet className="h-4 w-4" aria-hidden />
              {t('helperProfile.header.pay')}
            </a>
          )}
        </div>

        <ul className="mt-4 space-y-2 border-t border-gray-200 pt-4 dark:border-gray-800">
          {trustRows.map((row) => (
            <li
              key={row.text}
              className={`flex items-start gap-2 text-sm ${
                row.muted ? 'text-gray-400 dark:text-gray-500' : 'text-gray-600 dark:text-gray-300'
              }`}
            >
              <Check
                className={`mt-0.5 h-4 w-4 flex-shrink-0 ${
                  row.muted ? 'text-gray-400 dark:text-gray-500' : 'text-emerald-500'
                }`}
                aria-hidden
              />
              {row.text}
            </li>
          ))}
        </ul>

        <div className="mt-4 border-t border-gray-200 pt-4 dark:border-gray-800">
          <ProfileShareControls shareUrl={shareUrl} shareTitle={shareTitle} qrImageUrl={qrImageUrl} />
        </div>

        <p className="mt-3 flex items-start gap-1.5 text-xs text-gray-500 dark:text-gray-400">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden />
          {t('helperProfile.cta.securePayments')}
        </p>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">
          {t('helperProfile.redesign.rail.otherWayTitle')}
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          {t('helperProfile.redesign.rail.otherWayBody')}
        </p>
        <button
          type="button"
          onClick={onPostJobPublic}
          className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          {t('helperProfile.header.postJobPublic')}
        </button>
      </div>
    </div>
  );
};

export default BookingRail;
