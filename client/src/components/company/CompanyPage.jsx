import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { footerNavigation } from '../../utils/footerNavigation';
import '../../styles/CompanyPages.css';

// Content-local navigation for the six Company routes. The global
// PageShell/Navbar/Footer and their registries remain unchanged.
export default function CompanyPage({ children, className = '', showNav = true }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { pathname } = useLocation();
  const navigationRef = useRef(null);

  // The local section nav is horizontally scrollable at phone widths. Keep
  // the current route visible without scrolling the main page vertically.
  useEffect(() => {
    const reveal = () => {
      const container = navigationRef.current;
      const selected = container?.querySelector('[aria-current="page"]');
      if (!container || !selected || container.scrollWidth <= container.clientWidth) return;
      const strip = container.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      const delta = tab.left < strip.left ? tab.left - strip.left : tab.right > strip.right ? tab.right - strip.right : 0;
      if (delta) container.scrollBy({ left: delta, behavior: 'auto' });
    };
    const frame = window.requestAnimationFrame(reveal);
    window.addEventListener('resize', reveal);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', reveal);
    };
  }, [pathname, showNav]);

  const links = footerNavigation(user).find((group) => group.id === 'company')?.links || [];
  return (
    <div className={`company-page ${className}`.trim()}>
      <div className="company-container">
        {showNav && links.length > 0 && (
          <nav className="company-navigation" aria-label={t('footer.company')}>
            <span className="company-navigation__label">{t('footer.company')}</span>
            <div className="company-navigation__links" ref={navigationRef}>
              {links.map(({ to, labelKey }) => (
                <NavLink key={to} to={to} end className={({ isActive }) => `company-navigation__link${isActive ? ' is-active' : ''}`}>
                  {t(to === '/about' ? 'footer.about' : to === '/careers' ? 'footer.careers' : labelKey)}
                </NavLink>
              ))}
            </div>
          </nav>
        )}
        {children}
      </div>
    </div>
  );
}

export function CompanyImage({ src, className = '', loading = 'lazy', ...props }) {
  return <img src={src} alt="" loading={loading} decoding="async" className={`company-image ${className}`.trim()} {...props} />;
}
