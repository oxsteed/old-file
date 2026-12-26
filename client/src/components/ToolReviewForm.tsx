import React, { useState,useRef,useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { toolRentalsApi } from '../api/toolRentals';
import toast from 'react-hot-toast';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../api/authSessionEpoch';

interface ToolReviewFormProps {
  toolId: number;
  onSubmitted: () => void;
}

const ToolReviewForm: React.FC<ToolReviewFormProps> = ({ toolId, onSubmitted }) => {
  const { t } = useTranslation();
  const [rating, setRating] = useState(5);
  const [reviewText, setReviewText] = useState('');
  const [loading, setLoading] = useState(false);
  const lock=useRef(false),active=useRef(true);
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();if(lock.current)return;lock.current=true;const epoch=currentAuthEpoch();
    setLoading(true);
    try {
      await toolRentalsApi.submitReview(toolId, rating, reviewText);
      if(!active.current||!isCurrentAuthEpoch(epoch))return;
      toast.success(t('toolRentals.reviewSubmitted'));
      setRating(5);
      setReviewText('');
      onSubmitted();
    } catch (err) {
      if(active.current&&isCurrentAuthEpoch(epoch))toast.error(t('errors.generic'));
    } finally {
      lock.current=false;if(active.current&&isCurrentAuthEpoch(epoch))setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="tool-review-form" data-track="ui.2f0fd9fb63.1">
      <div className="tool-review-form-group">
        <label>{t('toolRentals.rating')}</label>
        <div className="tool-review-rating-selector">
          {Array.from({ length: 5 }).map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={t('toolRentalsDir.reviewStars',{count:i+1})} aria-pressed={rating===i+1} onClick={() => setRating(i + 1)}
              className="tool-review-star-btn" data-track="ui.2f0fd9fb63.2"
            >
              <Star className={`w-6 h-6 ${i < rating ? 'fill-yellow-400 text-fg-yellow-muted' : 'text-fg-gray'}`} />
            </button>
          ))}
        </div>
      </div>

      <div className="tool-review-form-group">
        <label htmlFor="review-text">{t('toolRentals.yourReview')}</label>
        <textarea
          id="review-text"
          value={reviewText}
          onChange={(e) => setReviewText(e.target.value)}
          placeholder={t('toolRentals.yourReview')}
          maxLength={500}
          rows={4}
        />
        <small>{reviewText.length}/500</small>
      </div>

      <button type="submit" disabled={loading} className="tool-review-submit-btn" data-track="ui.2f0fd9fb63.3">
        {loading ? t('common.sending') : t('common.submit')}
      </button>
    </form>
  );
};

export default ToolReviewForm;
