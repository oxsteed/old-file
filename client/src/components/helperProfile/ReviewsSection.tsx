import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ThumbsUp, CheckCircle2, ChevronDown, ChevronUp, MessageSquare } from 'lucide-react';
import type { Review } from '../../types/helperProfile';
import StarRating from './ui/StarRating';
import SectionCard from './ui/SectionCard';
import { formatDate as formatLocalizedDate } from '../../lib/format';

interface ReviewsSectionProps {
  reviews: Review[];
  overallRating: number;
  totalCount: number;
  /** Render only the content, with no card chrome or header (for embedding inside an accordion panel). */
  bare?: boolean;
}

const INITIAL_DISPLAY = 3;

function formatReviewDate(iso: string): string {
  return formatLocalizedDate(iso, {
    month: 'short',
    year: 'numeric',
  });
}

const RatingDistribution: React.FC<{ reviews: Review[] }> = ({ reviews }) => {
  const { t } = useTranslation();
  const dist = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: reviews.filter((r) => Math.round(r.rating) === star).length,
  }));
  const max = Math.max(...dist.map((d) => d.count), 1);

  return (
    <div className="space-y-1.5" aria-label={t('helperProfile.reviews.ratingDistribution')}>
      {dist.map(({ star, count }) => (
        <div key={star} className="flex items-center gap-2 text-xs">
          <span className="text-fg-gray-muted w-3 text-end">{star}</span>
          <svg className="w-3 h-3 text-fg-orange-muted flex-shrink-0" viewBox="0 0 20 20" aria-hidden="true">
            <path
              fill="currentColor"
              d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"
            />
          </svg>
          <div className="flex-1 h-1.5 bg-surf-gray-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-orange-400 rounded-full transition-all"
              style={{ width: `${(count / max) * 100}%` }}
              role="presentation"
            />
          </div>
          <span className="text-fg-gray-muted w-4 text-end">{count}</span>
        </div>
      ))}
    </div>
  );
};

const ReviewCard: React.FC<{ review: Review }> = ({ review }) => {
  const { t } = useTranslation();
  const [replyOpen, setReplyOpen] = useState(false);

  return (
    <article className="border border-line-gray-700/80 rounded-xl p-4 bg-surf-gray-800/30 space-y-3">
      {/* Author row */}
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          {review.authorAvatar ? (
            <img
              src={review.authorAvatar}
              alt=""
              aria-hidden="true"
              loading="lazy"
              className="w-9 h-9 rounded-full object-cover flex-shrink-0 bg-surf-gray-700"
            />
          ) : (
            <div
              className="w-9 h-9 rounded-full bg-surf-gray-700 flex items-center justify-center flex-shrink-0"
              aria-hidden="true"
            >
              <span className="text-fg-gray-muted text-sm font-semibold">
                {review.authorName[0]}
              </span>
            </div>
          )}
          <div>
            <div className="flex items-center gap-1.5">
              <p className="text-sm font-medium text-fg-white">{review.authorName}</p>
              {review.verified && (
                <CheckCircle2
                  className="w-3.5 h-3.5 text-fg-emerald-muted"
                  aria-label={t('helperProfile.reviews.verifiedPurchase')}
                />
              )}
            </div>
            <p className="text-xs text-fg-gray-muted">{formatReviewDate(review.date)}</p>
          </div>
        </div>
        <StarRating rating={review.rating} size="sm" />
      </header>

      {/* Service used */}
      <p className="text-xs text-fg-brand-muted font-medium">{review.serviceUsed}</p>

      {/* Review body */}
      <p className="text-sm text-fg-gray leading-relaxed">{review.content}</p>

      {/* Helpful */}
      <footer className="flex items-center justify-between pt-1">
        <span
          className="inline-flex items-center gap-1.5 text-xs text-fg-gray-muted transition-colors"
          aria-label={t('helperProfile.reviews.foundHelpful', { count: review.helpfulCount })}
        >
          <ThumbsUp className="w-3.5 h-3.5" aria-hidden="true" />
          {t('helperProfile.reviews.foundHelpful', { count: review.helpfulCount })}
        </span>

        {review.helperReply && (
          <button
            onClick={() => setReplyOpen((p) => !p)}
            className="inline-flex items-center gap-1 text-xs text-fg-brand-muted hover:text-fg-brand transition-colors"
            aria-expanded={replyOpen}
            aria-controls={`reply-${review.id}`} data-track="ui.2509da2f14.1"
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            {t('helperProfile.reviews.helperReplied')}
            {replyOpen ? (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            )}
          </button>
        )}
      </footer>

      {/* Helper reply */}
      {review.helperReply && replyOpen && (
        <div
          id={`reply-${review.id}`}
          className="mt-1 ps-3 border-s-2 border-brand-500/50 space-y-1"
        >
          <p className="text-xs font-semibold text-fg-brand-muted">{t('helperProfile.reviews.responseFromHelper')}</p>
          <p className="text-xs text-fg-gray-muted leading-relaxed">{review.helperReply.content}</p>
          <p className="text-xs text-fg-gray">{formatReviewDate(review.helperReply.date)}</p>
        </div>
      )}
    </article>
  );
};

