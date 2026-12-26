import React from 'react';
import { useTranslation } from 'react-i18next';
import { Award, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { HelperProfile } from '../../types/helperProfile';

interface TrustSectionProps {
  helper: HelperProfile;
}

/**
 * Consolidated trust panel for the public helper profile: identity,
 * licenses, insurance, and completed jobs. Each row shows what holds and
 * says plainly what does not ("Not provided", "No jobs yet") instead of
 * hiding the gap.
 */
const TrustSection: React.FC<TrustSectionProps> = ({ helper }) => {
  const { t } = useTranslation();
  const licenses = helper.licenses || [];
  const insurance = helper.insurance || [];

  const detailLine = (entry: { number?: string; issuer?: string; state?: string }) =>
    [entry.number, entry.issuer, entry.state].filter(Boolean).join(' · ');

  return (
    <div className="space-y-5">
      {/* Identity verification */}
      <div className="flex items-start gap-3">
        <ShieldCheck
          className={`mt-0.5 h-5 w-5 flex-shrink-0 ${
            helper.verified ? 'text-fg-emerald-muted' : 'text-fg-gray-muted dark:text-gray-400'
          }`}
          aria-hidden
        />
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t('helperProfile.trust.idVerification')}
            {' — '}
            {helper.verified ? t('helperProfile.trust.verified') : t('helperProfile.trust.notVerified')}
          </p>
          <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">
            {helper.verified
              ? t('helperProfile.redesign.trust.idVerifiedBody')
              : t('helperProfile.redesign.trust.idNotVerifiedBody')}
          </p>
        </div>
      </div>

      {/* Licenses */}
      <div className="flex items-start gap-3">
        <Award className="mt-0.5 h-5 w-5 flex-shrink-0 text-fg-gray-muted dark:text-gray-400" aria-hidden />
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t('helperProfile.trust.professionalLicense')}
            {' — '}
            {licenses.length > 0 ? t('helperProfile.trust.licenseClaimed') : t('helperProfile.trust.noLicense')}
          </p>
          {licenses.length > 0 ? (
            <ul className="mt-1 space-y-2">
              {licenses.map((lic, i) => (
                <li key={i} className="text-sm text-fg-gray dark:text-gray-300">
                  <span className="font-medium text-gray-900 dark:text-white">{lic.name}</span>
                  {detailLine(lic) && (
                    <span className="text-fg-gray-muted dark:text-gray-400"> — {detailLine(lic)}</span>
                  )}
                  {lic.expires_at && (
                    <span className="block text-xs text-fg-gray-muted dark:text-gray-400">
                      {t('helperProfile.licenseExpires', {
                        date: new Date(lic.expires_at).toLocaleDateString(),
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">
              {t('helperProfile.redesign.trust.noLicenses')}
            </p>
          )}
        </div>
      </div>

      {/* Insurance */}
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-0.5 h-5 w-5 flex-shrink-0 text-fg-gray-muted dark:text-gray-400" aria-hidden />
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t('helperProfile.trust.insurance')}
            {' — '}
            {insurance.length > 0 ? t('helperProfile.trust.insuranceClaimed') : t('helperProfile.trust.noInsurance')}
          </p>
          {insurance.length > 0 ? (
            <ul className="mt-1 space-y-2">
              {insurance.map((ins, i) => (
                <li key={i} className="text-sm text-fg-gray dark:text-gray-300">
                  <span className="font-medium text-gray-900 dark:text-white">{ins.name}</span>
                  {detailLine(ins) && (
                    <span className="text-fg-gray-muted dark:text-gray-400"> — {detailLine(ins)}</span>
                  )}
                  {ins.expires_at && (
                    <span className="block text-xs text-fg-gray-muted dark:text-gray-400">
                      {t('helperProfile.licenseExpires', {
                        date: new Date(ins.expires_at).toLocaleDateString(),
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">
              {t('helperProfile.redesign.trust.noInsurance')}
            </p>
          )}
        </div>
      </div>

      {/* Completed jobs */}
      <div className="flex items-start gap-3">
        <CheckCircle2
          className={`mt-0.5 h-5 w-5 flex-shrink-0 ${
            (helper.jobsCompleted || 0) > 0 ? 'text-fg-emerald-muted' : 'text-fg-gray-muted dark:text-gray-400'
          }`}
          aria-hidden
        />
        <div>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {t('helperProfile.trust.jobsCompleted')}
            {' — '}
            {(helper.jobsCompleted || 0) > 0
              ? t('helperProfile.trust.jobsCompletedCount', { count: helper.jobsCompleted })
              : t('helperProfile.trust.noJobsYet')}
          </p>
          {typeof helper.completionRate === 'number' && (
            <p className="mt-0.5 text-sm text-fg-gray-muted dark:text-gray-400">
              {t('helperProfile.trust.completionRate', { rate: helper.completionRate })}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default TrustSection;
