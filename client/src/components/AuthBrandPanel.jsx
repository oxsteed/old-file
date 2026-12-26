import { useTranslation } from 'react-i18next';
import { Briefcase, MapPin, ShieldCheck } from 'lucide-react';
import OxSteedIcon from './OxSteedIcon';
import './AuthBrandPanel.css';

/**
 * Shared auth brand panel (D-3203): login, forgot, and reset render the
 * same orange panel. Text is white in both themes, never a theme token:
 * the light-theme orange-strong token is dark brown (#7c2d12) and sat at
 * 1.0-1.8:1 on this gradient. White is 5.18:1 on the lightest stop
 * (#c2410c) and 9.37:1 on the darkest; descriptions use 92% white
 * (4.62:1 worst stop). Gate: scripts/authShellContrast.test.mjs.
 */
export default function AuthBrandPanel() {
  const { t } = useTranslation();
  const features = [
    { icon: MapPin, title: t('login.feature1Title'), sub: t('login.feature1Sub') },
    { icon: Briefcase, title: t('login.feature2Title'), sub: t('login.feature2Sub') },
    { icon: ShieldCheck, title: t('login.feature3Title'), sub: t('login.feature3Sub') },
  ];
  return (
    <div className="auth-brand-panel">
      <div className="auth-brand-panel-dots" aria-hidden />
      <div className="auth-brand-panel-content">
        <div className="auth-brand-wordmark">
          <div className="auth-brand-logo">
            <OxSteedIcon size={40} />
          </div>
          <div>
            <p className="auth-brand-name">OxSteed</p>
            <div className="auth-brand-rule" aria-hidden />
            <p className="auth-brand-tagline">{t('login.brandTagline')}</p>
          </div>
        </div>

        <div className="auth-brand-features">
          {features.map(({ icon: Icon, title, sub }) => (
            <div key={title} className="auth-brand-feature">
              <div className="auth-brand-feature-icon">
                <Icon size={19} aria-hidden />
              </div>
              <div>
                <p className="auth-brand-feature-title">{title}</p>
                <p className="auth-brand-feature-sub">{sub}</p>
              </div>
            </div>
          ))}
        </div>

        <p className="auth-brand-copyright">
          {t('login.copyright', { year: new Date().getFullYear() })}
        </p>
      </div>
    </div>
  );
}
