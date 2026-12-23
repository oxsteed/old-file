import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Star, Flag } from 'lucide-react';
import toast from 'react-hot-toast';
import { getBusinessReviews, deleteReview } from '../api/businessReviews';
import ReviewReportModal from './ReviewReportModal';

export default function ReviewsList({ businessId, maxReviews = 10 }) {
  const { t } = useTranslation();
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [sortBy, setSortBy] = useState('recent');
  const [pagination, setPagination] = useState({});
  const [stats, setStats] = useState(null);
  // Review P2-8-F18: in-app report path for business reviews.
  const [reportReviewId, setReportReviewId] = useState(null);

  useEffect(() => {
    loadReviews();
  }, [page, sortBy]);

  const loadReviews = async () => {
    setLoading(true);
    try {
      const data = await getBusinessReviews(businessId, { page, limit: maxReviews, sortBy });
      setReviews(data.reviews || []);
      setPagination(data.pagination || {});
      setStats(data.stats || null);
    } catch (err) {
      toast.error(t('reviews.errorLoadReviews'));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteReview = async (reviewId) => {
    if (!window.confirm(t('reviews.confirmDelete'))) return;
    try {
      await deleteReview(reviewId);
      toast.success(t('reviews.successDeleted'));
      await loadReviews();
    } catch (err) {
      toast.error(t('reviews.errorDelete'));
    }
  };

  const StarRating = ({ rating }) => (
    <div className="flex gap-1">
      {[1, 2, 3, 4, 5].map(star => (
        <span
          key={star}
          className={`text-sm ${rating >= star ? 'text-fg-yellow-muted' : 'text-fg-gray'}`}
        >
          ★
        </span>
      ))}
    </div>
  );

  const RatingDistribution = ({ distribution }) => {
    const total = Object.values(distribution).reduce((a, b) => a + b, 0) || 1;
    return (
      <div className="space-y-1">
        {[5, 4, 3, 2, 1].map(stars => {
          const count = distribution[`${stars}_star`] || 0;
          const percent = Math.round((count / total) * 100);
          return (
            <div key={stars} className="flex items-center gap-2">
              <span className="text-xs text-fg-gray-muted w-8">{stars}★</span>
              <div className="flex-1 h-1 bg-surf-gray-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-yellow-500"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <span className="text-xs text-fg-gray-muted w-6 text-end">{count}</span>
            </div>
          );
        })}
      </div>
    );
  };

  if (loading && reviews.length === 0) {
    return <p className="text-fg-gray-muted text-center py-8">{t('common.loading')}</p>;
  }

  if (reviews.length === 0) {
    return (
      <div className="bg-surf-gray-900/50 border border-line-gray-800 rounded-lg p-8 text-center">
        <div className="flex justify-center mb-4">
          <div className="w-14 h-14 rounded-full bg-yellow-500/10 flex items-center justify-center">
            <Star size={26} className="text-fg-yellow-muted" aria-hidden="true" />
          </div>
        </div>
        <h3 className="text-lg font-semibold text-fg-white mb-2">{t('reviews.emptyTitle')}</h3>
        <p className="text-fg-gray-muted mb-6">{t('reviews.emptyCopy')}</p>
        <Link
          to={`/book/business/${businessId}`}
          className="inline-block px-5 py-2.5 bg-solid-brand hover:bg-solid-brand-hover text-on-solid rounded-lg text-sm font-medium transition-colors"
        >
          {t('reviews.bookToReview')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stats Summary */}
      {stats && (
        <div className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-6">
          <div className="grid grid-cols-2 gap-4 mb-4">
            <div>
              <div className="text-sm text-fg-gray-muted">{t('reviews.averageRating')}</div>
              <div className="flex items-center gap-2">
                <span className="text-3xl font-bold text-fg-white">{stats.avg_rating}</span>
                <div className="flex gap-0.5">
                  {[1, 2, 3, 4, 5].map(star => (
                    <span
                      key={star}
                      className={`text-lg ${stats.avg_rating >= star ? 'text-fg-yellow-muted' : 'text-fg-gray'}`}
                    >
                      ★
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <div className="text-sm text-fg-gray-muted">{t('reviews.totalReviews')}</div>
              <div className="text-3xl font-bold text-fg-white">{stats.total_reviews}</div>
            </div>
          </div>
          <div className="border-t border-line-gray-800 pt-4">
            <RatingDistribution distribution={stats.distribution} />
          </div>
        </div>
      )}

      {/* Sort Controls */}
      <div className="flex gap-2">
        <select
          value={sortBy}
          onChange={e => {
            setSortBy(e.target.value);
            setPage(1);
          }}
          className="px-3 py-2 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-sm text-fg-white focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="recent">{t('reviews.sortRecent')}</option>
          <option value="rating-high">{t('reviews.sortHighestRated')}</option>
          <option value="rating-low">{t('reviews.sortLowestRated')}</option>
        </select>
      </div>

      {/* Reviews List */}
      <div className="space-y-4">
        {reviews.map(review => (
          <div key={review.id} className="bg-surf-gray-900 border border-line-gray-800 rounded-lg p-4">
            {/* Header */}
            <div className="flex items-start justify-between mb-3">
              <div>
                <div className="font-semibold text-fg-white">
                  {review.first_name} {review.last_name}
                </div>
                <div className="text-xs text-fg-gray-muted">
                  {new Date(review.created_at).toLocaleDateString()}
                </div>
              </div>
              <StarRating rating={review.rating} />
            </div>

            {/* Testimonial */}
            <p className="text-fg-gray text-sm mb-3">{review.testimonial}</p>

            {/* Response */}
            {review.response && (
              <div className="bg-surf-gray-800/50 border border-line-gray-700 rounded-lg p-3 mb-3">
                <div className="text-xs font-medium text-fg-brand-muted mb-1">{t('reviews.businessResponse')}</div>
                <p className="text-sm text-fg-gray">{review.response}</p>
              </div>
            )}

            {/* Report (P2-8-F18) */}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setReportReviewId(review.id)}
                className="inline-flex items-center gap-1 text-xs text-fg-gray-muted hover:text-fg-red-muted transition-colors"
              >
                <Flag size={12} />
                {t('reviewReport.report')}
              </button>
            </div>
          </div>
        ))}
      </div>

      <ReviewReportModal
        reviewId={reportReviewId}
        reviewType="business"
        isOpen={reportReviewId !== null}
        onClose={() => setReportReviewId(null)}
      />

      {/* Pagination */}
      {pagination.total > maxReviews && (
        <div className="flex justify-center items-center gap-2 pt-4">
          <button
            onClick={() => setPage(Math.max(1, page - 1))}
            disabled={page === 1}
            className="px-3 py-1 bg-surf-gray-800 hover:bg-surf-gray-700 disabled:bg-surf-gray-900 disabled:text-fg-gray text-fg-gray rounded text-sm transition-colors"
          >
            {t('common.previous')}
          </button>
          <span className="text-sm text-fg-gray-muted">
            {page} / {Math.ceil(pagination.total / pagination.limit)}
          </span>
          <button
            onClick={() => setPage(page + 1)}
            disabled={page >= Math.ceil(pagination.total / pagination.limit)}
            className="px-3 py-1 bg-surf-gray-800 hover:bg-surf-gray-700 disabled:bg-surf-gray-900 disabled:text-fg-gray text-fg-gray rounded text-sm transition-colors"
          >
            {t('common.next')}
          </button>
        </div>
      )}
    </div>
  );
}
