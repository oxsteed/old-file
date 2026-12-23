// client/src/pages/BusinessProfilePage.jsx
//
// Public-facing business profile page.
// URLs: /:slug (canonical), /b/:businessId, /businesses/public/:businessId and
// /business/:id - one canonical renderer for every public business URL
// (GV-1). No auth required to view.
//
// Layout is intentionally identical to HelperBusinessProfilePage.tsx.
// Business API data is mapped to the HelperProfileData shape so all the
// same shared components (BusinessHeader, ServicesSection, ReviewsSection,
// ChatPanel, DynamicBlocks, etc.) render without modification.

import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Flag } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import UserReputationCard from '../components/UserReputationCard';
import ReportModal from '../components/ReportModal';

import Navbar from '../components/Navbar';
import SectionLoadError from '../components/SectionLoadError';
import { registerStickyBar } from '../utils/stickyBarRegistry';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import ProfileJsonLd from '../components/ProfileJsonLd';
import JsonLd, { buildBreadcrumbList, buildFaqPage } from '../components/JsonLd';
import { buildPublicProfileDescription, getPublicSiteUrl } from '../utils/seoDescription';
import ProfileShareControls from '../components/helperProfile/ProfileShareControls';
import {
  ProfileSkeleton,
  ProfileError,
  BackToTopButton,
  SectionNav,
} from '../components/PublicProfilePageChrome';

// Profile section components (same set as HelperBusinessProfilePage)
import BusinessHeader from '../components/helperProfile/BusinessHeader';
import ServicesSection from '../components/helperProfile/ServicesSection';
import GallerySection from '../components/helperProfile/GallerySection';
import HoursSection from '../components/helperProfile/HoursSection';
import LocationSection from '../components/helperProfile/LocationSection';
import PoliciesSection from '../components/helperProfile/PoliciesSection';
import ReviewsSection from '../components/helperProfile/ReviewsSection';
import FAQSection from '../components/helperProfile/FAQSection';
import CTASection from '../components/helperProfile/CTASection';
import PublicProfileMessenger from '../components/helperProfile/chat/PublicProfileMessenger.jsx';

import api from '../api/axios';
import usePromotionVisitBeacon from '../hooks/usePromotionVisitBeacon';
import { useIsMobile } from '../hooks/useIsMobile';
import { getBusinessPublicProfile } from '../api/businesses';
import { getPublicPropertyOperations } from '../api/propertyOperations';
import { getPublicTradesOperations } from '../api/tradesOperations';
import { getPublicBeautyOperations } from '../api/beautyOperations';
import { getPublicCreativeOperations } from '../api/creativeOperations';
import { getPublicProfessionalOperations } from '../api/professionalOperations';
import { getPublicContinuityOperations } from '../api/continuityOperations';
import { ProfileTemplateRenderer, getTemplateBehavior } from '../components/profileTemplates/index';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { businessProfilePath } from '../utils/profileUrls';

// ── Data mapping helpers ──────────────────────────────────────────────────────

function buildBadges(business, t) {
  const badges = [];
    if (business.is_business_verified)
      badges.push({ id: 'biz', label: t('businessProfile.badgeBusinessVerified', 'Business Verified'), icon: 'shield-check', color: 'blue' });
    return badges;
}

/**
 * Maps the raw API response from GET /api/businesses/:id/public
 * to the HelperProfileData shape expected by the shared components.
 */
