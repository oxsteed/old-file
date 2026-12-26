import React, { useState, useEffect,useRef,useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { toolRentalsApi } from '../api/toolRentals';
import ToolReviewForm from './ToolReviewForm';
import './ToolReviewsList.css';
import useAuth from '../hooks/useAuth';
import {Link} from 'react-router-dom';

interface Review {
  id: number;
  rating: number;
  review_text?: string;
  reviewer_name?: string;
  first_name?: string;
  last_name?: string;
  avatar_url?: string;
  created_at: string;
}

interface ToolReviewsListProps {
  toolId: number;
  avgRating?: number;
  reviewCount?: number;
}

const ToolReviewsList: React.FC<ToolReviewsListProps> = ({ toolId, avgRating = 0, reviewCount = 0 }) => {
  const { t } = useTranslation();
  const [reviews, setReviews] = useState<Review[]>([]);
  const {user}=useAuth();
  const [loading, setLoading] = useState(true);
  const [error,setError]=useState(false);
  const sequence=useRef(0);
  const [showForm, setShowForm] = useState(false);

  const loadReviews=useCallback(async()=>{
    const token=++sequence.current;setReviews([]);setLoading(true);setError(false);
    try{const data=await toolRentalsApi.getToolReviews(toolId);if(token!==sequence.current)return;if(!Array.isArray(data))throw Error('Invalid review response');setReviews(data);}
    catch{if(token===sequence.current)setError(true);}
    finally{if(token===sequence.current)setLoading(false);}
  },[toolId]);
  useEffect(()=>{setShowForm(false);void loadReviews();return()=>{sequence.current++;};},[loadReviews,user?.id]);

  const handleReviewSubmitted = () => {
    setShowForm(false);
    loadReviews();
  };

  return (
    <div className="tool-reviews-list">
      <div className="tool-reviews-header">
        <h3>{t('toolRentals.reviews')}</h3>
        {avgRating > 0 && (
          <div className="tool-reviews-summary">
            <div className="tool-reviews-rating">
              <Star className="w-4 h-4 fill-yellow-400 text-fg-yellow-muted" />
              <span>{avgRating.toFixed(1)}</span>
              <span className="text-muted">({reviewCount})</span>
            </div>
          </div>
        )}
      </div>

      {!user?.id?<Link to={'/login?next='+encodeURIComponent('/tool-rentals/'+toolId)} className="tool-reviews-button">{t('toolRentalsDir.signInReview')}</Link>:<button
        onClick={() => setShowForm(!showForm)}
        className="tool-reviews-button" data-track="ui.0947142a1e.1"
      >
        {t('toolRentals.leaveReview')}
      </button>}

      {showForm && (
        <ToolReviewForm toolId={toolId} onSubmitted={handleReviewSubmitted} />
      )}

      {loading ? (
        <p>{t('common.loading')}</p>
      ) : error?<p role="alert">{t('toolRentalsDir.loadError')} <button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={loadReviews} data-track="ui.0947142a1e.2">{t('common.retry')}</button></p> : reviews.length > 0 ? (
        <div className="tool-reviews-items">
          {reviews.map((review) => {
            const reviewerName = review.reviewer_name || review.first_name || 'Anonymous';
            const reviewerInitials = reviewerName
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((part) => part[0])
              .join('');
            return (
            <div key={review.id} className="tool-review-item">
              <div className="tool-review-header">
                <div className="tool-review-rater">
                  {review.avatar_url ? (
                    <img src={review.avatar_url} alt={reviewerName} className="tool-review-avatar" />
                  ) : (
                    <div className="tool-review-avatar-placeholder">
                      {reviewerInitials}
                    </div>
                  )}
                  <span className="tool-review-name">{reviewerName}</span>
                </div>
                <div className="tool-review-rating-stars">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star
                      key={i}
                      className={`w-4 h-4 ${i < review.rating ? 'fill-yellow-400 text-fg-yellow-muted' : 'text-fg-gray'}`}
                    />
                  ))}
                </div>
              </div>
              {review.review_text && <p className="tool-review-text">{review.review_text}</p>}
              <small className="tool-review-date">{new Date(review.created_at).toLocaleDateString()}</small>
            </div>
            );
          })}
        </div>
      ) : (
        <p className="text-muted">{t('toolRentals.noResults')}</p>
      )}
    </div>
  );
};

export default React.memo(ToolReviewsList);
