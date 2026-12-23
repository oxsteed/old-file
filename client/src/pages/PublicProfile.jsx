import { useState, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { useAuth } from '../context/AuthContext';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

export default function PublicProfile() {
  const { id } = useParams();
  const { t } = useTranslation();
  const { user } = useAuth();
  const [profile, setProfile] = useState(null);
  const [reviews, setReviews] = useState([]);
  const [badges, setBadges] = useState([]);
  const [loading, setLoading] = useState(true);
  const [oxsteedId, setOxsteedId] = useState(null);
  const [identityVerified, setIdentityVerified] = useState(false);
  const [copied, setCopied] = useState(false);

  const isOwnProfile = user && profile && String(user.id) === String(profile.id || id);

  useEffect(() => {
    const load = async () => {
      try {
        const [profileRes, reviewsRes, badgesRes] = await Promise.all([
                                    api.get(`/users/${id}/profile`),
          api.get(`/reviews/users/${id}`),
          api.get(`/verification/badges/${id}`),
        ]);
        setProfile(profileRes.data);
        setReviews(reviewsRes.data.reviews || []);
        setBadges(badgesRes.data.badges || []);
      } catch (err) {
        console.error('Failed to load profile', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id]);

  useEffect(() => {
    if (!isOwnProfile) return;
    api.get('/entities/me')
      .then((res) => {
        setOxsteedId(res.data?.public_id || null);
        setIdentityVerified(res.data?.identity_verified === true);
      })
      .catch(() => { setOxsteedId(null); setIdentityVerified(false); });
  }, [isOwnProfile]);

  const copyId = async () => {
    if (!oxsteedId) return;
    try {
      await navigator.clipboard.writeText(oxsteedId);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = oxsteedId;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (loading) return <div className="min-h-screen bg-surf-gray-950 flex items-center justify-center"><p className="text-fg-gray-muted">{t('publicProfile.loading')}</p></div>;
  if (!profile) return <div className="min-h-screen bg-surf-gray-950 flex items-center justify-center"><p className="text-fg-gray-muted">{t('publicProfile.notFound')}</p></div>;

  const avgRating = reviews.length
    ? (reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length).toFixed(1)
    : t('publicProfile.noRatings');

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white">
      <Navbar />
      <div className="max-w-4xl mx-auto px-4 py-12">
        {/* Profile Header */}
        <div className="bg-surf-gray-900 rounded-xl p-8 border border-line-gray-800">
          <div className="flex items-start gap-6">
            <div className="w-24 h-24 rounded-full bg-orange-600 flex items-center justify-center text-3xl font-bold">
              {profile.first_name?.[0]}{profile.last_name?.[0]}
            </div>
            <div className="flex-1">
              <h1 className="text-2xl font-bold">{profile.first_name} {profile.last_name?.[0]}.</h1>
              {/* Review P1-212: this legacy page links to the canonical profile (booking, chat, pricing). */}
              <Link to={`/helpers/${profile.id || id}`} className="inline-block mt-2 text-sm font-semibold text-fg-orange-muted hover:text-fg-orange underline underline-offset-2">
                {t('publicProfile.viewFullProfile')}
              </Link>
              <p className="text-fg-gray-muted mt-1">
                {(profile.city && profile.state)
                  ? `${profile.city}, ${profile.state}`
                  : (profile.zip_code || profile.zipcode || t('publicProfile.locationUnavailable'))}
                {' '}&middot; {t('publicProfile.memberSince', { year: profile.created_at ? new Date(profile.created_at).getFullYear() : new Date().getFullYear() })}
              </p>
              <div className="flex gap-2 mt-3 flex-wrap">
                {badges.map((b, i) => (
                  <span key={i} className="px-3 py-1 bg-orange-500/12 text-fg-orange-muted rounded-full text-sm border border-orange-800">
                    {b.label}
                  </span>
                ))}
              </div>
              <div className="mt-4 flex items-center gap-4">
                <span className="text-fg-yellow-muted text-lg">{avgRating} ★</span>
                <span className="text-fg-gray-muted">
                  {t('publicProfile.reviewCount', { count: reviews.length })}
                </span>
                {profile.jobs_completed > 0 && (
                  <span className="text-fg-gray-muted">
                    {t('publicProfile.jobsDone', { count: profile.jobs_completed })}
                  </span>
                )}
              </div>
              {isOwnProfile && oxsteedId && (
                <div className="mt-4 flex items-center gap-3 flex-wrap">
                  <span className="text-fg-gray-muted text-sm">{t('publicProfile.oxsteedId', 'OxSteed ID')}</span>
                  <code className="px-2 py-1 bg-surf-gray-800 rounded text-sm text-fg-gray-strong font-mono">{oxsteedId}</code>
                  {identityVerified ? (
                    <span className="px-3 py-1 text-sm rounded-full bg-surf-emerald-900 text-fg-emerald-strong border border-emerald-700">
                      {t('publicProfile.identityVerified', 'Identity verified')}
                    </span>
                  ) : (
                    <Link
                      to="/verify-identity"
                      className="px-3 py-1 text-sm rounded-full border border-line-gray-700 text-fg-gray hover:border-gray-500"
                    >
                      {t('publicProfile.verifyIdentity', 'Verify identity')}
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={copyId}
                    className="px-3 py-1 text-sm rounded-full border border-line-gray-700 text-fg-gray hover:border-gray-500"
                    title={t('publicProfile.oxsteedIdHint', 'Your permanent account ID. Share it with support if you ever need help.')} data-track="ui.74fed0f7c4.1"
                  >
                    {copied ? t('publicProfile.copied', 'Copied') : t('publicProfile.copy', 'Copy')}
                  </button>
                </div>
              )}
            </div>
          </div>
          {profile.bio && <p className="mt-6 text-fg-gray">{profile.bio}</p>}
          {profile.skills?.length > 0 && (
            <div className="mt-4 flex gap-2 flex-wrap">
              {profile.skills.map((s, i) => (
                <span key={i} className="px-3 py-1 bg-surf-gray-800 rounded-full text-sm text-fg-gray">{s}</span>
              ))}
            </div>
          )}
        </div>

        {/* Reviews */}
        <div className="mt-8">
          <h2 className="text-xl font-semibold mb-4">{t('publicProfile.reviews')}</h2>
          {reviews.length === 0 ? (
            <p className="text-fg-gray-muted">{t('publicProfile.noReviews')}</p>
          ) : (
            <div className="space-y-4">
              {reviews.map((r) => (
                <div key={r.id} className="bg-surf-gray-900 rounded-lg p-5 border border-line-gray-800">
                  <div className="flex justify-between items-start">
                    <div>
                      <span className="text-fg-yellow-muted">{r.rating} ★</span>
                      <span className="text-fg-gray-muted ml-2 text-sm">{new Date(r.created_at).toLocaleDateString()}</span>
                    </div>
                  </div>
                  {r.comment && <p className="mt-2 text-fg-gray">{r.comment}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <Footer />
    </div>
  );
}
