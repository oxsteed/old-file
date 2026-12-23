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
    typeof (x as LegalContentFile).sections === 'object'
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
}: LegalPolicyPageProps) {
  const { t, i18n } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [legalContentReady, setLegalContentReady] = useState(false);

  useEffect(() => {
    let active = true;
    setLegalContentReady(false);
    void ensureLegalContentLoaded(i18n.resolvedLanguage || i18n.language).then(() => {
      if (active) setLegalContentReady(true);
    });
    return () => { active = false; };
  }, [i18n.language, i18n.resolvedLanguage]);

  const pk = (suffix: string) => `${i18nPrefix}.${suffix}`;

  const legalData = useMemo((): LegalContentFile => {
    if (contentOverride) return contentOverride;
    if (!legalContentReady) return fallbackContent;
    const raw = t(contentKey, { returnObjects: true });
    if (isLegalContentFile(raw)) return raw;
    return fallbackContent;
  }, [t, i18n.language, contentKey, fallbackContent, legalContentReady, contentOverride]);

  const sectionMeta = useMemo(
    () =>
      sectionIds.map((id) => {
        const key = String(id);
        const sec = legalData.sections[key];
        return {
          id,
          match: (sec?.search ?? '').toLowerCase(),
          tocLabel: mainTocLabel(sec?.blocks ?? []),
        };
      }),
    [legalData, sectionIds]
  );

  const metaDescription = useMemo(
    () => firstParagraphText(legalData.sections['1']?.blocks ?? []),
    [legalData],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleSectionIds = useMemo(() => {
    if (!normalizedQuery) return null;
    const q = normalizedQuery.replace(/\s+/g, ' ');
    const matched = sectionMeta
      .filter(({ id, match }) => {
        if (String(id) === q) return true;
        return match.includes(q);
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

  const lastScrolledFirstId = useRef<number | null>(null);

  // Typeahead items for the in-page search: every section heading.
  const sectionSuggestItems = useMemo(
    () =>
      tocLinks.map(({ id, label }) => ({
        id: `${sectionAnchorPrefix}-${id}`,
        title: label,
      })),
    [tocLinks, sectionAnchorPrefix]
  );

  const handleSectionSelect = (item: { id: string; title: string }) => {
    setSearchQuery(item.title || '');
    if (item.id) {
      globalThis.document
        .getElementById(item.id)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  useEffect(() => {
    if (visibleSectionIds === null) {
      lastScrolledFirstId.current = null;
      return;
    }
    const firstId = sectionIds.find((m) => visibleSectionIds.has(m));
    if (firstId === undefined) {
      lastScrolledFirstId.current = null;
      return;
    }
    if (lastScrolledFirstId.current === firstId) return;
    lastScrolledFirstId.current = firstId;
    globalThis.document
      .getElementById(`${sectionAnchorPrefix}-${firstId}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [visibleSectionIds, sectionIds, sectionAnchorPrefix]);

  const searchInputId = `${sectionAnchorPrefix}-search`;

  // Inside a modal the table of contents scrolls the dialog body instead
  // of writing a hash entry, so Back still closes the modal in one step.
  // The full page keeps native hash links for deep linking.
  const handleTocClick = (event: ReactMouseEvent<HTMLAnchorElement>, id: number) => {
    if (!embedded) return;
    event.preventDefault();
    event.currentTarget.closest('details')?.removeAttribute('open');
    globalThis.document
      .getElementById(`${sectionAnchorPrefix}-${id}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <PageShell hideNav={embedded} hideFooter={embedded} mainId={embedded ? 'media-legal-content' : 'main-content'}>
      {/* Embedded in a modal over another page, this document must not
          claim the tab title or canonical URL of the page underneath. */}
      {!embedded && <PageMeta title={t(pk('title'))} description={metaDescription} />}
      {/* SEO: BreadcrumbList for the legal pages rendered by this component
          (terms, privacy). The title is the page's own rendered H1 text and
          the URL is the page's real route path. */}
      {!embedded && <JsonLd data={buildBreadcrumbList([
        { name: 'Home', url: `${getPublicSiteUrl()}/` },
        { name: t(pk('title')), url: `${getPublicSiteUrl()}${typeof window !== 'undefined' ? window.location.pathname : ''}` },
      ])} />}
      <div className="min-h-screen bg-surf-gray-950 text-fg-gray flex flex-col">
        <div className="bg-gradient-to-r from-orange-600/20 via-orange-500/10 to-transparent border-b border-line-gray-800">
          <div className="max-w-4xl mx-auto px-4 py-10 flex items-center gap-4">
            <div className="bg-orange-500/20 p-3 rounded-xl">
              <HeroIcon className="w-8 h-8 text-fg-orange-muted" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-fg-white">{t(pk('title'))}</h1>
              <p className="text-fg-gray-muted text-sm mt-1">{updatedLabel || t(pk('lastUpdated'))}</p>
              {i18n.language !== 'en' && (
                <p className="text-fg-gray-muted text-xs mt-2 max-w-xl">
                  {t(pk('translationDisclaimer'))}
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="flex-1">
          <div className="max-w-6xl mx-auto px-4 py-12 flex gap-10 items-start">
            <aside
              className="sticky top-20 shrink-0 w-52 max-lg:hidden"
              aria-label={t(pk('onThisPageAria'))}
            >
              <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wide mb-3">
                {t(pk('onThisPage'))}
              </p>
              <nav className="flex flex-col gap-1 text-sm">
                {tocLinks.map(({ id, label }) => (
                  <a
                    key={id}
                    href={`#${sectionAnchorPrefix}-${id}`}
                    onClick={(event) => handleTocClick(event, id)}
                    className="text-fg-gray-muted hover:text-fg-orange-muted" data-track="ui.c56180cb05.1"
                  >
                    {label}
                  </a>
                ))}
              </nav>
            </aside>
            <div className="flex-1 min-w-0 text-sm leading-relaxed">
              {embedded && (
                <details className="legal-toc-collapsed">
                  <summary>{t(pk('onThisPage'))}</summary>
                  <nav aria-label={t(pk('onThisPageAria'))}>
                    {tocLinks.map(({ id, label }) => (
                      <a
                        key={id}
                        href={`#${sectionAnchorPrefix}-${id}`}
                        onClick={(event) => handleTocClick(event, id)} data-track="ui.c56180cb05.2"
                      >
                        {label}
                      </a>
                    ))}
                  </nav>
                </details>
              )}
              <SuggestDropdown
                id={searchInputId}
                className="sd-theme-dark w-full mb-8"
                items={sectionSuggestItems}
                value={searchQuery}
                onQueryChange={setSearchQuery}
                onSelect={handleSectionSelect}
                recentsKey={`oxsteed_legal_search_recents_${sectionAnchorPrefix}`}
                placeholder={t(pk('searchPlaceholder'))}
                ariaLabel={t(pk('searchLabel'))}
              />
              {sectionIds.map((id) => {
                const sec = legalData.sections[String(id)];
                if (!sec?.blocks?.length) return null;
                return (
                  <section
                    key={id}
                    id={`${sectionAnchorPrefix}-${id}`}
                    hidden={sectionHidden(id)}
                    className="mb-8"
                  >
                    <TermsBlocks
                      blocks={sec.blocks}
                      emailLabel={t(pk('emailLabel'))}
                    />
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
