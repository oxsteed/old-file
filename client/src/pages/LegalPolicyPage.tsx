import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, MouseEvent as ReactMouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import JsonLd, { buildBreadcrumbList } from '../components/JsonLd';
import { getPublicSiteUrl } from '../utils/seoDescription';
import { ensureLegalContentLoaded } from '../i18n';
import { TermsBlocks } from './terms/TermsBlocks';
import type { TermsBlock } from './terms/termsTypes';
import { Search } from 'lucide-react';
import { SuggestDropdown } from '../components/SuggestDropdown';
import './LegalPolicyPage.css';

export type LegalContentFile = {
  sections: Record<
    string,
    {
      search: string;
      blocks: TermsBlock[];
    }
  >;
};

function isLegalContentFile(x: unknown): x is LegalContentFile {
  return (
    typeof x === 'object' &&
    x !== null &&
    'sections' in x &&
    typeof (x as LegalContentFile).sections === 'object' &&
    (x as LegalContentFile).sections !== null && !Array.isArray((x as LegalContentFile).sections)
  );
}

function mainTocLabel(blocks: TermsBlock[]): string {
  const h2 = blocks.find(
    (b): b is Extract<TermsBlock, { type: 'h2' }> => b.type === 'h2' && !b.sub
  );
  return h2?.text ?? '';
}

