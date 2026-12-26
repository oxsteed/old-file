import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Star } from 'lucide-react';
import axios from '../api/axios';
import PageMeta from '../components/PageMeta';
import '../styles/ConsultingExperience.css';
import './ConsultantWorkspace.css';

export default function ConsultingFeedbackPage() {
  const { sessionId, token } = useParams();
  // A token identifies a specific feedback form. A route switch cannot carry
  // either a draft or a successful response into another session.
  return <FeedbackForm key={JSON.stringify([sessionId, token])} sessionId={sessionId} token={token} />;
}
function FeedbackForm({ sessionId, token }) {
  const { t } = useTranslation();
  const tx = (key, options) => t('consultingFeedbackPage.' + key, options);
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(true), lock = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const validLink = Boolean(sessionId && /^[a-f0-9]{64}$/i.test(token || ''));

  async function handleSubmit(e) {
    e.preventDefault();
    if (!validLink || lock.current || submitted || rating < 1 || rating > 5) return;
    lock.current = true;
    setLoading(true);
    setError('');
    try {
      await axios.post(`/consulting/feedback/${encodeURIComponent(sessionId)}/${encodeURIComponent(token)}`, {
        rating, feedbackText: feedback, name, email,
      });
      if (active.current) setSubmitted(true);
    } catch (err) {
      if (active.current) setError(err.response?.status === 404 || err.response?.status === 409 ? 'invalid' : 'error');
    } finally {
      lock.current = false;
      if (active.current) setLoading(false);
    }
  }

  return <main className="consulting-experience co-feedback">
    <PageMeta title={tx(submitted ? 'submittedMeta' : 'meta')} />
    <section className="co-card co-feedback-card">
      {submitted ? (
        <div className="co-feedback-success" role="status">
          <CheckCircle2 size={48} aria-hidden="true" />
          <h1>{tx('thankYou')}</h1>
          <p className="co-muted">{tx('thanksBody')}</p>
        </div>
      ) : !validLink ? (
        <div role="alert" className="co-state"><h1>{tx('invalid')}</h1></div>
      ) : <>
        <header className="co-feedback-heading">
          <p className="co-kicker">{tx('eyebrow')}</p><h1>{tx('heading')}</h1><p className="co-muted">{tx('intro')}</p>
        </header>
        <form onSubmit={handleSubmit} className="co-stack" data-track="ui.1b4d9a13c9.1">
          <fieldset disabled={loading} className="co-rating-field">
            <legend>{tx('ratingLabel')}</legend>
            <div className="co-rating-buttons">
              {[1, 2, 3, 4, 5].map(star => (
                <button key={star} type="button" onClick={() => setRating(star)}
                  className={star <= rating ? 'is-selected' : ''} aria-label={tx('ratingChoice', { count: star })}
                  aria-pressed={star === rating} data-track="ui.1b4d9a13c9.2">
                  <Star aria-hidden="true" size={28} fill={star <= rating ? 'currentColor' : 'none'}/>
                  <span>{star}</span>
                </button>
              ))}
            </div>
            <p className="co-muted co-rating-value" aria-live="polite">{rating ? tx('rating.' + rating) : tx('selectRating')}</p>
          </fieldset>
          <div><label htmlFor="co-feedback-comment">{tx('comments')}</label>
            <textarea id="co-feedback-comment" className="co-input" value={feedback} disabled={loading} onChange={e => setFeedback(e.target.value)} placeholder={tx('placeholder')} maxLength={1000} rows={5} />
            <p className="co-muted co-feedback-count">{feedback.length}/1000</p>
          </div>
          <div className="co-feedback-fields">
            <div><label htmlFor="co-feedback-name">{tx('name')}</label><input id="co-feedback-name" className="co-input" value={name} disabled={loading} onChange={e => setName(e.target.value)} autoComplete="name" /></div>
            <div><label htmlFor="co-feedback-email">{tx('email')}</label><input id="co-feedback-email" className="co-input" type="email" value={email} disabled={loading} onChange={e => setEmail(e.target.value)} autoComplete="email" /></div>
          </div>
          <p className="co-muted">{tx('privacy')}</p>
          {error && <p role="alert" className="co-feedback-error">{tx(error)}</p>}
          <button type="submit" className="co-primary" disabled={loading || rating === 0} data-track="ui.1b4d9a13c9.3">{tx(loading ? 'submitting' : 'submit')}</button>
        </form>
      </>}
    </section>
  </main>;
}
