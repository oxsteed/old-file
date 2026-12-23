import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import toast from 'react-hot-toast';

export default function ReferralPanel() {
  const { t } = useTranslation();
  const [data, setData]     = useState(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied]   = useState(false);

  useEffect(() => {
    api.get('/referrals/me')
      .then(r => setData(r.data))
      .catch(() => {/* referral feature unavailable */})
      .finally(() => setLoading(false));
  }, []);

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success(t('referral.copySuccess'));
    } catch {
      toast.error(t('referral.copyError'));
    }
  };

  if (loading) {
    return (
      <div className="animate-pulse h-32 bg-surf-gray-800 rounded-xl" />
    );
  }

  if (!data) return null;

  const { referral_code, share_url, reward_type, stats, referred_users } = data;
  const { referrals_count, referral_conversions_count } = stats;

  return (
    <div className="space-y-4">
      {/* Share link */}
      <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-5">
        <p className="text-sm text-fg-gray-muted mb-1">{t('referral.yourLink')}</p>
        <div className="flex items-center gap-2">
          <code className="flex-1 bg-surf-gray-900 text-fg-orange-muted text-sm px-3 py-2 rounded-lg truncate select-all border border-line-gray-700">
            {share_url}
          </code>
          <button
            onClick={() => copy(share_url)}
            className="shrink-0 px-4 py-2 rounded-lg text-sm font-semibold bg-solid-orange hover:bg-solid-orange-hover text-on-solid transition-colors" data-track="ui.02bb382e8a.1"
          >
            {copied ? t('common.copied') : t('common.copy')}
          </button>
        </div>
        <p className="text-xs text-fg-gray-muted mt-2">
          {t('referral.shareDesc')}
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold text-fg-white">{referrals_count}</p>
          <p className="text-xs text-fg-gray-muted mt-1">{t('referral.peopleReferred')}</p>
        </div>
        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-4 text-center">
          <p className="text-2xl font-bold text-fg-orange-muted">{referral_conversions_count}</p>
          <p className="text-xs text-fg-gray-muted mt-1">{t('referral.converted')}</p>
        </div>
      </div>

      {/* Reward info */}
      {reward_type && reward_type !== 'none' && (
        <div className="bg-orange-500/10 border border-line-orange-500/65 rounded-xl p-4">
          <p className="text-sm text-fg-orange font-medium">
            🎁 {t('referral.reward')}: {reward_type}
          </p>
          <p className="text-xs text-fg-gray-muted mt-1">
            {t('referral.rewardDesc')}
          </p>
        </div>
      )}

      {/* Referred users list */}
      {referred_users?.length > 0 && (
        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-4">
          <p className="text-sm font-semibold text-fg-gray mb-3">
            {t('referral.referredPeople')}
          </p>
          <ul className="space-y-2">
            {referred_users.map(u => (
              <li key={u.id} className="flex items-center justify-between text-sm">
                <span className="text-fg-gray-strong">{u.first_name}</span>
                <span className="text-xs text-fg-gray-muted">
                  {new Date(u.joined_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
