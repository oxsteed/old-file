import { useEffect, useState }  from 'react';
import { Star, ChevronDown, Flag }    from 'lucide-react';
import { formatDistanceToNow }  from 'date-fns';
import { useTranslation }       from 'react-i18next';
import api                      from '../../api/axios';
import ReviewReportModal          from '../ReviewReportModal';

export default function ReviewsList({ userId }) {
  const { t } = useTranslation();
  const [reviews, setReviews]  = useState([]);
  const [stats,   setStats]    = useState(null);
  const [page,    setPage]     = useState(1);
  const [hasMore, setHasMore]  = useState(true);
  const [loading, setLoading]  = useState(true);
  // UI gaps item 8: a failed stats fetch must render an error with a
  // retry, not the blank tab the old `if (!stats) return null` produced.
  const [loadFailed, setLoadFailed] = useState(false);

  const fetchReviews = async (reset = false) => {
    setLoading(true);
    try {
      const { data } = await api.get(`/reviews/users/${userId}`, {
        params: { page: reset ? 1 : page, limit: 10 }
      });
      if (reset) {
        setReviews(data.reviews);
        setPage(2);
      } else {
        setReviews(prev => [...prev, ...data.reviews]);
        setPage(p => p + 1);
      }
      setStats(data.stats);
      setHasMore(data.reviews.length === 10);
      setLoadFailed(false);
    } catch (err) {
      console.error(err);
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchReviews(true); }, [userId]);

  if (!stats) {
    if (loading) return null;
    if (loadFailed) {
      return (
        <div role="alert" className="text-center py-10">
          <p className="text-sm text-fg-gray-muted mb-4">{t('jobDetail.reviewsLoadFailed')}</p>
          <button
            type="button"
            onClick={() => fetchReviews(true)}
            className="px-5 py-2.5 border border-gray-200 text-fg-gray text-sm font-medium rounded-xl hover:bg-gray-50 transition" data-track="ui.bb48ed4fdc.3"
          >
            {t('common.retry')}
          </button>
        </div>
      );
    }
    return null;
  }

  const totalReviews = parseInt(stats.total_reviews || 0);
  const avgRating    = parseFloat(stats.average_rating || 0);

  return (
    <div className="space-y-6">
      {/* Stats summary */}
      {totalReviews > 0 && (
        <div className="bg-gray-50 rounded-2xl p-5 flex gap-6
                        items-center flex-wrap">
          {/* Average */}
          <div className="text-center">
            <p className="text-4xl font-extrabold text-gray-900">
              {avgRating.toFixed(1)}
            </p>
            <div className="flex justify-center gap-0.5 mt-1">
              {[1,2,3,4,5].map(s => (
                <Star
                  key={s}
                  size={14}
                  className={s <= Math.round(avgRating)
                    ? 'fill-yellow-400 text-fg-yellow-muted'
                    : 'text-fg-gray'
                  }
                />
              ))}
            </div>
            <p className="text-xs text-fg-gray-muted mt-1">
              {t('jobDetail.reviewCount', { count: totalReviews })}
            </p>
          </div>

          {/* Breakdown bars */}
          <div className="flex-1 min-w-48 space-y-1.5">
            {[5,4,3,2,1].map(star => {
              const count = parseInt(stats[`${['one','two','three',
                'four','five'][star-1]}_star`] || 0);
              const pct   = totalReviews > 0
                ? (count / totalReviews) * 100 : 0;
              return (
                <div key={star}
                     className="flex items-center gap-2 text-xs">
                  <span className="text-fg-gray-muted w-6 text-end shrink-0">
                    {star}
                  </span>
                  <Star size={10}
                        className="fill-yellow-400 text-fg-yellow-muted shrink-0" />
                  <div className="flex-1 bg-gray-200 rounded-full h-1.5">
                    <div
                      className="bg-yellow-400 h-1.5 rounded-full
                                 transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-fg-gray-muted w-6 shrink-0">{count}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Review cards */}
      {reviews.length === 0 && !loading ? (
        <div className="text-center py-10 text-fg-gray-muted">
          <Star size={32} className="mx-auto mb-3 opacity-30" />
          <p className="text-sm">{t('jobDetail.noReviews')}</p>
        </div>
      ) : (
        <div className="space-y-4">
          {reviews.map(review => (
            <ReviewCard key={review.id} review={review} />
          ))}
        </div>
            )}

      {/* Load more */}
      {hasMore && !loading && (
        <button
          onClick={() => fetchReviews(false)}
          className="w-full py-3 border border-gray-200 text-fg-gray-muted
                     text-sm font-medium rounded-xl hover:bg-gray-50
                     transition flex items-center justify-center gap-2" data-track="ui.bb48ed4fdc.1"
        >
          <ChevronDown size={16} />
          {t('jobDetail.loadMoreReviews')}
        </button>
      )}

      {loading && (
        <div className="text-center py-6 text-fg-gray-muted text-sm">
          {t('common.loading')}
        </div>
      )}
    </div>
  );
}

function ReviewCard({ review }) {
  const { t } = useTranslation();
  const [showResponse, setShowResponse] = useState(false);
  // Review P2-8-F18: in-app report path for job reviews.
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-5">
      {/* Reviewer info + rating */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="flex items-center gap-3">
          <img
            src={review.reviewer_avatar || '/default-avatar.png'}
            alt=""
            loading="lazy"
            className="w-9 h-9 rounded-full object-cover
                       border border-gray-200"
          />
          <div>
            <p className="font-medium text-gray-800 text-sm">
              {review.reviewer_name}
            </p>
            <p className="text-xs text-fg-gray-muted">
              {formatDistanceToNow(
                new Date(review.created_at), { addSuffix: true }
              )}
            </p>
          </div>
        </div>

        {/* Stars */}
        <div className="flex gap-0.5 shrink-0">
          {[1,2,3,4,5].map(s => (
            <Star
              key={s}
              size={14}
              className={s <= review.rating
                ? 'fill-yellow-400 text-fg-yellow-muted'
                : 'text-fg-gray-strong'
              }
            />
          ))}
        </div>
      </div>

      {/* Title */}
      {review.title && (
        <p className="font-semibold text-gray-800 text-sm mb-1">
          {review.title}
        </p>
      )}

      {/* Body */}
      {review.body && (
        <p className="text-sm text-fg-gray leading-relaxed">
          {review.body}
        </p>
      )}

      {/* Job reference */}
      <p className="text-xs text-fg-gray-muted mt-2">
        {t('jobDetail.jobLabel', { title: review.job_title })}
      </p>

      {/* Response from reviewee */}
      {review.response && (
        <div className="mt-3 bg-orange-50 border border-line-orange-100
                        rounded-lg p-3">
          <p className="text-xs font-semibold text-orange-700 mb-1">
            {t('jobDetail.responseFromOwner')}
          </p>
          <p className="text-sm text-gray-700 leading-relaxed">
            {review.response}
          </p>
          <p className="text-xs text-fg-gray-muted mt-1">
            {formatDistanceToNow(
              new Date(review.responded_at), { addSuffix: true }
            )}
          </p>
        </div>
      )}

      {/* Report (P2-8-F18) */}
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          onClick={() => setReportOpen(true)}
          className="inline-flex items-center gap-1 text-xs text-fg-gray-muted hover:text-fg-red-muted transition-colors" data-track="ui.bb48ed4fdc.2"
        >
          <Flag size={12} />
          {t('reviewReport.report')}
        </button>
      </div>
      <ReviewReportModal
        reviewId={review.id}
        reviewType="job"
        isOpen={reportOpen}
        onClose={() => setReportOpen(false)}
      />
    </div>
  );
}
