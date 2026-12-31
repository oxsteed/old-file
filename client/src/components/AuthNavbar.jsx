import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ThemeToggle from './ThemeToggle';
import LanguageSelector from './LanguageSelector';
import { OxSteedIcon } from './OxSteedIcon';
import './Navbar.css';

// N-18: the sign-in / join header uses the main header's design system
// (ox-navbar classes, brand link, button styles) instead of its own utility
// styling, so the two bars cannot drift apart.
export default function AuthNavbar({ links = [], cta = null }) {
  const { t } = useTranslation();
  useEffect(() => {
    let second;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => window.dispatchEvent(new Event('oxsteed:auth-form-painted')));
    });
    return () => { cancelAnimationFrame(first); if (second) cancelAnimationFrame(second); };
  }, []);

  return (
    <nav
      className="ox-navbar auth-navbar"
      aria-label={t('nav.mainNavigation')}
    >
      <div className="ox-container ox-navbar-container auth-navbar__row">
        <Link to="/" className="auth-navbar__brand" aria-label="OxSteed">
          <OxSteedIcon size={28} />
          <span className="ox-nav-brand-text"><span className="ox-nav-brand-name">OxSteed</span></span>
        </Link>
        <div className="auth-navbar__actions">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className={`auth-navbar__link${link.hideOnSmall ? ' auth-navbar__link--wide-only' : ''}`}
            >
              {link.label}
            </Link>
          ))}
          {cta && (
            <Link to={cta.to} className="ox-btn ox-btn-primary ox-btn-sm">
              {cta.label}
            </Link>
          )}
          <LanguageSelector />
          <ThemeToggle />
        </div>
      </div>
    </nav>
  );
}