function mapToHelperProfileData(profile, t) {
  const { business, services, reviews, gallery, faqs, policies, hours } = profile;

  const helper = {
    // GV-5: the public payload no longer carries the owner's user id. Owner
    // features (status, reputation, report, Pay, messenger booking) use
    // business-scoped endpoints keyed on business.id instead.
    id:            business.owner_id || null,
    businessName:  business.business_name,
    ownerName:     business.owner_name || business.business_name,
    tagline:       business.profile_headline || '',
    bio:           business.description || business.bio_short || '',
    avatar:        business.logo_url || business.owner_photo || '',
    coverImage:    business.cover_photo_url || '',
    rating:        parseFloat(business.avg_rating) || 0,
    reviewCount:   parseInt(business.total_reviews, 10) || 0,
    jobsCompleted: parseInt(business.completed_jobs_count, 10) || 0,
    memberSince:   business.member_since,
        verified:      !!business.is_business_verified,
    responseTime:  '',
    responseRate:  0,
    badges:        buildBadges(business, t),
    categories:    business.business_type ? [business.business_type] : [],
    city:          business.address_city || '',
    state:         business.address_state || '',
    allowGuestContact:
      typeof business.allow_guest_contact === 'boolean'
        ? business.allow_guest_contact
        : true,
    allowLiveChat: business.allow_live_chat !== false,
  };

  // GV-4: per-section visibility chosen by the business (server also omits
  // hidden sections from the payload; default visible for older responses).
  const sections = {
    services: business.show_services !== false,
    faqs:     business.show_faqs !== false,
    policies: business.show_policies !== false,
    gallery:  business.show_gallery !== false,
    hours:    business.show_hours !== false,
  };

  const mappedServices = (services || []).map(s => ({
    id:          String(s.id),
    name:        s.name,
    description: s.description || '',
    price:       parseFloat(s.price) || 0,
    priceUnit:   s.price_unit || 'flat',
    currency:    s.currency || business.currency || undefined,
    duration:    s.duration || '',
    popular:     !!s.popular,
    category:    s.category || 'General',
  }));

  const mappedGallery = (gallery || []).map(g => ({
    id:      String(g.id),
    url:     g.url,
    alt:     g.alt || g.caption || t('businessProfile.galleryAlt'),
    caption: g.caption || '',
    type:    'photo',
  }));

  const mappedReviews = (reviews || []).map(r => ({
    id:          String(r.id),
    authorName:  `${r.first_name} ${(r.last_name || '')[0] || ''}.`,
    rating:      r.rating,
    date:        r.created_at,
    serviceUsed: '',
    content:     r.comment || '',
    helpfulCount:0,
    verified:    true,
    helperReply: r.response ? { content: r.response, date: r.response_at } : undefined,
  }));

  const mappedFaqs = (faqs || []).map(f => ({
    id:       String(f.id),
    question: f.question,
    answer:   f.answer,
  }));

  const mappedPolicies = (policies || []).map(p => ({
    id:      String(p.id),
    title:   p.title,
    content: p.content,
    icon:    p.icon || 'file-text',
  }));

  const location = {
    city:          business.address_city  || '',
    state:         business.address_state || '',
    zip:           '',
    serviceRadius: business.service_radius_miles || 10,
    radiusUnit:    'miles',
    servesRemotely:false,
    serviceLat:    business.service_lat ?? null,
    serviceLng:    business.service_lng ?? null,
  };

  // Hours: mapped from business_hours table (Phase 3 business content)
  // Convert day_of_week (0-6) to day names expected by HoursSection
  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const mappedHours = (hours || []).map(h => {
    const startTime = h.start_time || null;
    const endTime = h.end_time || null;
    return {
      day:    DAY_NAMES[h.day_of_week] || 'Sunday',
      open:   startTime || '',
      close:  endTime || '',
      // A day with no start/end times is treated as closed: it must never
      // render as "00:00 - 00:00".
      closed: h.is_closed || !startTime || !endTime,
    };
  });

  const chatSession = {
    id:            `session_business_${business.id}`,
    destination:   'business',
    status:        'ai_assistant',
    helperStatus:  'ai_assistant',
    oxsteedStatus: 'ai_assistant',
    timeline:      [],
    typing:        null,
  };

  return {
    helper,
    services:    mappedServices,
    gallery:     mappedGallery,
    reviews:     mappedReviews,
    faqs:        mappedFaqs,
    policies:    mappedPolicies,
    location,
    hours:       mappedHours,
    chatSession,
    sections,
    profileSlug: business.profile_slug || null,
    // Extras not in HelperProfileData - kept for supplementary sections
    team:    profile.team || [],
    bizId:   business.id,
    phone:   business.phone,
    website: business.website,
    // Canonical public URL path for this business, vanity-slug aware
    // (server computes `/:slug` when claimed, else `/businesses/public/:id`).
    profileUrl: business.profileUrl || businessProfilePath({ businessId: business.id }),
  };
}