function firstParagraphText(blocks: TermsBlock[]): string {
  const paragraph = blocks.find(
    (block): block is Extract<TermsBlock, { type: 'p' }> => block.type === 'p',
  );
  if (!paragraph) return '';
  if (paragraph.text) return paragraph.text;
  return (paragraph.segments || [])
    .map((segment) => {
      if (segment === null) return '';
      if (typeof segment === 'string') return segment;
      if ('strong' in segment) return segment.strong;
      if ('mailto' in segment) return segment.mailto;
      if ('routeLink' in segment) return segment.routeLink.label;
      return '';
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type HeroIconProps = { className?: string };

type LegalPolicyPageProps = {
  HeroIcon: ComponentType<HeroIconProps>;
  /** i18next key holding merged JSON, e.g. termsContent */
  contentKey: string;
  fallbackContent: LegalContentFile;
  sectionIds: readonly number[];
  /** Anchor prefix without trailing dash, e.g. terms-section */
  sectionAnchorPrefix: string;
  /** Namespace prefix for strings in locale JSON, e.g. termsPage */
  i18nPrefix: string;
  embedded?: boolean;
  contentOverride?: LegalContentFile | null;
  updatedLabel?: string | null;
  titleOverride?: string;
  statusOverride?: 'loading' | 'error' | 'empty';
  statusMessage?: string;
  onRetry?: () => void;
};

export default function LegalPolicyPage({
  HeroIcon,
  contentKey,
  fallbackContent,
  sectionIds,
  sectionAnchorPrefix,
  i18nPrefix,
  embedded = false,
  contentOverride = null,
  updatedLabel = null,
  titleOverride,
  statusOverride,
  statusMessage,
  onRetry,
}: LegalPolicyPageProps) {
  const { t, i18n } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [retryNonce, setRetryNonce] = useState(0);
  const lang = (i18n.resolvedLanguage || i18n.language || 'en').split(/[-_]/)[0].toLowerCase();
  const scope = `${lang}:${retryNonce}`;
  const [loaded, setLoaded] = useState<{scope: string; status: 'ready' | 'error'} | null>(null);
  const contentStatus = loaded?.scope === scope ? loaded.status : 'loading';
  const rootRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState<{ id: string; focus: boolean } | null>(null);
  const pk = (suffix: string) => `${i18nPrefix}.${suffix}`;
  const title = titleOverride || t(pk('title'));

  useEffect(() => {
    if (contentOverride || statusOverride || lang === 'en') return;
    let active = true;
    void ensureLegalContentLoaded(lang)
      .then(() => {
        if (!isLegalContentFile(i18n.getResource(lang, 'translation', contentKey))) throw new Error('Legal locale unavailable');
        if (active) setLoaded({ scope, status: 'ready' });
      })
      .catch(() => { if (active) setLoaded({ scope, status: 'error' }); });
    return () => { active = false; };
  }, [i18n, lang, scope, contentKey, contentOverride, statusOverride]);

  const legalData = useMemo((): LegalContentFile | null => {
    if (statusOverride) return null;
    if (contentOverride) return contentOverride;
    if (lang === 'en') return fallbackContent;
    if (contentStatus !== 'ready') return null;
    const raw = i18n.getResource(lang, 'translation', contentKey);
    return isLegalContentFile(raw) ? raw : null;
  }, [i18n, lang, contentKey, fallbackContent, contentStatus, contentOverride, statusOverride]);
  const status = statusOverride || (legalData ? 'ready' : contentStatus === 'error' ? 'error' : 'loading');

  const sectionMeta = useMemo(
    () =>
      sectionIds.filter((id) => Boolean(legalData?.sections[String(id)]?.blocks?.length)).map((id) => {
        const key = String(id);
        const sec = legalData?.sections[key];
        return {
          id,
          match: (sec?.search ?? '').toLowerCase(),
          tocLabel: mainTocLabel(sec?.blocks ?? []),
        };
      }),
    [legalData, sectionIds]
  );

  const metaDescription = useMemo(
    () => firstParagraphText(legalData?.sections['1']?.blocks ?? []),
    [legalData],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleSectionIds = useMemo(() => {
    if (!normalizedQuery) return null;
    const q = normalizedQuery.replace(/\s+/g, ' ');
    const matched = sectionMeta
      .filter(({ id, match }) => {
        if (String(id) === q) return true;
        return match.replace(/\s+/g, ' ').includes(q);
      })
      .map((x) => x.id);
    return matched.length ? new Set(matched) : new Set<number>();
  }, [normalizedQuery, sectionMeta]);

  const tocLinks = useMemo(
    () =>
      sectionMeta.map(({ id, tocLabel }) => ({
        id,
        label: tocLabel || t(`${i18nPrefix}.sectionTitles.${id}`),
      })),
    [sectionMeta, t, i18nPrefix]
  );

  const sectionHidden = (id: number) =>
    visibleSectionIds !== null && !visibleSectionIds.has(id);

  const sectionSuggestItems = useMemo(
    () => tocLinks.map(({ id, label }) => ({ id: `${sectionAnchorPrefix}-${id}`, title: label })),
    [tocLinks, sectionAnchorPrefix]
  );

  const revealSection = (id: string, focus = true) => {
    setSearchQuery('');
    rootRef.current?.querySelector('details[open]')?.removeAttribute('open');
    setTarget({ id, focus });
    if (!embedded && window.location.hash !== `#${id}`) window.location.hash = id;
  };
  const handleSectionSelect = (item: {id: string; title: string}) => revealSection(item.id);

  // Keep native full-page hash semantics (including Back/Forward and initial
  // deep links). In the embedded reader the dialog scrolls without altering
  // the hash or making an extra modal history entry.
  useEffect(() => {
    if (embedded || !legalData) return;
    const syncHash = () => {
      const id = window.location.hash.slice(1);
      if (sectionIds.some((n) => id === `${sectionAnchorPrefix}-${n}`)) {
        setSearchQuery('');
        setTarget((current) => current?.id === id ? current : { id, focus: false });
      }
    };
    syncHash();
    window.addEventListener('hashchange', syncHash);
    return () => window.removeEventListener('hashchange', syncHash);
  }, [embedded, legalData, sectionIds, sectionAnchorPrefix]);
  useEffect(() => {
    if (!target || !legalData || searchQuery) return;
    const section = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('section[id]') || [])
      .find((node) => node.id === target.id);
    if (section) {
      const frame = requestAnimationFrame(() => {
        if (target.focus) section.focus({preventScroll: true});
        section.scrollIntoView({ block: 'start', behavior: 'auto' });
        setTarget(null);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [target, legalData, searchQuery]);

  const searchInputId = `${sectionAnchorPrefix}-search`;
  const sectionHref = (id: number) => `${embedded ? (contentKey === 'privacyContent' ? '/privacy' : '/terms') : ''}#${sectionAnchorPrefix}-${id}`;
  const handleTocClick = (event: ReactMouseEvent<HTMLAnchorElement>, id: number) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    revealSection(`${sectionAnchorPrefix}-${id}`);
  };

  return (
    <PageShell hideNav={embedded} hideFooter={embedded} mainId={embedded ? 'media-legal-content' : 'main-content'}>
      {/* Embedded in a modal over another page, this document must not
          claim the tab title or canonical URL of the page underneath. */}
      {!embedded && <PageMeta title={title} description={metaDescription} />}
      {/* SEO: BreadcrumbList for the legal pages rendered by this component
          (terms, privacy). The title is the page's own rendered H1 text and
          the URL is the page's real route path. */}
      {!embedded && <JsonLd data={buildBreadcrumbList([
        { name: 'Home', url: `${getPublicSiteUrl()}/` },
        { name: title, url: `${getPublicSiteUrl()}${typeof window !== 'undefined' ? window.location.pathname : ''}` },
      ])} />}
      <div ref={rootRef} className={`legal-policy-experience${embedded ? ' legal-policy-embedded' : ''}`} dir={i18n.dir()} lang={lang}>
        <header className="legal-policy-hero">
          <div className="legal-policy-hero-inner">
            <div className="legal-policy-icon" aria-hidden="true"><HeroIcon className="legal-policy-glyph" /></div>
            <div className="legal-policy-heading">
              <h1>{title}</h1>
              {status === 'ready' && <p className="legal-policy-updated">{updatedLabel || t(pk('lastUpdated'))}</p>}
              {status === 'ready' && lang !== 'en' && <p className="legal-policy-disclaimer">{t(pk('translationDisclaimer'))}</p>}
            </div>
          </div>
        </header>

        {status !== 'ready' ? (
          <div className="legal-policy-state" role={status === 'error' ? 'alert' : 'status'}>
            <p>{statusMessage || t(status === 'error' ? 'common.errorLoading' : 'common.loading')}</p>
            {status === 'error' && <button type="button" className="legal-policy-button" onClick={statusOverride && onRetry ? onRetry : (() => setRetryNonce((n) => n + 1))} data-track="ui.c56180cb05.3">{t('common.retry')}</button>}
          </div>
        ) : (
          <div className="legal-policy-grid">
            <aside className="legal-policy-sidebar" aria-label={t(pk('onThisPageAria'))}>
              <h2 className="legal-policy-toc-title">{t(pk('onThisPage'))}</h2>
              <nav className="legal-policy-toc">
                {tocLinks.map(({ id, label }) => (
                  <a key={id} href={sectionHref(id)} onClick={(event) => handleTocClick(event, id)} data-track="ui.c56180cb05.1">{label}</a>
                ))}
              </nav>
            </aside>
            <article className="legal-policy-document" aria-label={title}>
              <details className="legal-toc-collapsed">
                <summary>{t(pk('onThisPage'))}</summary>
                <nav className="legal-policy-toc" aria-label={t(pk('onThisPageAria'))}>
                  {tocLinks.map(({ id, label }) => (
                    <a key={id} href={sectionHref(id)} onClick={(event) => handleTocClick(event, id)} data-track="ui.c56180cb05.2">{label}</a>
                  ))}
                </nav>
              </details>
              <div className="legal-policy-search">
                <label htmlFor={searchInputId}>{t(pk('searchLabel'))}</label>
                <div className="legal-policy-search-row">
                  <div className="legal-policy-search-control">
                    <Search aria-hidden="true" className="legal-policy-search-icon" />
                    <SuggestDropdown id={searchInputId} inputId={searchInputId}
                      className="legal-policy-suggest"
                      items={sectionSuggestItems} value={searchQuery}
                      onQueryChange={setSearchQuery} onSelect={handleSectionSelect}
                      recentsKey={`oxsteed_legal_search_recents_${sectionAnchorPrefix}`}
                      placeholder={t(pk('searchPlaceholder'))} ariaLabel={t(pk('searchLabel'))} />
                  </div>
                  {searchQuery && <button type="button" className="legal-policy-secondary" onClick={() => setSearchQuery('')} data-track="ui.c56180cb05.4">{t('common.reset')}</button>}
                </div>
                {visibleSectionIds?.size === 0 && <p className="legal-policy-no-results" role="status">{t('common.noResults')}</p>}
              </div>
              {sectionIds.map((id) => {
                const sec = legalData?.sections[String(id)];
                if (!sec?.blocks?.length) return null;
                return (
                  <section key={id} id={`${sectionAnchorPrefix}-${id}`} hidden={sectionHidden(id)} className="legal-policy-section" tabIndex={-1} aria-label={mainTocLabel(sec.blocks)}>
                    <TermsBlocks blocks={sec.blocks} emailLabel={t(pk('emailLabel'))} />
                  </section>
                );
              })}
            </article>
          </div>
        )}
      </div>
    </PageShell>
  );
}
