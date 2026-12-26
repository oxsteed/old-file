import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import '../../styles/CompanyPages.css';

const links = [
  ['/how-it-works', 'nav.howItWorks'],
  ['/learn', 'nav.learnToDiy'],
  ['/community', 'resourcesRedesign.community'],
  ['/careers/interview-tips', 'footer.interviewTips'],
  ['/careers/salaries', 'footer.salariesPay'],
  ['/trust', 'resourcesRedesign.trust'],
];

// Content-local navigation only; existing global navigation and footer are unchanged.
export default function ResourcesPage({ children, className = '', showNav = true }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navigationRef = useRef(null);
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

  return (
    <div className={`company-page resources-page ${className}`.trim()}>
      <div className="company-container">
      {showNav && (
        <nav className="company-navigation" aria-label={t('nav.resources')}>
          <span className="company-navigation__label">{t('nav.resources')}</span>
          <div className="company-navigation__links" ref={navigationRef}>
            {links.map(([to, labelKey]) => (
              <NavLink key={to} to={to} end className={({ isActive }) => `company-navigation__link${isActive ? ' is-active' : ''}`}>
                {t(labelKey)}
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