const ReviewsSection: React.FC<ReviewsSectionProps> = ({
  reviews,
  overallRating,
  totalCount,
  bare = false,
}) => {
  const { t } = useTranslation();
  const [showAll, setShowAll] = useState(false);
  const displayed = showAll ? reviews : reviews.slice(0, INITIAL_DISPLAY);
  const hasReviews = totalCount > 0 && reviews.length > 0;

  return (
    <SectionCard
      bare={bare}
      id="reviews"
      title={t('helperProfile.reviews.title')}
      subtitle={t('helperProfile.reviews.verifiedReviews', { count: totalCount })}
    >
      {!hasReviews ? (
        <div className="mb-6 p-5 bg-surf-gray-800/40 rounded-xl border border-line-gray-700/80 flex items-start gap-4">
          <div className="w-11 h-11 rounded-full bg-surf-gray-900 border border-line-gray-700 flex items-center justify-center flex-shrink-0">
            <MessageSquare className="w-5 h-5 text-fg-brand-muted" aria-hidden="true" />
          </div>
          <div>
            <p className="text-sm font-semibold text-fg-white">
              {t('helperProfile.reviews.noVerifiedYet')}
            </p>
            <p className="text-sm text-fg-gray-muted leading-relaxed mt-1">
              {t('helperProfile.reviews.noVerifiedYetSub')}
            </p>
          </div>
        </div>
      ) : (
      <div className="flex flex-col sm:flex-row gap-6 mb-6 p-4 bg-surf-gray-800/40 rounded-xl border border-line-gray-700/80">
        <div className="flex flex-col items-center justify-center sm:border-e border-line-gray-700 sm:pe-6 sm:min-w-[96px]">
          <p className="text-5xl font-bold text-fg-white">{overallRating.toFixed(1)}</p>
          <StarRating rating={overallRating} size="md" className="mt-1" />
          <p className="text-xs text-fg-gray-muted mt-1">{t('helperProfile.reviews.reviewCount', { count: totalCount })}</p>
        </div>
        <div className="flex-1">
          <RatingDistribution reviews={reviews} />
        </div>
      </div>
      )}

      {/* Review cards */}
      {hasReviews && <div className="space-y-4">
        {displayed.map((review) => (
          <ReviewCard key={review.id} review={review} />
        ))}
      </div>}

      {hasReviews && reviews.length > INITIAL_DISPLAY && (
        <button
          onClick={() => setShowAll((p) => !p)}
          className="mt-4 w-full py-2.5 rounded-xl border border-line-gray-700 text-sm text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white transition-colors flex items-center justify-center gap-2"
          aria-expanded={showAll} data-track="ui.2509da2f14.2"
        >
          {showAll ? (
            <>{t('helperProfile.reviews.showFewer')} <ChevronUp className="w-4 h-4" aria-hidden="true" /></>
          ) : (
            <>{t('helperProfile.reviews.showAll', { count: totalCount })} <ChevronDown className="w-4 h-4" aria-hidden="true" /></>
          )}
        </button>
      )}
    </SectionCard>
  );
};

export default ReviewsSection;
