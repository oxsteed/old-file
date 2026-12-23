// client/src/components/TrialBanner.tsx
// Floating banner for active Pro trials. Drop into any dashboard layout.
// Reads trial state from AuthContext user object.

import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';

export default function TrialBanner() {
  const { t } = useTranslation();
  const { user } = useAuth();

  // Nothing to show if no trial or already paid pro
  if (!user) return null;
  const isTrialActive = user.is_trial_active;
  const daysLeft = user.trial_days_left ?? 0;
  const isPaidPro = user.membership_tier === 'pro' && !isTrialActive;

  if (!isTrialActive || isPaidPro) return null;

  // Urgency color ramp
  const urgent = daysLeft <= 7;
  const warning = daysLeft <= 14;

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border shadow-sm transition-colors ${
        urgent
          ? 'bg-red-500/11 border-line-red-700/75 text-fg-red'
          : warning
          ? 'bg-amber-500/11 border-amber-700/40 text-fg-amber'
          : 'bg-violet-500/11 border-violet-700/40 text-fg-violet'
      }`}
    >
      {/* Status */}
      <div className="flex flex-col min-w-0">
        <span className={`text-xs font-bold uppercase tracking-wider ${
          urgent ? 'text-fg-red-muted' : warning ? 'text-fg-amber-muted' : 'text-fg-violet-muted'
        }`}>
          {t('trial.active')}
        </span>
        <span className="text-sm font-semibold text-fg-white">
          {daysLeft} {daysLeft === 1 ? t('trial.dayLeft') : t('trial.daysLeft')}
        </span>
      </div>
    </div>
  );
}
