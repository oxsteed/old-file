import { useEffect, useRef, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useLocation } from 'react-router-dom';
import PageShell from './PageShell';
import PageMeta from './PageMeta';
import './LegalPageLayout.css';

interface LegalPageLayoutProps {
  title: string;
  description?: string;
  effectiveDate: string;
  children: React.ReactNode;
  embedded?: boolean;
  sections?: { id: string; label: string }[];
}

/** Shared reading layout for the shorter legal policies, including embedded copies. */
export default function LegalPageLayout({ title, description, effectiveDate, children, embedded = false, sections = [] }: LegalPageLayoutProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // An embedded policy must not overwrite the parent page's title or
    // move focus outside its surrounding modal.
    if (!embedded) {
      document.title = `${title} | OxSteed`;
      mainRef.current?.focus();
    }
  }, [embedded, title, location.pathname]);

  useEffect(() => {
    if (embedded || !location.hash) return;
    const section = sections.find(({ id }) => location.hash === `#${id}`);
    if (!section) return;
    const target = contentRef.current?.querySelector<HTMLElement>(`#${section.id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }, [embedded, location.hash, location.pathname]);

  const scrollToTop = () => {
    mainRef.current?.focus({ preventScroll: true });
    mainRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };

  const jumpToSection = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (!embedded) return;
    event.preventDefault();
    const target = contentRef.current?.querySelector<HTMLElement>(`#${id}`);
    event.currentTarget.closest('details')?.removeAttribute('open');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  };

  const links = sections.map(({ id, label }) => (
    <a key={id} href={`#${id}`} onClick={(event) => jumpToSection(event, id)} data-track-private>{label}</a>
  ));

  return (
    <PageShell hideNav={embedded} hideFooter={embedded} mainId={embedded ? 'media-legal-content' : 'main-content'}>
      {!embedded && <PageMeta title={title} description={description || title} />}
      <div ref={mainRef} tabIndex={-1} className={`legal-reading${embedded ? ' legal-reading--embedded' : ''}`}>
        {!embedded && <nav aria-label={t('common.aria.breadcrumb')} className="legal-reading__breadcrumb">
          <ol role="list">
            <li><a href="/" data-track="ui.22f0797a1d.1">{t('legalPage.home')}</a><span aria-hidden="true">/</span></li>
            <li aria-current="page">{title}</li>
          </ol>
        </nav>}

        <header className="legal-reading__header">
          <h1>{title}</h1>
          <p><time dateTime={effectiveDate}>{t('legalPage.effectiveDate', {
            date: effectiveDate && !isNaN(new Date(effectiveDate).getTime())
              ? new Date(`${effectiveDate}T12:00:00`).toLocaleDateString(i18n.resolvedLanguage || i18n.language, { year: 'numeric', month: 'long', day: 'numeric' })
              : effectiveDate,
          })}</time></p>
        </header>

        <div className="legal-reading__layout">
          {sections.length > 0 && <aside className="legal-reading__toc">
            <p>{t('termsPage.onThisPage')}</p>
            <nav aria-label={t('legalPage.sectionsAria', { title })}>{links}</nav>
          </aside>}
          <article className="legal-reading__article">
            {sections.length > 0 && <details className="legal-reading__toc-mobile">
              <summary>{t('termsPage.onThisPage')}</summary>
              <nav aria-label={t('legalPage.sectionsAria', { title })}>{links}</nav>
            </details>}
            <div ref={contentRef} className="legal-reading__content" role="region" aria-label={t('legalPage.sectionsAria', { title })}>
              {children}
            </div>
            {!embedded && <div className="legal-reading__actions">
              <button type="button" onClick={() => navigate(-1)} className="legal-reading__secondary" aria-label={t('legalPage.goBackAria')} data-track="ui.22f0797a1d.2">{t('legalPage.goBack')}</button>
              <button type="button" onClick={scrollToTop} className="legal-reading__secondary" aria-label={t('legalPage.backToTopAria')} data-track="ui.22f0797a1d.3">{t('legalPage.backToTop')}</button>
            </div>}
          </article>
        </div>
      </div>
    </PageShell>
  );
}
