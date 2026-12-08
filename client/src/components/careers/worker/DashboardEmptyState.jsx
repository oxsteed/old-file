import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// Slice E (D-1737): the picture's illustrated hero card shape for the
// dashboard empty states. The illustration is an inline SVG (a document
// with a checkmark under a magnifier) in brand orange, so no binary asset
// is needed and it stays theme-safe. Actions are passed as children.
export default function DashboardEmptyState({ title, body, children }) {
  const { t } = useTranslation();
  return (
    <section className="ox-careers-panel ox-careers-hero" aria-label={title}>
      <div className="ox-careers-hero-art" aria-hidden="true">
        <svg viewBox="0 0 120 120" width="96" height="96" role="presentation">
          <rect x="24" y="16" width="52" height="70" rx="8" fill="#fff7ed" stroke="#ea580c" strokeWidth="3" />
          <path d="M34 34h32M34 46h32M34 58h20" stroke="#fdba74" strokeWidth="4" strokeLinecap="round" />
          <circle cx="40" cy="74" r="9" fill="#ea580c" />
          <path d="M36 74l3 3 5-6" stroke="#fff" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="84" cy="82" r="17" fill="#fff" fillOpacity="0.85" stroke="#ea580c" strokeWidth="4" />
          <line x1="96" y1="94" x2="108" y2="106" stroke="#ea580c" strokeWidth="5" strokeLinecap="round" />
        </svg>
      </div>
      <div>
        <h2>{title}</h2>
        <p className="ox-careers-lead">{body}</p>
        <div className="ox-careers-actions">
          <Link className="ox-careers-btn primary" to="/careers">{t('careers.browseRoles')}</Link>
          {children}
        </div>
      </div>
    </section>
  );
}
