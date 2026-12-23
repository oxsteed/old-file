import React, { useEffect } from 'react';
import { registerStickyBar } from '../../utils/stickyBarRegistry';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';

interface MobileProfileBarProps {
  /** Book button shows only when the helper accepts bookings and has a service to book. */
  showBook: boolean;
  /** Template primary CTA label ("Book service" for the default template). */
  primaryCtaLabel: string;
  /** Price line, e.g. "From $65/hr" or "Contact for pricing". */
  priceMain: string;
  /** Rating line, e.g. "4.9 · 42 reviews" or "No reviews yet". */
  ratingText: string;
  onBookNow: () => void;
  onMessageHelper: () => void;
  onOpenChat: () => void;
}

/**
 * Sticky bottom CTA bar for the public helper profile on mobile widths.
 * Brand-orange primary (green is reserved for verified/online/available).
 * When booking is not allowed the bar is Message only.
 */
const MobileProfileBar: React.FC<MobileProfileBarProps> = ({
  showBook,
  primaryCtaLabel,
  priceMain,
  ratingText,
  onBookNow,
  onMessageHelper,
  onOpenChat,
}) => {
  const { t } = useTranslation();
  // Review follow-up (D-2199): register this page bar so the guest
  // bottom bar yields instead of covering Book and Message.
  useEffect(() => registerStickyBar('helper-profile-mobile-bar'), []);
  return (
    <div
      className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-t border-gray-200 dark:border-gray-800"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      aria-label={t('businessProfile.quickActionsAria')}
    >
      <div className="px-4 pt-2.5 flex items-center justify-between gap-3 text-sm">
        <span className="font-semibold text-gray-900 dark:text-white truncate">{priceMain}</span>
        <span className="flex items-center gap-1 text-fg-gray-muted dark:text-gray-400 whitespace-nowrap">
          <Star className="h-3.5 w-3.5 fill-amber-400 text-fg-amber-muted" aria-hidden />
          {ratingText}
        </span>
      </div>
      <div className="px-4 pt-2 flex items-center gap-3">
        {showBook ? (
          <>
            <button
              onClick={onBookNow}
              className="flex-1 py-3 min-h-[44px] rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors shadow-lg shadow-brand-500/20 active:bg-solid-brand-hover"
              aria-label={t('businessProfile.bookBusinessAria')} data-track="ui.b394ca37e7.1"
            >
              {primaryCtaLabel}
            </button>
            <button
              onClick={onOpenChat}
              className="flex-1 py-3 min-h-[44px] rounded-xl border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 font-semibold text-sm transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 active:bg-gray-200 dark:active:bg-gray-700"
              aria-label={t('helperProfile.cta.messageHelperAria')} data-track="ui.b394ca37e7.2"
            >
              {t('helperProfile.header.message')}
            </button>
          </>
        ) : (
          <button
            onClick={onMessageHelper}
            className="flex-1 py-3 min-h-[44px] rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors shadow-lg shadow-brand-500/20 active:bg-solid-brand-hover"
            aria-label={t('helperProfile.cta.messageHelperAria')} data-track="ui.b394ca37e7.3"
          >
            {t('helperProfile.header.message')}
          </button>
        )}
      </div>
    </div>
  );
};

export default MobileProfileBar;