// ── Team section (business-specific supplement) ───────────────────────────────
function TeamSection({ team }) {
  const { t } = useTranslation();
  if (!team || team.length === 0) return null;

  function roleLabel(member) {
    if (member.role === 'manager') return t('businessProfile.manager');
    if (member.role === 'owner') return t('businessProfile.owner');
    return t('businessProfile.representative');
  }

  function getInitials(first, last, roleText) {
    const fromName = `${(first || '')[0] || ''}${(last || '')[0] || ''}`.toUpperCase();
    if (fromName) return fromName;
    return (roleText || '?').slice(0, 1).toUpperCase();
  }

  return (
    <section
      aria-labelledby="team-heading"
      className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5"
      id="team"
    >
      <h2 id="team-heading" className="text-base font-semibold text-fg-white mb-4">
        {t('businessProfile.ourTeam')}
      </h2>
      <ul className="space-y-3" role="list">
        {team.map((member, i) => {
          const roleText = roleLabel(member);
          const displayName = [member.first_name, member.last_name].filter(Boolean).join(' ').trim();
          const hasName = Boolean(displayName);
          const avatarAlt = hasName ? displayName : roleText;
          return (
          <li key={i} className="flex items-center gap-3">
            {member.profile_photo_url ? (
              <img
                src={member.profile_photo_url}
                alt={avatarAlt}
                className="w-10 h-10 rounded-full object-cover flex-shrink-0"
                loading="lazy"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-surf-gray-700 border border-line-gray-600 flex items-center justify-center flex-shrink-0">
                <span className="text-sm font-semibold text-gray-700 dark:text-gray-300 select-none">
                  {getInitials(member.first_name, member.last_name, roleText)}
                </span>
              </div>
            )}
            <div>
              {hasName ? (
                <>
                  <p className="text-sm font-medium text-fg-white">{displayName}</p>
                  <p className="text-xs text-fg-gray dark:text-gray-400">{roleText}</p>
                </>
              ) : (
                <p className="text-sm font-medium text-fg-white">{roleText}</p>
              )}
            </div>
          </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Contact links section (business-specific supplement) ─────────────────────
function ContactLinksSection({ phone, website }) {
  const { t } = useTranslation();
  if (!phone && !website) return null;

  return (
    <section
      aria-labelledby="contact-heading"
      className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5"
    >
      <h2 id="contact-heading" className="text-base font-semibold text-fg-white mb-3">
        {t('businessProfile.contact')}
      </h2>
      <div className="flex flex-wrap gap-3">
        {phone && (
          <a
            href={`tel:${phone}`}
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-surf-gray-800 border border-line-gray-700 text-sm text-gray-800 dark:text-gray-200 hover:bg-surf-gray-700 transition-colors" data-track="ui.333d88ed82.1"
          >
            📞 {phone}
          </a>
        )}
        {website && (
          <a
            href={website}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-surf-gray-800 border border-line-gray-700 text-sm text-gray-800 dark:text-gray-200 hover:bg-surf-gray-700 transition-colors" data-track="ui.333d88ed82.2"
          >
            🌐 {website.replace(/^https?:\/\//, '')}
          </a>
        )}
      </div>
    </section>
  );
}

function PropertyOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const packages = data.packages || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-800 dark:text-amber-200">{t('businessProfile.operations.property.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.property.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.tenant_portal_intro || t('businessProfile.operations.property.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 24}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.property.unitsTracked')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{metrics.total_units || 0}</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.property.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {settings.emergency_phone || settings.after_hours_policy ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {settings.emergency_phone ? <p><strong>{t('businessProfile.operations.property.emergencyLine')}:</strong> {settings.emergency_phone}</p> : null}
              {settings.after_hours_policy ? <p><strong>{t('businessProfile.operations.property.afterHours')}:</strong> {settings.after_hours_policy}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.property.packages')}</p>
          <div className="mt-3 space-y-3">
            {packages.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.property.emptyPackages')}</p>
            ) : packages.map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.name}</p>
                  <span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-200">{item.pricing_model}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function TradesOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const trustRecords = data.trustRecords || [];
  const recommendations = data.recommendations || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-blue-800 dark:text-blue-200">{t('businessProfile.operations.trades.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.trades.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.intake_instructions || t('businessProfile.operations.trades.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 12}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.trades.estimateTurnaround')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.estimate_turnaround_hours || 24}h</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.trades.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {trustRecords.length > 0 ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {trustRecords.slice(0, 3).map((record) => (
                <p key={record.id}><strong>{record.record_type}:</strong> {record.title}</p>
              ))}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.trades.recommendations')}</p>
          <div className="mt-3 space-y-3">
            {recommendations.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.trades.emptyRecommendations')}</p>
            ) : recommendations.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.title}</p>
                  <span className="rounded-full bg-blue-400/10 px-2 py-0.5 text-[11px] font-semibold text-blue-800 dark:text-blue-200">{item.priority}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
            <p className="text-xs text-fg-gray-muted">
              {t('businessProfile.operations.trades.criticalTracked', { count: metrics.critical_recommendations || 0 })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function BeautyOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const packages = data.packages || [];
  const trustRecords = data.trustRecords || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-pink-800 dark:text-pink-200">{t('businessProfile.operations.beauty.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.beauty.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.prep_instructions || t('businessProfile.operations.beauty.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 6}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.beauty.rebookWindow')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.rebook_window_days || 42}d</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.beauty.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {trustRecords.length > 0 ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {trustRecords.slice(0, 3).map((record) => (
                <p key={record.id}><strong>{record.record_type}:</strong> {record.title}</p>
              ))}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.beauty.packages')}</p>
          <div className="mt-3 space-y-3">
            {packages.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.beauty.emptyPackages')}</p>
            ) : packages.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.package_name}</p>
                  <span className="rounded-full bg-pink-400/10 px-2 py-0.5 text-[11px] font-semibold text-pink-800 dark:text-pink-200">{item.package_type}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
            <p className="text-xs text-fg-gray-muted">
              {t('businessProfile.operations.beauty.rebookedTracked', { count: metrics.rebooked_requests || 0 })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function CreativeOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const packages = data.packages || [];
  const approvalRecords = data.approvalRecords || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-orange-800 dark:text-orange-200">{t('businessProfile.operations.creative.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.creative.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.approval_policy || t('businessProfile.operations.creative.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 12}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.creative.deliveryWindow')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.delivery_window_days || 14}d</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.creative.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {approvalRecords.length > 0 ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {approvalRecords.slice(0, 3).map((record) => (
                <p key={record.id}><strong>{record.record_type}:</strong> {record.title}</p>
              ))}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.creative.packages')}</p>
          <div className="mt-3 space-y-3">
            {packages.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.creative.emptyPackages')}</p>
            ) : packages.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.package_name}</p>
                  <span className="rounded-full bg-orange-400/10 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:text-orange-200">{item.package_type}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
            <p className="text-xs text-fg-gray-muted">
              {t('businessProfile.operations.creative.proposalsTracked', { count: metrics.proposals_waiting || 0 })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ProfessionalOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const packages = data.packages || [];
  const complianceRecords = data.complianceRecords || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-800 dark:text-sky-200">{t('businessProfile.operations.professional.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.professional.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.engagement_policy || t('businessProfile.operations.professional.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 24}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.professional.reminderCadence')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.recurring_reminder_days || 30}d</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.professional.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {complianceRecords.length > 0 ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {complianceRecords.slice(0, 3).map((record) => (
                <p key={record.id}><strong>{record.record_type}:</strong> {record.title}</p>
              ))}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.professional.packages')}</p>
          <div className="mt-3 space-y-3">
            {packages.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.professional.emptyPackages')}</p>
            ) : packages.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.package_name}</p>
                  <span className="rounded-full bg-sky-400/10 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:text-sky-200">{item.package_type}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
            <p className="text-xs text-fg-gray-muted">
              {t('businessProfile.operations.professional.obligationsTracked', { count: metrics.obligations_due || 0 })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ContinuityOperationsPublicSection({ data, t }) {
  if (!data) return null;
  const settings = data.settings || {};
  const plans = data.plans || [];
  const trustRecords = data.trustRecords || [];
  const metrics = data.metrics || {};

  return (
    <section className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-800 dark:text-emerald-200">{t('businessProfile.operations.continuity.title')}</p>
          <h2 className="mt-2 text-lg font-semibold text-fg-white">{t('businessProfile.operations.continuity.heading')}</h2>
          <p className="mt-2 text-sm leading-7 text-gray-700 dark:text-gray-300">
            {settings.continuity_pitch || t('businessProfile.operations.continuity.intro')}
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.common.responsePromise')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.response_promise_hours || 12}h</p>
          </div>
          <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-3">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.continuity.nextSession')}</p>
            <p className="mt-2 text-2xl font-semibold text-fg-white">{settings.next_session_window_days || 14}d</p>
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.continuity.trustSignals')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {(settings.trust_artifacts || []).map((item) => (
              <span key={item} className="rounded-full border border-line-gray-700 bg-surf-gray-900 px-3 py-1 text-xs font-medium text-gray-800 dark:text-gray-200">
                {item}
              </span>
            ))}
          </div>
          {trustRecords.length > 0 ? (
            <div className="mt-4 space-y-2 text-sm text-gray-700 dark:text-gray-300">
              {trustRecords.slice(0, 3).map((record) => (
                <p key={record.id}><strong>{record.record_type}:</strong> {record.title}</p>
              ))}
            </div>
          ) : null}
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-950/70 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('businessProfile.operations.continuity.packages')}</p>
          <div className="mt-3 space-y-3">
            {plans.length === 0 ? (
              <p className="text-sm text-fg-gray dark:text-gray-400">{t('businessProfile.operations.continuity.emptyPackages')}</p>
            ) : plans.slice(0, 3).map((item) => (
              <div key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-fg-white">{item.plan_name}</p>
                  <span className="rounded-full bg-emerald-400/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200">{item.plan_type}</span>
                </div>
                {item.description ? <p className="mt-2 text-sm text-fg-gray dark:text-gray-400">{item.description}</p> : null}
              </div>
            ))}
            <p className="text-xs text-fg-gray-muted">
              {t('businessProfile.operations.continuity.clientsTracked', { count: metrics.continuity_clients || 0 })}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Main page component ───────────────────────────────────────────────────────
