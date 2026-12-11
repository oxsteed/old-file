import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EyeOff } from 'lucide-react';
import api from '../api/axios';
import './ProfileVisibilityAppealSection.css';

// G18-B4 (D-1954): owner-facing profile visibility hold + appeal filing.
// Lazy-loaded from EnforcementPolicyPage so it stays out of the startup
// bundle. Renders nothing when the signed-in user has no held profile and
// no appeal history. Theme follows the CSS variables, so light and dark
// both work; layout wraps on narrow screens.
export default function ProfileVisibilityAppealSection() {
  const { t } = useTranslation();
  const [profiles, setProfiles] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [openKey, setOpenKey] = useState(null);
  const [submittingKey, setSubmittingKey] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/profile-visibility/my-profiles');
      setProfiles(data.profiles || []);
    } catch {
      setProfiles([]);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (!profiles || profiles.length === 0) return null;

  const submit = async (profile) => {
    const key = `${profile.profile_type}:${profile.profile_id}`;
    const message = (drafts[key] || '').trim();
    setError(null);
    setNotice(null);
    if (message.length < 10) {
      setError(t('profileVisibilityAppeal.messageTooShort'));
      return;
    }
    setSubmittingKey(key);
    try {
      await api.post('/profile-visibility/appeals', {
        profile_type: profile.profile_type,
        profile_id: profile.profile_id,
        message,
      });
      setDrafts((prev) => ({ ...prev, [key]: '' }));
      setOpenKey(null);
      setNotice(t('profileVisibilityAppeal.submitted'));
      await load();
    } catch (err) {
      const code = err.response?.data?.code;
      if (code === 'appeal_already_pending') {
        setError(t('profileVisibilityAppeal.alreadyPending'));
        await load();
      } else if (code === 'profile_not_hidden') {
        setError(t('profileVisibilityAppeal.notHidden'));
        await load();
      } else {
        setError(err.response?.data?.error || t('profileVisibilityAppeal.submitFailed'));
      }
    } finally {
      setSubmittingKey(null);
    }
  };


  return (
    <section className="pv-appeal-card" aria-label={t('profileVisibilityAppeal.title')}>
      <h2 className="pv-appeal-title">
        <EyeOff size={19} aria-hidden />
        {t('profileVisibilityAppeal.title')}
      </h2>
      {notice && <p role="status" className="pv-appeal-notice">{notice}</p>}
      {error && <p role="alert" className="pv-appeal-error">{error}</p>}
      {profiles.map((profile) => {
        const key = `${profile.profile_type}:${profile.profile_id}`;
        const appeal = profile.latest_appeal;
        const pending = appeal?.status === 'pending';
        return (
          <div
            key={key}
            className="pv-appeal-profile"
          >
            <div className="pv-appeal-head">
              <strong className="pv-appeal-name">{profile.display_name}</strong>
              <span className="pv-appeal-type">
                {t(`profileVisibilityAppeal.type.${profile.profile_type}`)}
              </span>
            </div>
            {profile.is_hidden_by_admin ? (
              <p className="pv-appeal-muted">
                {t('profileVisibilityAppeal.hiddenNotice')}
                {profile.hidden_reason && (
                  <> {t('profileVisibilityAppeal.hiddenReason', { reason: t(`profileVisibilityAppeal.reason.${profile.hidden_reason}`) })}</>
                )}
              </p>
            ) : (
              <p className="pv-appeal-muted">
                {t('profileVisibilityAppeal.notHiddenNotice')}
              </p>
            )}
            {appeal && (
              <p className="pv-appeal-status">
                {t(`profileVisibilityAppeal.status.${appeal.status}`)}
                {appeal.review_note && (
                  <> {t('profileVisibilityAppeal.reviewNote', { note: appeal.review_note })}</>
                )}
              </p>
            )}
            {profile.is_hidden_by_admin && !pending && openKey !== key && (
              <div>
                <button type="button" className="pv-appeal-btn" onClick={() => setOpenKey(key)} data-track="ui.fe89e087fa.1">
                  {t('profileVisibilityAppeal.appealButton')}
                </button>
              </div>
            )}
            {profile.is_hidden_by_admin && !pending && openKey === key && (
              <div className="pv-appeal-form">
                <label htmlFor={`pv-appeal-${key}`} className="pv-appeal-label">
                  {t('profileVisibilityAppeal.messageLabel')}
                </label>
                <textarea
                  id={`pv-appeal-${key}`}
                  value={drafts[key] || ''}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                  placeholder={t('profileVisibilityAppeal.messagePlaceholder')}
                  rows={5}
                  maxLength={5000}
                  className="pv-appeal-textarea"
                />
                <div className="pv-appeal-actions">
                  <button
                    type="button"
                    className="pv-appeal-btn"
                    disabled={submittingKey === key}
                    onClick={() => submit(profile)} data-track="ui.fe89e087fa.2"
                  >
                    {submittingKey === key
                      ? t('profileVisibilityAppeal.submitting')
                      : t('profileVisibilityAppeal.submitButton')}
                  </button>
                  <button type="button" className="pv-appeal-btn" onClick={() => setOpenKey(null)} data-track="ui.fe89e087fa.3">
                    {t('profileVisibilityAppeal.cancelButton')}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
