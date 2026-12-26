/**
 * HelperBusinessProfilePage
 *
 * Customer-facing helper/small-business profile page for OxSteed.
 *
 * Layout (redesign, approved mockup 2026-12-04):
 *   - Hero (cover, avatar, pills, actions, 4-stat strip) full width.
 *   - Sticky section nav chips below the hero; a chip opens its accordion
 *     section and scrolls to it.
 *   - Desktop (lg+): 2-column grid. Left 7/12 = the ten sections as a
 *     collapsed-by-default single-open accordion. Right 5/12 = sticky
 *     booking rail. Mobile: single column, sticky mobile CTA bar at bottom.
 *   - Every section carries a one-line summary in its header; empty sections
 *     show an honest empty state with a next step instead of rendering blank.
 *   - Messenger dock (desktop panel / mobile sheet) shared by header CTA + launcher.
 *
 * API integration notes (see bottom of file).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import ProfileJsonLd from '../components/ProfileJsonLd';
import JsonLd, { buildBreadcrumbList, buildFaqPage } from '../components/JsonLd';
import { buildPublicProfileDescription, getPublicSiteUrl } from '../utils/seoDescription';
import ProfileShareControls from '../components/helperProfile/ProfileShareControls';
import { Flag, GraduationCap, Wrench } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../api/axios';
import usePromotionVisitBeacon from '../hooks/usePromotionVisitBeacon';
import { useIsMobile } from '../hooks/useIsMobile';
import toast from 'react-hot-toast';
import { recordView } from '../hooks/useRecentlyViewed';
import { defaultProfileChatDestination } from '../components/helperProfile/chat/messengerDockState.js';
import ReportModal from '../components/ReportModal';
import MediaProfilePreview from '../components/media/MediaProfilePreview';

import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import CancellationStats from '../components/CancellationStats';
import {
  ProfileSkeleton,
  ProfileError,
  BackToTopButton,
} from '../components/PublicProfilePageChrome';

// Profile sections
import ServicesSection from '../components/helperProfile/ServicesSection';
import GallerySection from '../components/helperProfile/GallerySection';
import AvailabilitySection from '../components/helperProfile/AvailabilitySection';
import HoursSection from '../components/helperProfile/HoursSection';
import LocationSection from '../components/helperProfile/LocationSection';
import PoliciesSection from '../components/helperProfile/PoliciesSection';
import ReviewsSection from '../components/helperProfile/ReviewsSection';
import FAQSection from '../components/helperProfile/FAQSection';
import ProfileAccordion from '../components/helperProfile/ProfileAccordion';
import ProfileEmptyState from '../components/helperProfile/ProfileEmptyState';
import ProfileSectionNav from '../components/helperProfile/ProfileSectionNav';
import HelperProfileHero from '../components/helperProfile/HelperProfileHero';
import BookingRail from '../components/helperProfile/BookingRail';
import MobileProfileBar from '../components/helperProfile/MobileProfileBar';
import TrustSection from '../components/helperProfile/TrustSection';

// Chat
import PublicProfileMessenger from '../components/helperProfile/chat/PublicProfileMessenger.jsx';

// Dynamic blocks (Issue #35) - fetched client-side after static shell renders
import { PricingBlock } from '../components/helperProfile/DynamicBlocks';

// Types & API
import type { HelperProfileData, LoadingState, Service } from '../types/helperProfile';
import { fetchHelperAvailabilitySummary, fetchHelperProfile, getHelperProfileQrPngUrl } from '../api/helpers';
import type { HelperAvailabilitySummary } from '../api/helpers';
import {
  computeAboutSummary,
  computeAvailabilitySummary,
  computeAvailabilitySummaryFromHours,
  computeFaqSummary,
  computeGallerySummary,
  computeLocationSummary,
  computePoliciesSummary,
  computeReliabilitySummary,
  computeReviewsSummary,
  computeServicesSummary,
  computeSkillsSummary,
  computeTrustSummary,
  priceLineForServices,
} from '../utils/helperPublicProfile';
// Template system
import { ProfileTemplateRenderer, getTemplateBehavior } from '../components/profileTemplates/index';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';

// Accordion section ids, in display order.
const SECTION_IDS = [
  'about',
  'services',
  'availability',
  'location',
  'gallery',
  'trust',
  'skills',
  'reviews',
  'reliability',
  'faqs',
  'policies',
];

// ── Main page component ───────────────────────────────────────────────────────
const HelperBusinessProfilePage: React.FC<{ customerSnapshot?: HelperProfileData | null }> = ({ customerSnapshot = null }) => {
  const params = useParams<{ id: string; slug: string }>();
  // Root /:slug renders this page with a slug param (D-2361).
  const id = params.id || params.slug;
  const navigate = useNavigate();
  const routeLocation = useLocation();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  // Mobile/PWA M8: the sticky Book bar renders only below the shared 1024px
  // breakpoint (useIsMobile), not via the lg:hidden class, so it agrees with
  // the FAB colour and the chat fullscreen logic on tablets.
  const isMobile = useIsMobile();

  const [data, setData] = useState<HelperProfileData | null>(customerSnapshot);
  const [loadState, setLoadState] = useState<LoadingState>(customerSnapshot ? 'success' : 'idle');
  const [error, setError] = useState<string | null>(null);
  const [activeTemplate, setActiveTemplate] = useState<string>((customerSnapshot as any)?.activeTemplate || 'default');
  const [chatOpen, setChatOpen] = useState(false);
  const [savedHelperId, setSavedHelperId] = useState<number | null>(null);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const [savingHelper, setSavingHelper] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [guestSignInModalOpen, setGuestSignInModalOpen] = useState(false);
  const [chatDestination, setChatDestination] = useState<'helper' | 'oxsteed'>(defaultProfileChatDestination()); // provider, not OxSteed AI
  // Redesign: single-open accordion, all sections collapsed by default.
  const [openSection, setOpenSection] = useState<string | null>(null);
  const pendingScrollRef = useRef<string | null>(null);
  // Redesign: availability summary fetched once at page level (hero pill +
  // accordion summary + section share it); null until it loads or on failure.
  const [availabilitySummary, setAvailabilitySummary] = useState<HelperAvailabilitySummary | null>(null);

  // Set scroll-padding-top so section anchor links don't hide under sticky bars
  useEffect(() => {
    // Approximate: Navbar (~64px) + section nav (~40px) + a little breathing room
    const previous = document.documentElement.style.scrollPaddingTop;
    document.documentElement.style.scrollPaddingTop = '112px';
    return () => {
      document.documentElement.style.scrollPaddingTop = previous;
    };
  }, []);

  const loadProfile = useCallback(async (signal?: AbortSignal) => {
    setLoadState('loading');
    setError(null);

    try {
      const profileData = await fetchHelperProfile(id!, signal);
      if (signal?.aborted) return;
      setData(profileData);
      setActiveTemplate((profileData as any).activeTemplate || 'default');
      setLoadState('success');
    } catch (err) {
      if (signal?.aborted || (err as any)?.code === 'ERR_CANCELED') return;
      setError(t('helperProfile.chrome.unableToLoad'));
      setLoadState('error');
    }
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [loadProfile]);

  // Review P1-202: sub-resources (pricing, availability, slots, pay link) key
  // on the helper's user id, never on the vanity slug from the URL.
  const helperUuid: string | undefined = ((data as any)?.helper?.id as string | undefined) || id;
  // Review P1-204: honour the helper's "allow booking" switch in every Book CTA.
  const bookingAllowed = (data as any)?.helper?.allowBooking !== false;
  // Growth Center tracked-link visits (never for the owner's customer-view snapshot).
  usePromotionVisitBeacon('helper', customerSnapshot ? null : ((data as any)?.helper?.id as string | undefined));

  // One canonical URL per helper: the root /:slug when claimed (D-2361),
  // typed /helpers/<slug> only for an ambiguous duplicate (D-2363, server
  // canonicalPath decides). Typed/id/history URLs redirect forever.
  useEffect(() => {
    if (customerSnapshot || !id) return;
    const helper = (data as any)?.helper;
    if (!helper?.id) return;
    const canonicalPath = helper.canonicalPath || helper.profileUrl
      || (helper.profileSlug ? `/${helper.profileSlug}` : `/helpers/${helper.id}`);
    if (routeLocation.pathname !== canonicalPath) {
      navigate(`${canonicalPath}${window.location.search}${window.location.hash}`, { replace: true });
    }
  }, [customerSnapshot, data, id, routeLocation.pathname, navigate]);

  // Track this profile in the client-side "recently viewed" store so the
  // home and discover pages can resume where the user left off.
  useEffect(() => {
    if (!data?.helper || !helperUuid) return;
    const canonicalPath = (data.helper as any).canonicalPath || (data.helper as any).profileUrl
      || ((data.helper as any).profileSlug ? `/${(data.helper as any).profileSlug}` : `/helpers/${helperUuid}`);
    recordView('helpers', {
      id: helperUuid,
      title: data.helper.businessName || data.helper.ownerName || '',
      subtitle: '',
      image: data.helper.avatar || null,
      href: canonicalPath,
    });
  }, [data, helperUuid]);

  useEffect(() => {
    if (!helperUuid || !(data as any)?.helper?.id) return;
    let cancelled = false;
    // Recipient's public QR pay link; the rail shows a Pay button when present.
    api
      .get(`/qr-payments/public/user/${encodeURIComponent(helperUuid)}/pay-code`)
      .then((res) => {
        if (!cancelled && res.data?.pay_url) setPayUrl(res.data.pay_url);
      })
      .catch(() => {
        /* no pay link; the Pay button stays hidden */
      });
    return () => { cancelled = true; };
  }, [helperUuid, data]);

  useEffect(() => {
    if (!user || !id) {
      setSavedHelperId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data: saved } = await api.get('/life/saved-helpers');
        if (cancelled) return;
        const match = (saved.saved_helpers || []).find((item: any) => String(item.helper_id) === String(helperUuid));
        setSavedHelperId(match?.id ?? null);
      } catch {
        if (!cancelled) setSavedHelperId(null);
      }
    })();
    return () => { cancelled = true; };
  }, [helperUuid, user]);

  // Redesign: fetch the availability summary once so the hero pill, the
  // accordion summary, and the section share one request. The section
  // fetches on its own when opened if this request failed (preloaded null).
  useEffect(() => {
    if (customerSnapshot || !helperUuid || !(data as any)?.helper?.id) return;
    let cancelled = false;
    fetchHelperAvailabilitySummary(helperUuid)
      .then((result) => {
        if (!cancelled) setAvailabilitySummary(result);
      })
      .catch(() => {
        /* keep null; AvailabilitySection fetches on its own when opened */
      });
    return () => { cancelled = true; };
  }, [customerSnapshot, helperUuid, data]);

  // Service selection - placeholder for routing to booking flow
  const handleSelectService = useCallback(
    (service: Service) => {
      const hint = encodeURIComponent(service.name || '');
      navigate(`/book/${helperUuid}?serviceHint=${hint}`);
    },
    [helperUuid, navigate]
  );

  const handleBookNow = useCallback(() => {
    const params = new URLSearchParams({
      helperName: data?.helper.businessName || '',
    });
    navigate(`/book/${helperUuid}?${params.toString()}`);
  }, [helperUuid, data, navigate]);

  const handlePostJobPublic = useCallback(() => {
    const params = new URLSearchParams({
      helperId: helperUuid!,
      helperName: data?.helper.businessName || '',
    });
    navigate(`/post-job?${params.toString()}`);
  }, [helperUuid, data, navigate]);

  const handleTemplatePrimaryAction = useCallback(() => {
    if (!LAUNCH_VISIBILITY.specializedProfileTemplates) {
      handleBookNow();
      return;
    }
    const behavior = getTemplateBehavior(activeTemplate);
    if (behavior.primaryIntent === 'maintenance_request') {
      const params = new URLSearchParams({
        helperId: helperUuid!,
        helperName: data?.helper.businessName || '',
        mode: 'maintenance_request',
      });
      navigate(`/post-job?${params.toString()}`);
      return;
    }
    if (behavior.primaryIntent === 'tool_rental') {
      navigate('/tool-rentals');
      return;
    }
    handleBookNow();
  }, [activeTemplate, data, handleBookNow, id, navigate]);

  const handleToggleSavedHelper = useCallback(async () => {
    if (!id) return;
    if (!user) {
      navigate('/login', { state: { from: `/helpers/${id}` } });
      return;
    }
    if (String(user.id) === String(helperUuid)) {
      toast.error(t('helperProfile.header.cannotSaveSelf'));
      return;
    }
    setSavingHelper(true);
    try {
      if (savedHelperId) {
        await api.delete(`/life/saved-helpers/${savedHelperId}`);
        setSavedHelperId(null);
        toast.success(t('helperProfile.header.removedSavedHelper', { name: data?.helper?.businessName || data?.helper?.ownerName || '' }));
      } else {
        const { data: saved } = await api.post('/life/saved-helpers', {
          helper_id: id,
        });
        setSavedHelperId(saved.id);
        toast.success(t('helperProfile.header.addedSavedHelper', { name: data?.helper?.businessName || data?.helper?.ownerName || '' }));
      }
    } catch {
      toast.error(t('helperProfile.header.saveHelperFailed'));
    } finally {
      setSavingHelper(false);
    }
  }, [data, id, navigate, savedHelperId, t, user]);

  const openMessengerDock = useCallback(() => {
    if (user) {
      setChatOpen(true);
      return;
    }
    const allow = data?.helper?.allowGuestContact !== false;
    if (allow) {
      setChatOpen(true);
    } else {
      setGuestSignInModalOpen(true);
    }
  }, [user, data?.helper?.allowGuestContact]);

  const handleMessageHelper = useCallback(() => {
    setChatDestination('helper');
    openMessengerDock();
  }, [openMessengerDock]);

  const handleOpenChat = useCallback(() => {
    openMessengerDock();
  }, [openMessengerDock]);

  // ── Accordion open/scroll ──────────────────────────────────────────────────
  const handleNavSelect = useCallback((sectionId: string) => {
    pendingScrollRef.current = sectionId;
    setOpenSection(sectionId);
  }, []);

  const toggleSection = useCallback((sectionId: string) => {
    setOpenSection((current) => (current === sectionId ? null : sectionId));
  }, []);

  // Scroll to the section after the accordion body renders (nav chip or #hash).
  useEffect(() => {
    if (!openSection || pendingScrollRef.current !== openSection) return;
    pendingScrollRef.current = null;
    document.getElementById(openSection)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [openSection]);

  // Deep link: #services (or any section id) opens that section on load.
  useEffect(() => {
    if (loadState !== 'success' || !data) return;
    const hash = window.location.hash.replace('#', '');
    if (hash && SECTION_IDS.includes(hash)) handleNavSelect(hash);
  }, [loadState, data, handleNavSelect]);

  // ── Render states ──────────────────────────────────────────────────────────
  if (loadState === 'loading' || loadState === 'idle') {
    return (
      <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-white">
        <Navbar />
        <ProfileSkeleton />
      </div>
    );
  }

  if (loadState === 'error' || !data) {
    return (
      <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-white">
        <Navbar />
        <main className="py-16">
          <ProfileError
            message={error ?? 'Unknown error'}
            onRetry={() => loadProfile()}
          />
        </main>
        <Footer />
      </div>
    );
  }

  const { helper, services, gallery, location, policies, reviews, faqs, visibility, chatSession } =
    data;

  // SEO (Track P): ProfessionalService + BreadcrumbList + FAQPage, all from
  // loaded profile data only. areaServed is omitted when the profile has no
  // city/state; the pre-existing ProfileJsonLd Person block is left intact
  // (removing shipped SEO is out of this track's scope).
  const helperSeoName = helper.businessName || helper.ownerName;
  const helperCanonicalPath = (helper as any).canonicalPath || (helper as any).profileUrl || ((helper as any).profileSlug ? `/${(helper as any).profileSlug}` : `/helpers/${helperUuid}`);
  const helperSeoUrl = `${getPublicSiteUrl()}${helperCanonicalPath}`;
  const helperSeoKnowsAbout = [
    ...(helper.categories || []),
    ...(services || []).map((s: any) => s.name).filter(Boolean),
  ].slice(0, 24);
  const helperSeoService = {
    '@context': 'https://schema.org',
    '@type': 'ProfessionalService',
    name: helperSeoName,
    description: helper.bio || helper.tagline || undefined,
    url: helperSeoUrl,
    areaServed: (helper.city || helper.state)
      ? { '@type': 'AdministrativeArea', name: [helper.city, helper.state].filter(Boolean).join(', ') }
      : undefined,
    knowsAbout: helperSeoKnowsAbout.length ? helperSeoKnowsAbout : undefined,
    hasOfferCatalog: (services || []).length > 0
      ? {
          '@type': 'OfferCatalog',
          name: 'Services',
          itemListElement: (services || []).slice(0, 20).map((s: any) => ({
            '@type': 'Offer',
            itemOffered: { '@type': 'Service', name: s.name },
          })),
        }
      : undefined,
  };
  const helperSeoBreadcrumb = buildBreadcrumbList([
    { name: 'Home', url: `${getPublicSiteUrl()}/` },
    { name: 'Helpers', url: `${getPublicSiteUrl()}/helpers` },
    { name: helperSeoName, url: helperSeoUrl },
  ]);
  const helperSeoFaq = visibility?.faqs ? buildFaqPage(faqs) : null;

  const isGuestVisitor = !user;
  const templateBehavior = getTemplateBehavior(
    LAUNCH_VISIBILITY.specializedProfileTemplates ? activeTemplate : 'default',
  );

  // ── Template override: non-default templates replace the page interior ─────
  if (LAUNCH_VISIBILITY.specializedProfileTemplates && activeTemplate && activeTemplate !== 'default') {
    return (
      <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-white">
        {!customerSnapshot && <PageMeta
          title={helper.businessName || helper.ownerName}
          description={buildPublicProfileDescription({
            displayName: helper.businessName || helper.ownerName,
            tagline: helper.tagline,
            bio: helper.bio,
            city: helper.city,
            state: helper.state,
            entityLabel: 'helper',
          })}
          image={helper.coverImage || helper.avatar}
          url={`${getPublicSiteUrl()}${helperCanonicalPath}`}
          type="profile"
        />}
        {!customerSnapshot && <JsonLd data={helperSeoService} />}
        {!customerSnapshot && <JsonLd data={helperSeoBreadcrumb} />}
        {!customerSnapshot && <JsonLd data={helperSeoFaq} />}
        <Navbar />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-2">
          <ProfileShareControls
            shareUrl={`${getPublicSiteUrl()}${helperCanonicalPath}`}
            shareTitle={helper.businessName || helper.ownerName}
          />
        </div>
        <ProfileTemplateRenderer slug={activeTemplate} profileData={data} />
        <Footer />
      </div>
    );
  }

  // ── Redesign derived values ────────────────────────────────────────────────
  const locale = i18n.resolvedLanguage || i18n.language;
  const displayName = helper.businessName || helper.ownerName;
  const shareUrl = `${getPublicSiteUrl()}${helperCanonicalPath}`;
  const shareTitle = helper.businessName || helper.ownerName;
  const qrImageUrl = getHelperProfileQrPngUrl(helperUuid!);
  // Book shows when the helper accepts bookings and has a service to book,
  // or the template allows booking without one (same rule CTASection used).
  const showBook = bookingAllowed && ((services?.length ?? 0) > 0 || !!templateBehavior.allowPrimaryWithoutServices);
  const mobilePriceLine = priceLineForServices(services, t, locale);

  const summaries = {
    about: computeAboutSummary(helper, t),
    services: computeServicesSummary(services, t, locale),
    availability: customerSnapshot
      ? computeAvailabilitySummaryFromHours(data.hours || [], t)
      : computeAvailabilitySummary(availabilitySummary, t, locale),
    location: computeLocationSummary(location, t),
    gallery: computeGallerySummary(gallery, t),
    trust: computeTrustSummary(helper, t),
    skills: computeSkillsSummary(helper, t),
    reviews: computeReviewsSummary(helper, t),
    reliability: computeReliabilitySummary(helper, t),
    faqs: computeFaqSummary(faqs, t),
    policies: computePoliciesSummary(policies, t),
  };

  // Section nav: the mockup's six chips (D-1229); the other sections are
  // reached by scrolling the accordion.
  const navItems = [
    { id: 'about', label: t('helperProfile.redesign.sections.about') },
    ...(visibility?.services
      ? [{ id: 'services', label: t('helperProfile.redesign.sections.services'), count: (services || []).length }]
      : []),
    ...(visibility?.hours
      ? [{ id: 'availability', label: t('helperProfile.redesign.sections.availability') }]
      : []),
    { id: 'location', label: t('helperProfile.redesign.sections.location') },
    { id: 'trust', label: t('helperProfile.redesign.sections.trust') },
    { id: 'reviews', label: t('helperProfile.redesign.sections.reviews'), count: helper.reviewCount },
  ];

  const skillCount = (helper.skills?.length ?? 0) + (helper.skillBadges?.length ?? 0);
  const hasSkills = skillCount > 0;
  const hasPolicies = (policies?.length ?? 0) > 0;

  return (
    <div className="min-h-screen bg-white dark:bg-gray-950 text-gray-900 dark:text-white">
      {!customerSnapshot && <PageMeta
        title={helper.businessName || helper.ownerName}
        description={buildPublicProfileDescription({
          displayName: helper.businessName || helper.ownerName,
          tagline: helper.tagline,
          bio: helper.bio,
          city: helper.city,
          state: helper.state,
          entityLabel: 'helper',
        })}
        image={helper.coverImage || helper.avatar}
        url={`${getPublicSiteUrl()}${helperCanonicalPath}`}
        type="profile"
      />}
      {!customerSnapshot && <ProfileJsonLd
        variant="helper"
        helperId={helperUuid!}
        helper={helper}
        location={location}
        services={services}
      />}
      {!customerSnapshot && <JsonLd data={helperSeoService} />}
      {!customerSnapshot && <JsonLd data={helperSeoBreadcrumb} />}
      {!customerSnapshot && <JsonLd data={helperSeoFaq} />}
      <Navbar />

      {/* Helper hero — cover, pills, actions, 4-stat strip */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <HelperProfileHero
          helper={helper}
          location={location}
          isSaved={!!savedHelperId}
          savingHelper={savingHelper}
          showBook={showBook}
          primaryCtaLabel={templateBehavior.primaryCta}
          onMessageHelper={handleMessageHelper}
          onBookNow={handleTemplatePrimaryAction}
          onToggleSaved={handleToggleSavedHelper}
        />
      </div>

      {/* Page body */}
      <main
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6"
        id="main-content"
      >
        {/* Sticky section nav */}
        <ProfileSectionNav items={navItems} openId={openSection} onSelect={handleNavSelect} />

        <div className="flex flex-col lg:grid lg:grid-cols-12 gap-8 mt-6">
          {/* ── Left column: accordion sections ──────────────── */}
          <div className="lg:col-span-7 space-y-4">
            <ProfileAccordion
              id="about"
              title={t('helperProfile.redesign.sections.about')}
              summary={summaries.about}
              open={openSection === 'about'}
              onToggle={toggleSection}
            >
              {helper.bio ? (
                <p className="text-fg-gray dark:text-gray-300 text-sm leading-relaxed">{helper.bio}</p>
              ) : (
                <ProfileEmptyState
                  title={t('helperProfile.redesign.about.emptySummary')}
                  body={t('helperProfile.redesign.about.emptyBody', { name: displayName })}
                  actionLabel={t('helperProfile.redesign.about.askExperience')}
                  onAction={handleMessageHelper}
                />
              )}
            </ProfileAccordion>

            {visibility?.services && (
              <ProfileAccordion
                id="services"
                title={t('helperProfile.redesign.sections.services')}
                summary={summaries.services}
                open={openSection === 'services'}
                onToggle={toggleSection}
              >
                {(services?.length ?? 0) > 0 ? (
                  <ServicesSection
                    bare
                    services={services}
                    onSelectService={handleSelectService}
                  />
                ) : (
                  <ProfileEmptyState
                    title={t('helperProfile.redesign.services.emptyTitle')}
                    body={t('helperProfile.redesign.services.emptyBody', { name: displayName })}
                    actionLabel={t('helperProfile.header.message')}
                    onAction={handleMessageHelper}
                  />
                )}
                {/* ── Dynamic blocks (Issue #35) ── fetched client-side after page load ── */}
                {!customerSnapshot && <div className="mt-5"><PricingBlock helperId={helperUuid!} /></div>}
              </ProfileAccordion>
            )}

            {visibility?.hours && id && (
              <ProfileAccordion
                id="availability"
                title={t('helperProfile.redesign.sections.availability')}
                summary={summaries.availability}
                open={openSection === 'availability'}
                onToggle={toggleSection}
              >
                {customerSnapshot
                  ? <HoursSection bare hours={data.hours || []} />
                  : <AvailabilitySection bare helperId={helperUuid} preloaded={availabilitySummary} />}
              </ProfileAccordion>
            )}

            <ProfileAccordion
              id="location"
              title={t('helperProfile.redesign.sections.location')}
              summary={summaries.location}
              open={openSection === 'location'}
              onToggle={toggleSection}
            >
              <LocationSection bare location={location} customerSnapshot={Boolean(customerSnapshot)} />
            </ProfileAccordion>

            {visibility?.gallery && (
              <ProfileAccordion
                id="gallery"
                title={t('helperProfile.redesign.sections.gallery')}
                summary={summaries.gallery}
                open={openSection === 'gallery'}
                onToggle={toggleSection}
              >
                {(gallery?.length ?? 0) > 0 ? (
                  <GallerySection bare images={gallery} />
                ) : (
                  <ProfileEmptyState
                    title={t('helperProfile.redesign.gallery.emptyTitle')}
                    body={t('helperProfile.redesign.gallery.emptyBody', { name: displayName })}
                    actionLabel={t('helperProfile.header.message')}
                    onAction={handleMessageHelper}
                  />
                )}
              </ProfileAccordion>
            )}

            <ProfileAccordion
              id="trust"
              title={t('helperProfile.redesign.sections.trust')}
              summary={summaries.trust}
              open={openSection === 'trust'}
              onToggle={toggleSection}
            >
              <TrustSection helper={helper} />
            </ProfileAccordion>

            <ProfileAccordion
              id="skills"
              title={t('helperProfile.redesign.sections.skills')}
              summary={summaries.skills}
              open={openSection === 'skills'}
              onToggle={toggleSection}
            >
              {hasSkills ? (
                <div className="space-y-5">
                  {helper.skillBadges && helper.skillBadges.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <GraduationCap size={14} className="text-fg-orange-muted" />
                        {t('helperProfile.skillBadges')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {helper.skillBadges.map((b: { id: string; label: string; category: string }) => (
                          <span
                            key={b.id}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-orange-500/10 text-fg-orange-muted border border-line-orange-500/60"
                          >
                            <GraduationCap size={12} />
                            {b.label}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {helper.skills && helper.skills.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <Wrench size={14} className="text-fg-orange-muted" />
                        {t('helperProfile.skillsTitle')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {helper.skills.map((s: string) => (
                          <span
                            key={s}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-surf-gray-800 text-fg-gray-strong border border-line-gray-700"
                          >
                            {s}
                            {(helper.skillEndorsements?.[s] ?? 0) > 0 && (
                              <span className="text-fg-gray-muted font-normal">
                                {t('helperG4.endorsements.publicCount', { count: helper.skillEndorsements?.[s] ?? 0 })}
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <ProfileEmptyState
                  title={t('helperProfile.redesign.skills.emptyTitle')}
                  body={t('helperProfile.redesign.skills.emptyBody', { name: displayName })}
                  actionLabel={t('helperProfile.header.message')}
                  onAction={handleMessageHelper}
                />
              )}
            </ProfileAccordion>

            <ProfileAccordion
              id="reviews"
              title={t('helperProfile.redesign.sections.reviews')}
              summary={summaries.reviews}
              open={openSection === 'reviews'}
              onToggle={toggleSection}
            >
              <ReviewsSection
                bare
                reviews={reviews}
                overallRating={helper.rating}
                totalCount={helper.reviewCount}
              />
            </ProfileAccordion>

            <ProfileAccordion
              id="reliability"
              title={t('helperProfile.redesign.sections.reliability')}
              summary={summaries.reliability}
              open={openSection === 'reliability'}
              onToggle={toggleSection}
            >
              {/* Review P1-6-F01: key on the resolved helper UUID, never the
                  vanity slug from the URL (the stats table is keyed by UUID). */}
              {!customerSnapshot && id && (helper.jobsCompleted || 0) > 0 ? (
                <CancellationStats
                  userId={helperUuid}
                  type="helper"
                  showDetails={true}
                />
              ) : (helper.jobsCompleted || 0) > 0 ? (
                // Snapshot preview: live panels are omitted, so the panel
                // shows the same completion/reply figures as the summary.
                <p className="text-sm text-fg-gray dark:text-gray-300">{summaries.reliability}</p>
              ) : (
                <ProfileEmptyState
                  title={t('helperProfile.redesign.reliability.emptyTitle')}
                  body={t('helperProfile.redesign.reliability.emptyBody')}
                />
              )}
            </ProfileAccordion>

            {visibility?.faqs && (
              <ProfileAccordion
                id="faqs"
                title={t('helperProfile.redesign.sections.faqs')}
                summary={summaries.faqs}
                open={openSection === 'faqs'}
                onToggle={toggleSection}
              >
                {(faqs?.length ?? 0) > 0 ? (
                  <FAQSection bare faqs={faqs} />
                ) : (
                  <ProfileEmptyState
                    title={t('helperProfile.redesign.faqs.emptyTitle')}
                    body={t('helperProfile.redesign.faqs.emptyBody', { name: displayName })}
                    actionLabel={t('helperProfile.header.message')}
                    onAction={handleMessageHelper}
                  />
                )}
              </ProfileAccordion>
            )}

            {hasPolicies && (
              <ProfileAccordion
                id="policies"
                title={t('helperProfile.redesign.sections.policies')}
                summary={summaries.policies}
                open={openSection === 'policies'}
                onToggle={toggleSection}
              >
                <PoliciesSection bare policies={policies} />
              </ProfileAccordion>
            )}

            <MediaProfilePreview
              handle={(helper as any).profile_slug || (helper as any).profileSlug || id || ''}
            />

            {/*
              Bottom padding so mobile CTA bar + launcher + iOS home indicator
              don't obscure the last section. h-32 = 128px covers:
                CTA bar ~92px + launcher ~80px + safe area ~34px
            */}
            <div className="h-32 lg:hidden" aria-hidden="true" />
          </div>

          {/* ── Right column: booking rail (desktop) ─────────── */}
          <aside
            className="hidden lg:flex lg:col-span-5 flex-col gap-5"
            aria-label={t('businessProfile.bookAndChatAria')}
          >
            {/* Sticky wrapper: scroll internally so a tall rail fits below navbar + nav */}
            <div className="sticky top-[8rem] max-h-[calc(100vh-8rem)] flex flex-col gap-5 overflow-y-auto overscroll-contain">
              {customerSnapshot
                ? <p className="text-sm text-fg-gray-muted dark:text-gray-400">{t('adminProfileVisibility.customerLivePanelsOmitted')}</p>
                : (
                  <BookingRail
                    helper={helper}
                    services={services}
                    location={location}
                    shareUrl={shareUrl}
                    shareTitle={shareTitle}
                    qrImageUrl={qrImageUrl}
                    payUrl={payUrl}
                    isSaved={!!savedHelperId}
                    savingHelper={savingHelper}
                    showBook={showBook}
                    primaryCtaLabel={templateBehavior.primaryCta}
                    onMessageHelper={handleMessageHelper}
                    onBookNow={handleTemplatePrimaryAction}
                    onToggleSaved={handleToggleSavedHelper}
                    onPostJobPublic={handlePostJobPublic}
                  />
                )}
            </div>
          </aside>
        </div>

        {/* Quiet footer report link (signed-in visitors only, D-1225). */}
        {user && (
          <div className="mt-8 text-center">
            <button
              type="button"
              onClick={() => setReportModalOpen(true)}
              className="text-sm text-fg-gray-muted hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 underline underline-offset-2"
              aria-label={t('reportModal.reportUser', { name: helper.businessName })} data-track="ui.62d44cb5c8.1"
            >
              <Flag size={14} className="inline-block mr-1.5 -mt-0.5" aria-hidden />
              {t('helperProfile.redesign.report.footerLink')}
            </button>
          </div>
        )}
      </main>

      <Footer />

      {/*
        ── Mobile: sticky bottom CTA bar ──────────────────────────
        Brand-orange primary (green is reserved for verified/online/
        available). When booking is not allowed the bar is Message only.
      */}
      {isMobile && (
        <MobileProfileBar
          showBook={showBook}
          primaryCtaLabel={templateBehavior.primaryCta}
          priceMain={mobilePriceLine.main}
          ratingText={
            (helper.reviewCount || 0) > 0
              ? `${(helper.rating || 0).toFixed(1)} · ${t('helperProfile.reviews.reviewCount', { count: helper.reviewCount })}`
              : t('helperProfile.cta.noReviews')
          }
          onBookNow={handleTemplatePrimaryAction}
          onMessageHelper={handleMessageHelper}
          onOpenChat={handleOpenChat}
        />
      )}

      {!customerSnapshot && <PublicProfileMessenger
        open={chatOpen}
        onOpen={handleOpenChat}
        onClose={() => setChatOpen(false)}
        session={chatSession}
        helperName={helper.businessName}
        helperId={helper.id}
        avatarUrl={helper.avatar}
        avatarShape="round"
        isGuest={isGuestVisitor}
        allowLiveChat={helper.allowLiveChat}
        allowGuestContact={helper.allowGuestContact !== false}
        destination={chatDestination}
        onDestinationChange={setChatDestination}
        entityKind="helper"
        verified={Boolean(helper.verified)}
        trustStats={{
          rating: (helper.reviewCount || 0) > 0 ? (helper.rating || 0).toFixed(1) : null,
          reviewCount: helper.reviewCount || null,
          jobsDone: helper.jobsCompleted || null,
          years: helper.memberSince
            ? Math.max(0, Math.floor((Date.now() - new Date(helper.memberSince).getTime()) / 31557600000)) || null
            : null,
        }}
      />}

      {guestSignInModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guest-signin-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-6 shadow-xl">
            <h2 id="guest-signin-title" className="text-lg font-semibold text-fg-white mb-2">
              {t('helperProfile.guestSignInTitle', { name: helper.businessName })}
            </h2>
            <p className="text-sm text-fg-gray-muted mb-6">
              {t('helperProfile.guestSignInBody')}
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Link
                to="/login"
                className="flex-1 text-center py-2.5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors"
              >
                {t('auth.signIn')}
              </Link>
              <Link
                to="/join"
                className="flex-1 text-center py-2.5 rounded-xl border border-line-gray-600 text-fg-gray-strong font-semibold text-sm hover:bg-surf-gray-800 transition-colors"
              >
                {t('nav.register')}
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setGuestSignInModalOpen(false)}
              className="mt-4 w-full text-sm text-fg-gray-muted hover:text-fg-gray" data-track="ui.62d44cb5c8.2"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {reportModalOpen && (
        <ReportModal
          userId={helper.id}
          userName={helper.businessName}
          onClose={() => setReportModalOpen(false)}
          onSuccess={() => setReportModalOpen(false)}
        />
      )}

      <BackToTopButton />
    </div>
  );
};

export default HelperBusinessProfilePage;

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * API INTEGRATION NOTES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * 1. PROFILE DATA  GET /api/helpers/:id/profile
 *    Returns: HelperProfile, services, gallery, hours, location, policies, faqs
 *    Replace: mock import in loadProfile()
 *
 * 2. REVIEWS       GET /api/helpers/:id/reviews?page=1&limit=10
 *    Supports pagination. Add a `nextPage` cursor to ReviewsSection props.
 *
 * 3. CHAT SESSION  POST /api/chat/sessions  { helperId }
 *    Returns: ChatSession with id, initialMessages, statuses
 *    Then connect via Socket.io: socket.join(session.id)
 *    Incoming events:
 *      - chat:message   → append ChatMessage to timeline
 *      - chat:event     → append TimelineEvent (booking, handoff, etc.)
 *      - chat:typing    → set typing indicator
 *      - chat:status    → update helperStatus / oxsteedStatus
 *
 * 4. SEND MESSAGE  POST /api/chat/sessions/:sessionId/messages  { content, attachments }
 *    Replace: the setTimeout mock in ChatPanel.handleSend()
 *
 * 5. BOOKING CTA   Navigate to /book/:helperId?service=:serviceId
 *    Replace: handleBookNow and handleSelectService callbacks
 *
 * 6. AUTH CONTEXT  Wrap page with useAuth() to pass userId to chat session
 *    so messages are attributed to the logged-in customer.
 *
 * 7. SEO / META    Add react-helmet-async <title> and <meta> tags using
 *    helper.businessName, helper.tagline, and helper.coverImage.
 * ─────────────────────────────────────────────────────────────────────────────
 */
