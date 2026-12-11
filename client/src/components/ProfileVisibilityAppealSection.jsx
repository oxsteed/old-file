import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EyeOff } from 'lucide-react';
import api from '../api/axios';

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

  const card = {
    background: 'var(--color-bg-secondary, var(--color-bg))',
    border: '1px solid var(--color-border)',
    borderRadius: '12px',
    padding: '1.25rem',
    display: 'grid',
    gap: '1rem',
  };
  const btn = {
    border: '1px solid var(--color-border)',
    background: 'var(--color-bg)',
    color: 'var(--color-text)',
    borderRadius: '8px',
    padding: '0.5rem 0.9rem',
    cursor: 'pointer',
    fontWeight: 600,
  };

  return (
    <section style={card} aria-label={t('profileVisibilityAppeal.title')}>
      <h2 style={{ margin: 0, color: 'var(--color-text)', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '1.15rem' }}>
        <EyeOff size={19} aria-hidden />
        {t('profileVisibilityAppeal.title')}
      </h2>
      {notice && <p role="status" style={{ margin: 0, color: 'var(--color-text)' }}>{notice}</p>}
      {error && <p role="alert" style={{ margin: 0, color: 'var(--color-error, #dc2626)' }}>{error}</p>}
      {profiles.map((profile) => {
        const key = `${profile.profile_type}:${profile.profile_id}`;
        const appeal = profile.latest_appeal;
        const pending = appeal?.status === 'pending';
        return (
          <div
            key={key}
            style={{ border: '1px solid var(--color-border)', borderRadius: '10px', padding: '1rem', display: 'grid', gap: '0.6rem' }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center', justifyContent: 'space-between' }}>
              <strong style={{ color: 'var(--color-text)' }}>{profile.display_name}</strong>
              <span style={{ color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
                {t(`profileVisibilityAppeal.type.${profile.profile_type}`)}
              </span>
            </div>
            {profile.is_hidden_by_admin ? (
              <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: '0.92rem' }}>
                {t('profileVisibilityAppeal.hiddenNotice')}
                {profile.hidden_reason && (
                  <> {t('profileVisibilityAppeal.hiddenReason', { reason: t(`profileVisibilityAppeal.reason.${profile.hidden_reason}`) })}</>
                )}
              </p>
            ) : (
              <p style={{ margin: 0, color: 'var(--color-text-muted)', fontSize: '0.92rem' }}>
                {t('profileVisibilityAppeal.notHiddenNotice')}
              </p>
            )}
            {appeal && (
              <p style={{ margin: 0, color: 'var(--color-text)', fontSize: '0.92rem' }}>
                {t(`profileVisibilityAppeal.status.${appeal.status}`)}
                {appeal.review_note && (
                  <> {t('profileVisibilityAppeal.reviewNote', { note: appeal.review_note })}</>
                )}
              </p>
            )}
            {profile.is_hidden_by_admin && !pending && openKey !== key && (
              <div>
                <button type="button" style={btn} onClick={() => setOpenKey(key)} data-track="ui.fe89e087fa.1">
                  {t('profileVisibilityAppeal.appealButton')}
                </button>
              </div>
            )}
            {profile.is_hidden_by_admin && !pending && openKey === key && (
              <div style={{ display: 'grid', gap: '0.6rem' }}>
                <label htmlFor={`pv-appeal-${key}`} style={{ color: 'var(--color-text)', fontWeight: 600, fontSize: '0.92rem' }}>
                  {t('profileVisibilityAppeal.messageLabel')}
                </label>
                <textarea
                  id={`pv-appeal-${key}`}
                  value={drafts[key] || ''}
                  onChange={(e) => setDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                  placeholder={t('profileVisibilityAppeal.messagePlaceholder')}
                  rows={5}
                  maxLength={5000}
                  style={{
                    width: '100%', boxSizing: 'border-box', borderRadius: '8px',
                    border: '1px solid var(--color-border)', padding: '0.7rem',
                    background: 'var(--color-bg)', color: 'var(--color-text)', resize: 'vertical',
                  }}
                />
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem' }}>
                  <button
                    type="button"
                    style={{ ...btn, opacity: submittingKey === key ? 0.6 : 1 }}
                    disabled={submittingKey === key}
                    onClick={() => submit(profile)} data-track="ui.fe89e087fa.2"
                  >
                    {submittingKey === key
                      ? t('profileVisibilityAppeal.submitting')
                      : t('profileVisibilityAppeal.submitButton')}
                  </button>
                  <button type="button" style={btn} onClick={() => setOpenKey(null)} data-track="ui.fe89e087fa.3">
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