export default function BusinessProfilePage() {
  const { id: idParam, businessId: businessIdParam, slug: slugParam } = useParams();
  // Root /:slug renders this page with a slug param (D-2361).
  const id        = idParam || businessIdParam || slugParam;
  const navigate  = useNavigate();
  const location  = useLocation();
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;
  const { t }     = useTranslation();
  const { user } = useAuth();
  // Mobile/PWA M8: the sticky Book bar renders only below the shared 1024px
  // breakpoint (useIsMobile), not via the lg:hidden class, so it agrees with
  // the FAB colour and the chat fullscreen logic on tablets.
  const isMobile = useIsMobile();
  // One sticky bar at a time: the persona bar yields to this Book bar.
  useEffect(() => (isMobile ? registerStickyBar('business-book-bar') : undefined), [isMobile]);

  const [profileData,     setProfileData]     = useState(null);
  usePromotionVisitBeacon('business', profileData?.bizId);
  const [propertyOpsData, setPropertyOpsData] = useState(null);
  // D-3001: specialized ops section failure is named, never absent.
  const [opsSectionError, setOpsSectionError] = useState(false);
  const [tradesOpsData, setTradesOpsData] = useState(null);
  const [beautyOpsData, setBeautyOpsData] = useState(null);
  const [creativeOpsData, setCreativeOpsData] = useState(null);
  const [professionalOpsData, setProfessionalOpsData] = useState(null);
  const [continuityOpsData, setContinuityOpsData] = useState(null);
  const [loadState,       setLoadState]       = useState('idle');
  const [error,           setError]           = useState(null);
  const [activeTemplate,  setActiveTemplate]  = useState('default');
  const [chatOpen,    setChatOpen]    = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [guestSignInModalOpen, setGuestSignInModalOpen] = useState(false);
  const [payUrl, setPayUrl] = useState(null);

  // Scroll padding: Navbar (~64px) + SectionNav (~40px) + breathing room
  useEffect(() => {
    const prev = document.documentElement.style.scrollPaddingTop;
    document.documentElement.style.scrollPaddingTop = '112px';
    return () => { document.documentElement.style.scrollPaddingTop = prev; };
  }, []);

  const loadProfile = useCallback(async (signal) => {
    setLoadState('loading');
    setError(null);
    try {
      const raw = await getBusinessPublicProfile(id, signal);
      if (signal?.aborted) return;
      // Canonicalize forever to the root /:slug once claimed (D-2361);
      // typed /b/ path only for an ambiguous duplicate, which
      // the server canonicalPath decides (D-2363).
      const canonicalPath = raw.business?.canonicalPath || raw.business?.profileUrl
        || businessProfilePath({ businessId: raw.business.id, slug: raw.business?.profile_slug });
      if (canonicalPath && pathnameRef.current !== canonicalPath) {
        // Keep the query string so tracked-link attribution (utm_*/ref) survives.
        navigate(
          { pathname: canonicalPath, search: window.location.search, hash: window.location.hash },
          { replace: true },
        );
      }
      setProfileData(mapToHelperProfileData(raw, t));
      setActiveTemplate(raw.business?.active_template || 'default');
      if (!LAUNCH_VISIBILITY.specializedProfileTemplates) {
        setPropertyOpsData(null);
        setTradesOpsData(null);
        setBeautyOpsData(null);
        setCreativeOpsData(null);
        setProfessionalOpsData(null);
        setContinuityOpsData(null);
      } else {
        const template = raw.business?.active_template || 'default';
        const setIfFresh = (setter) => (data) => { if (!signal?.aborted) setter(data); };
        if (template === 'property_manager') getPublicPropertyOperations(id, signal).then(setIfFresh(setPropertyOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setPropertyOpsData(null);
        if (['trades_pro', 'electrician', 'auto_mechanic'].includes(template)) getPublicTradesOperations(id, signal).then(setIfFresh(setTradesOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setTradesOpsData(null);
        if (['beauty_style', 'barbershop', 'hair_stylist', 'spa_skincare'].includes(template)) getPublicBeautyOperations(id, signal).then(setIfFresh(setBeautyOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setBeautyOpsData(null);
        if (['photographer', 'creative_studio', 'graphic_design'].includes(template)) getPublicCreativeOperations(id, signal).then(setIfFresh(setCreativeOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setCreativeOpsData(null);
        if (['accountant', 'consulting_coaching', 'legal_admin'].includes(template)) getPublicProfessionalOperations(id, signal).then(setIfFresh(setProfessionalOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setProfessionalOpsData(null);
        if (['fitness_pro', 'wellness_therapy', 'nutrition_diet', 'mental_health', 'massage_therapist', 'care_trust', 'pet_services', 'tutoring_education', 'child_development', 'dog_walker', 'math_tutor'].includes(template)) getPublicContinuityOperations(id, signal).then(setIfFresh(setContinuityOpsData)).catch(() => { if (!signal?.aborted) setOpsSectionError(true); });
        else setContinuityOpsData(null);
      }
      setOpsSectionError(false);
      setLoadState('success');
    } catch (e) {
      if (signal?.aborted || e?.code === 'ERR_CANCELED') return;
      setError(
        e?.response?.status === 404
          ? t('businessProfile.notFound')
          : t('businessProfile.loadFailed')
      );
      setLoadState('error');
    }
  }, [id, navigate]);

  useEffect(() => {
    const controller = new AbortController();
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [loadProfile]);

  // Owner's public QR pay link, looked up by business (GV-5: no owner id).
  const loadedBizId = profileData?.bizId;
  useEffect(() => {
    setPayUrl(null);
    if (!loadedBizId) return undefined;
    let cancelled = false;
    api
      .get(`/qr-payments/public/business/${encodeURIComponent(loadedBizId)}/pay-code`)
      .then((res) => { if (!cancelled && res.data?.pay_url) setPayUrl(res.data.pay_url); })
      .catch(() => { /* no pay link; the Pay button stays hidden */ });
    return () => { cancelled = true; };
  }, [loadedBizId]);

  const handleBookNow = useCallback(() => {
    if (!profileData) return;
    // Route through the business booking endpoint so the booking_requests row
    // is tagged with business_id (per migration 214). The server still resolves
    // the owner helper as the default acceptor.
    const bizId = profileData.bizId || id;
    const params = new URLSearchParams({
      businessName: profileData.helper.businessName,
    });
    navigate(`/book/business/${bizId}?${params.toString()}`);
  }, [profileData, navigate, id]);

  const handleTemplatePrimaryAction = useCallback(() => {
    if (!profileData) return;
    if (!LAUNCH_VISIBILITY.specializedProfileTemplates) {
      handleBookNow();
      return;
    }
    // D-2723: the mode declares its route kind; every kind is a
    // completable flow today (intake routes, post-job inquiry with
    // the business attached, tool rentals, or direct booking).
    const behavior = getTemplateBehavior(activeTemplate);
    const bizId = profileData.bizId || id;
    const intakeRoutes = {
      maintenance: `/business/${bizId}/maintenance-request`,
      trades: `/business/${bizId}/trades-request`,
      beauty: `/business/${bizId}/beauty-intake`,
      creative: `/business/${bizId}/creative-intake`,
      professional: `/business/${bizId}/professional-intake`,
      continuity: `/business/${bizId}/continuity-intake`,
      toolRentals: '/tool-rentals',
    };
    if (intakeRoutes[behavior.routeKind]) {
      navigate(intakeRoutes[behavior.routeKind]);
      return;
    }
    if (behavior.routeKind === 'postJob') {
      const params = new URLSearchParams({
        businessId: bizId,
        businessName: profileData.helper.businessName,
      });
      navigate(`/post-job?${params.toString()}`);
      return;
    }
    handleBookNow();
  }, [activeTemplate, handleBookNow, id, navigate, profileData]);

  const handlePostJobPublic = useCallback(() => {
    if (!profileData) return;
    const bizId = profileData.bizId || id;
    const params = new URLSearchParams({
      businessId: bizId,
      businessName: profileData.helper.businessName,
    });
    navigate(`/post-job?${params.toString()}`);
  }, [profileData, navigate, id]);

  const handleOpenChat = useCallback(() => {
    if (user) {
      setChatOpen(true);
      return;
    }
    const allow = profileData?.helper?.allowGuestContact !== false;
    if (allow) {
      setChatOpen(true);
    } else {
      setGuestSignInModalOpen(true);
    }
  }, [user, profileData?.helper?.allowGuestContact]);

  const handleSelectService = useCallback(
    (service) => {
      if (!profileData) return;
      const bizId = profileData.bizId || id;
      const params = new URLSearchParams({
        businessName: profileData.helper.businessName,
      });
      if (service.name?.trim()) {
        params.set('serviceHint', service.name.trim());
      }
      navigate(`/book/business/${bizId}?${params.toString()}`);
    },
    [profileData, navigate, id]
  );

  // ── Loading / error shells ─────────────────────────────────────────────────
  if (loadState === 'loading' || loadState === 'idle') {
    return (
      <div className="min-h-screen bg-surf-gray-950 text-fg-white">
        <Navbar />
        <ProfileSkeleton />
      </div>
    );
  }

  if (loadState === 'error' || !profileData) {
    return (
      <div className="min-h-screen bg-surf-gray-950 text-fg-white">
        <Navbar />
        <main className="py-16">
          <ProfileError
            headline={t('businessProfile.unableToLoad')}
            message={error ?? t('businessProfile.loadFailed')}
            onRetry={() => loadProfile()}
          />
        </main>
        <Footer />
      </div>
    );
  }

  const {
    helper, services, gallery, hours, location: serviceLocation,
    policies, reviews, faqs, chatSession, sections,
    team, bizId, phone, website, profileUrl,
  } = profileData;
  const businessQrUrl = `/api/business-profile/${encodeURIComponent(bizId || id)}/qr-code?size=medium&format=png`;

  const isGuestVisitor = !user;
  const templateBehavior = getTemplateBehavior(
    LAUNCH_VISIBILITY.specializedProfileTemplates ? activeTemplate : 'default',
  );

  // Canonical public URL for this business (vanity-slug aware).
  const canonicalUrl = `${getPublicSiteUrl()}${profileUrl || businessProfilePath({ businessId: id })}`;

  // SEO (Track P): BreadcrumbList + FAQPage from loaded data only. The
  // entity itself is the pre-existing ProfileJsonLd LocalBusiness block, so
  // no second entity is emitted here. There is no /businesses list route,
  // so the breadcrumb is Home > {business name}.
  const businessSeoBreadcrumb = buildBreadcrumbList([
    { name: 'Home', url: `${getPublicSiteUrl()}/` },
    { name: helper.businessName, url: canonicalUrl },
  ]);
  const businessSeoFaq = sections.faqs ? buildFaqPage(faqs) : null;

  // Only show the Location card when the business actually has location data.
  const hasLocation = Boolean(
    (serviceLocation && (serviceLocation.city || serviceLocation.state)) || serviceLocation?.serviceLat != null,
  );

  // Direct booking needs a service menu unless the template explicitly allows
  // a primary action without services (e.g. maintenance requests). Without
  // it, both desktop and mobile fall back to the Quote/chat action.
  const canBookDirect =
    services.length > 0 || templateBehavior.allowPrimaryWithoutServices;

  // ── Shared page chrome: mobile CTA bar, chat, modals, back-to-top ──────────
  // Rendered in both the default and specialized-template branches so the
  // template early-return does not drop booking/chat/report controls.
  const pageChrome = (
    <>
      {/* ── Mobile sticky CTA bar ────────────────────────────────────── */}
      {isMobile && (
      <div
        className="fixed bottom-0 inset-x-0 z-30 px-4 pt-3 bg-surf-gray-900/95 backdrop-blur border-t border-line-gray-800 flex items-center gap-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        aria-label={t('businessProfile.quickActionsAria')}
      >
        {canBookDirect ? (
          <>
            <button
              onClick={handleTemplatePrimaryAction}
              className="flex-1 py-3 min-h-[44px] rounded-xl bg-solid-green hover:bg-solid-green-hover text-on-solid font-semibold text-sm transition-colors shadow-lg shadow-green-600/20 active:bg-solid-green-hover"
              aria-label={t('businessProfile.bookBusinessAria')} data-track="ui.333d88ed82.3"
            >
              {activeTemplate !== 'default'
                ? t(templateBehavior.primaryCtaKey)
                : t('businessProfile.bookNow')}
            </button>
            <button
              onClick={handleOpenChat}
              className="flex-1 py-3 min-h-[44px] rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors shadow-lg shadow-brand-500/20 active:bg-solid-brand-hover"
              aria-label={t('businessProfile.messageBusinessAria')} data-track="ui.333d88ed82.4"
            >
              {t('helperProfile.cta.contactForPricing')}
            </button>
          </>
        ) : (
          <button
            onClick={handleOpenChat}
            className="flex-1 py-3 min-h-[44px] rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors shadow-lg shadow-brand-500/20 active:bg-solid-brand-hover"
            aria-label={t('businessProfile.messageBusinessAria')} data-track="ui.333d88ed82.5"
          >
            {t('helperProfile.cta.contactForPricing')}
          </button>
        )}
      </div>
      )}

      <PublicProfileMessenger
        open={chatOpen}
        onOpen={handleOpenChat}
        onClose={() => setChatOpen(false)}
        session={chatSession}
        helperName={helper.businessName}
        helperId={helper.id || null}
        businessId={String(bizId)}
        avatarUrl={helper.avatar}
        avatarShape="square"
        isGuest={isGuestVisitor}
        allowLiveChat={helper.allowLiveChat}
        allowGuestContact={helper.allowGuestContact !== false}
        entityKind="business"
      />

      {guestSignInModalOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="biz-guest-signin-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-6 shadow-xl">
            <h2 id="biz-guest-signin-title" className="text-lg font-semibold text-fg-white mb-2">
              {t('helperProfile.guestSignInTitle', { name: helper.businessName })}
            </h2>
            <p className="text-sm text-fg-gray dark:text-gray-400 mb-6">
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
                className="flex-1 text-center py-2.5 rounded-xl border border-line-gray-600 text-gray-800 dark:text-gray-200 font-semibold text-sm hover:bg-surf-gray-800 transition-colors"
              >
                {t('nav.register')}
              </Link>
            </div>
            <button
              type="button"
              onClick={() => setGuestSignInModalOpen(false)}
              className="mt-4 w-full text-sm text-fg-gray-muted hover:text-gray-700 dark:hover:text-gray-300" data-track="ui.333d88ed82.6"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {reportModalOpen && (
        <ReportModal
          businessId={bizId}
          userName={helper.businessName}
          onClose={() => setReportModalOpen(false)}
        />
      )}

      <BackToTopButton />
    </>
  );

  // ── Template override: non-default templates replace the page interior ─────
  if (LAUNCH_VISIBILITY.specializedProfileTemplates && activeTemplate && activeTemplate !== 'default') {
    return (
      <div className="min-h-screen bg-surf-gray-950 text-fg-white">
        <PageMeta
          title={helper.businessName}
          description={buildPublicProfileDescription({
            displayName: helper.businessName,
            tagline: helper.tagline,
            bio: helper.bio,
            city: helper.city,
            state: helper.state,
            entityLabel: 'business',
          })}
          image={helper.coverImage || helper.avatar}
          url={canonicalUrl}
          type="profile"
        />
        <ProfileJsonLd
          variant="business"
          businessId={bizId}
          helper={helper}
          location={serviceLocation}
          services={services}
        />
        <JsonLd data={businessSeoBreadcrumb} />
        <JsonLd data={businessSeoFaq} />
        <Navbar />
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-2">
          <ProfileShareControls
            shareUrl={canonicalUrl}
            shareTitle={helper.businessName}
            i18nPrefix="businessProfile"
            qrImageUrl={businessQrUrl}
          />
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">{opsSectionError && <SectionLoadError compact onRetry={() => loadProfile()} />}</div>
        <ProfileTemplateRenderer slug={activeTemplate} profileData={profileData} />
        <div className="px-4 sm:px-6 lg:px-8">
          {activeTemplate === 'property_manager' ? (
            <div className="mt-6">
              <PropertyOperationsPublicSection data={propertyOpsData} t={t} />
            </div>
          ) : null}
          {['trades_pro', 'electrician', 'auto_mechanic'].includes(activeTemplate) ? (
            <div className="mt-6">
              <TradesOperationsPublicSection data={tradesOpsData} t={t} />
            </div>
          ) : null}
          {['beauty_style', 'barbershop', 'hair_stylist', 'spa_skincare'].includes(activeTemplate) ? (
            <div className="mt-6">
              <BeautyOperationsPublicSection data={beautyOpsData} t={t} />
            </div>
          ) : null}
          {['photographer', 'creative_studio', 'graphic_design'].includes(activeTemplate) ? (
            <div className="mt-6">
              <CreativeOperationsPublicSection data={creativeOpsData} t={t} />
            </div>
          ) : null}
          {['accountant', 'consulting_coaching', 'legal_admin'].includes(activeTemplate) ? (
            <div className="mt-6">
              <ProfessionalOperationsPublicSection data={professionalOpsData} t={t} />
            </div>
          ) : null}
          {['fitness_pro', 'wellness_therapy', 'nutrition_diet', 'mental_health', 'massage_therapist', 'care_trust', 'pet_services', 'tutoring_education', 'child_development', 'dog_walker', 'math_tutor'].includes(activeTemplate) ? (
            <div className="mt-6">
              <ContinuityOperationsPublicSection data={continuityOpsData} t={t} />
            </div>
          ) : null}
        </div>
        <Footer />
        {pageChrome}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white">
      <PageMeta
        title={helper.businessName}
        description={buildPublicProfileDescription({
          displayName: helper.businessName,
          tagline: helper.tagline,
          bio: helper.bio,
          city: helper.city,
          state: helper.state,
          entityLabel: 'business',
        })}
        image={helper.coverImage || helper.avatar}
        url={canonicalUrl}
        type="profile"
      />
      <ProfileJsonLd
        variant="business"
        businessId={bizId}
        helper={helper}
        location={serviceLocation}
        services={services}
      />
      <JsonLd data={businessSeoBreadcrumb} />
      <JsonLd data={businessSeoFaq} />
      <Navbar />

      {/* Business hero — PublicProfileSummaryCard via BusinessHeader / PublicProfileHero */}
      <BusinessHeader
        helper={helper}
        payUrl={payUrl}
        qrImageUrl={businessQrUrl}
        variant="business"
        onBookNow={handleBookNow}
        onPostJobPublic={handlePostJobPublic}
        shareUrl={canonicalUrl}
        shareTitle={helper.businessName}
        shareI18nPrefix="businessProfile"
      />

      {/* Sticky section nav — only tabs whose sections actually render */}
      <SectionNav
        visibleSections={[
          ...(sections.services ? ['services'] : []),
          ...(sections.gallery ? ['gallery'] : []),
          'reviews',
          ...(sections.faqs ? ['faqs'] : []),
          ...(sections.policies ? ['policies'] : []),
        ]}
      />

      {/* Page body */}
      <main
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
        id="main-content"
      >
        <div className="flex flex-col lg:grid lg:grid-cols-12 gap-8">

          {/* ── Left column ────────────────────────────────────────── */}
          <div className="lg:col-span-7 space-y-6">
            {opsSectionError && <SectionLoadError compact onRetry={() => loadProfile()} />}

            {/* Bio */}
            {helper.bio && (
              <section
                aria-labelledby="bio-heading"
                className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl px-6 py-5"
              >
                <h2 id="bio-heading" className="text-base font-semibold text-fg-white mb-2">
                  {t('businessProfile.about', { name: helper.businessName })}
                </h2>
                <p className="text-gray-700 dark:text-gray-300 text-sm leading-relaxed">{helper.bio}</p>
              </section>
            )}

            {/* Contact links (phone / website) */}
            <ContactLinksSection phone={phone} website={website} />

            {LAUNCH_VISIBILITY.specializedProfileTemplates && activeTemplate === 'property_manager' ? (
              <PropertyOperationsPublicSection data={propertyOpsData} t={t} />
            ) : null}
            {LAUNCH_VISIBILITY.specializedProfileTemplates && ['trades_pro', 'electrician', 'auto_mechanic'].includes(activeTemplate) ? (
              <TradesOperationsPublicSection data={tradesOpsData} t={t} />
            ) : null}
            {LAUNCH_VISIBILITY.specializedProfileTemplates && ['beauty_style', 'barbershop', 'hair_stylist', 'spa_skincare'].includes(activeTemplate) ? (
              <BeautyOperationsPublicSection data={beautyOpsData} t={t} />
            ) : null}
            {LAUNCH_VISIBILITY.specializedProfileTemplates && ['photographer', 'creative_studio', 'graphic_design'].includes(activeTemplate) ? (
              <CreativeOperationsPublicSection data={creativeOpsData} t={t} />
            ) : null}
            {LAUNCH_VISIBILITY.specializedProfileTemplates && ['accountant', 'consulting_coaching', 'legal_admin'].includes(activeTemplate) ? (
              <ProfessionalOperationsPublicSection data={professionalOpsData} t={t} />
            ) : null}
            {LAUNCH_VISIBILITY.specializedProfileTemplates && ['fitness_pro', 'wellness_therapy', 'nutrition_diet', 'mental_health', 'massage_therapist', 'care_trust', 'pet_services', 'tutoring_education', 'child_development', 'dog_walker', 'math_tutor'].includes(activeTemplate) ? (
              <ContinuityOperationsPublicSection data={continuityOpsData} t={t} />
            ) : null}

            {/* Services & Pricing (empty state built into component) */}
            {sections.services && (
              <ServicesSection
                services={services}
                onSelectService={handleSelectService}
              />
            )}

            {/* Photo gallery */}
            {sections.gallery && <GallerySection images={gallery} />}

            {/* Team members */}
            <TeamSection team={team} />

            {/* Hours + Location side by side on md+ (hidden when both are empty) */}
            {((sections.hours && hours.length > 0) || hasLocation) && (
              <div className="grid sm:grid-cols-2 gap-6">
                {sections.hours && hours.length > 0 && <HoursSection hours={hours} />}
                {hasLocation && <LocationSection location={serviceLocation} />}
              </div>
            )}

            {sections.policies && <PoliciesSection policies={policies} />}

            {/*
              Identity separation: a business keeps its own identity. Its
              schedule is its own business_hours (HoursSection above) and its
              pricing is its own service catalog. The owner's personal helper
              availability/pricing/slots are never shown here; they live on
              the helper's individual profile (/helpers/:id).
            */}

            <ReviewsSection
              reviews={reviews}
              overallRating={helper.rating}
              totalCount={helper.reviewCount}
            />

            {sections.faqs && <FAQSection faqs={faqs} />}

            {/* Bottom padding for mobile CTA bar + launcher + iOS home indicator */}
            <div className="h-32 lg:hidden" aria-hidden="true" />
          </div>

          {/* ── Right column: CTA + Chat (desktop) ─────────────────── */}
          <aside
            className="hidden lg:flex lg:col-span-5 flex-col gap-5"
            aria-label={t('businessProfile.bookAndChatAria')}
          >
            <div className="sticky top-[7.25rem] space-y-5 max-h-[calc(100vh-7.25rem)] flex flex-col overflow-y-auto overscroll-contain">
              <UserReputationCard businessId={bizId} />
              <CTASection
                helper={helper}
                services={services}
                onBookNow={handleTemplatePrimaryAction}
                onMessageHelper={handleOpenChat}
                hasServices={services.length > 0}
                primaryLabel={t(templateBehavior.primaryCtaKey)}
                allowPrimaryWithoutServices={templateBehavior.allowPrimaryWithoutServices}
              />
              {user && (
                <button
                  onClick={() => setReportModalOpen(true)}
                  className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-xl border border-red-600/30 text-red-800 dark:text-red-400 font-medium text-sm hover:bg-red-500/11 transition-colors"
                  aria-label={t('reportModal.reportUser', { name: helper.businessName })} data-track="ui.333d88ed82.7"
                >
                  <Flag size={16} />
                  {t('reportModal.report')}
                </button>
              )}
            </div>
          </aside>

        </div>
      </main>

      <Footer />

      {pageChrome}
    </div>
  );
}
