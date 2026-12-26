import React from 'react';
import { Link } from 'react-router-dom';
import {
  Star,
  ShieldCheck,
  Clock,
  MapPin,
  CheckCircle2,
  Zap,
  Award,
  Briefcase,
  MessageCircle,
  CalendarCheck, Building2,
  BadgeCheck,
  Heart,
  GitCompare,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { HelperCardData } from '../../types/helperDirectory';
import {
  translateJobCategory,
  translateJobSkill,
  translateJobLicense,
  translateJobInsurance,
} from '../../utils/jobsTaxonomy';
import StarRating from '../helperProfile/ui/StarRating';
import { formatMajorExact, currencyCode } from '../../lib/creditCustomerRead';
import { helperProfilePath, businessProfilePath } from '../../utils/profileUrls';

interface HelperCardProps {
  helper: HelperCardData;
  onMessage?: (id: string) => void;
  /** When set, highlights the matching category on this card */
  highlightCategory?: string;
  /** Group 1, item 4: the customer saved this provider to their shortlist */
  saved?: boolean;
  onToggleSave?: (id: string) => void;
  /** Group 1, item 5: this provider is in the side-by-side comparison */
  comparing?: boolean;
  onToggleCompare?: (id: string) => void;
}

function memberYear(iso: string): string {
  return String(new Date(iso).getFullYear());
}

const HelperCard: React.FC<HelperCardProps> = ({ helper, onMessage, highlightCategory, saved, onToggleSave, comparing, onToggleCompare }) => {
  const { t, i18n } = useTranslation();
  const [avatarFailed, setAvatarFailed] = React.useState(false);
  React.useEffect(() => setAvatarFailed(false), [helper.avatar]);
  const isBusiness    = helper.type === 'business';
  const isExactMatch  = !!(highlightCategory && helper.categories.includes(highlightCategory));
  const profileLink   = helper.profileUrl ?? (isBusiness
    ? businessProfilePath({ businessId: (helper as any).businessId ?? helper.id, profileSlug: (helper as any).profileSlug || (helper as any).profile_slug })
    : helperProfilePath({ id: helper.id, profileSlug: (helper as any).profileSlug || (helper as any).profile_slug }));

  const formatPrice = (price: number | string | undefined | null, unit: string, currency: string | null | undefined): string => {
    const u = unit || 'hour';
    if (u === 'quote') return t('helpersDir.getQuote');
    if (!currencyCode(currency) || price == null) return t('helpersDir.getQuote');
    const f = formatMajorExact(price, currency, i18n.language);
    if (f === '—') return t('helpersDir.getQuote');
    if (u === 'hour') return `${f}${t('helpersDir.perHour')}`;
    if (u === 'starting_at') return t('helpersDir.priceStartingAt', { amount: f });
    return f;
  };

  const profileTypeKey = isBusiness ? 'profileTypeBusiness' : 'profileTypeHelper';
  return (
    <article
      className={`group bg-surf-gray-900 border rounded-2xl overflow-hidden transition-all hover:shadow-xl hover:shadow-black/30 flex flex-col ${
        isBusiness
          ? 'border-indigo-800/60 hover:border-line-indigo-500'
          : isExactMatch
          ? 'border-brand-700/70 hover:border-brand-500'
          : 'border-line-gray-800 hover:border-line-gray-600'
      }`}
      aria-label={t('helpersDir.profileCardAria', {
        name: helper.businessName,
        type: t(`helpersDir.${profileTypeKey}`),
      })}
    >
      {/* ── Top colour band + avatar ─────────────────────── */}
      <div className={`ox-directory-helper-band relative h-20 overflow-hidden flex-shrink-0 ${isBusiness ? 'bg-gradient-to-r from-surf-indigo-950 to-surf-gray-900' : 'bg-gradient-to-r from-surf-gray-800 to-gray-750'}`}>
        {/* Subtle geometric bg */}
        <svg className="absolute inset-0 w-full h-full opacity-10" aria-hidden="true">
          <defs>
            <pattern id={`dots-${helper.id}`} width="16" height="16" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1" fill="white" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#dots-${helper.id})`} />
        </svg>
        {/* Category color accent */}
        <div
          className={`absolute inset-y-0 start-0 w-1 ${isBusiness ? 'bg-indigo-400' : isExactMatch ? 'bg-brand-400' : 'bg-brand-500'}`}
          aria-hidden="true"
        />

        {/* Business badge */}
        {isBusiness && (
          <span className="absolute top-2.5 start-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-indigo-900/70 text-fg-indigo border border-indigo-700 rounded-full text-xs font-medium backdrop-blur-sm">
            <Briefcase className="w-2.5 h-2.5" aria-hidden="true" />
            {t('helpersDir.businessBadge')}
          </span>
        )}

        {/* Exact match badge */}
        {!isBusiness && isExactMatch && (
          <span className="absolute top-2.5 start-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-brand-900/70 text-fg-brand border border-brand-700 rounded-full text-xs font-medium backdrop-blur-sm">
            <Zap className="w-2.5 h-2.5" aria-hidden="true" />
            {t('helpersDir.exactMatch')}
          </span>
        )}

        {/* Available today badge */}
        {helper.availableToday && (
          <span className="absolute top-2.5 end-3 inline-flex items-center gap-1 px-2 py-0.5 bg-surf-emerald-900/70 text-fg-emerald-muted border border-emerald-800 rounded-full text-xs font-medium backdrop-blur-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
            {t('helpersDir.availableTodayBadge')}
          </span>
        )}
      </div>

      {/* Avatar - overlaps band */}
      <div className="ox-directory-helper-header px-4 -mt-8 flex items-end justify-between mb-3 flex-shrink-0">
        <div className="relative">
          <div className="w-16 h-16 rounded-2xl border-4 border-line-gray-900 overflow-hidden bg-surf-gray-800 shadow-lg">
            {helper.avatar && !avatarFailed ? <img
              onError={() => setAvatarFailed(true)}
              src={helper.avatar}
              alt={helper.ownerName}
              className="w-full h-full object-cover"
            loading="lazy"
            /> : <span className="flex h-full w-full items-center justify-center font-bold text-fg-gray" aria-hidden="true">{(helper.businessName || helper.ownerName || '?').trim().slice(0, 2).toUpperCase()}</span>}
          </div>
          {helper.verified && (
            <span
              className="absolute -bottom-1 -end-1 w-5 h-5 bg-emerald-500 rounded-full flex items-center justify-center border-2 border-line-gray-900"
              title={t('helpersDir.verifiedIdentityTitle')}
              aria-label={t('helpersDir.verifiedIdentityAria')}
            >
              <CheckCircle2 className="w-3 h-3 text-fg-white" />
            </span>
          )}
        </div>

        {/* Right - starting price */}
        <div className="text-end pb-1">
          <p className="text-xs text-fg-gray-muted leading-none">{t('helpersDir.startingFrom')}</p>
          <p className="text-lg font-bold text-fg-white leading-tight">
            {formatPrice(helper.startingPriceExact, helper.startingPriceExactUnit || "quote", helper.currencyCode)}
          </p>
        </div>
      </div>

      {/* ── Body ─────────────────────────────────────────── */}
      <div className="px-4 pb-4 flex flex-col flex-1 gap-3">
        {/* Name + meta */}
        <div>
          <Link
            to={profileLink}
            className={`font-semibold text-fg-white text-base transition-colors line-clamp-1 ${isBusiness ? 'hover:text-fg-indigo-muted' : 'hover:text-fg-brand-muted'}`}
          >
            {helper.businessName}
          </Link>
          <p className="text-fg-gray-muted text-xs mt-0.5">
            {isBusiness
              ? t('helpersDir.ownerPrefix', { name: helper.ownerName })
              : `${helper.ownerName}${helper.memberSince ? t('helpersDir.memberSince', { year: memberYear(helper.memberSince) }) : ''}`
            }
          </p>
        </div>

        {/* Rating + jobs */}
        <div className="flex items-center gap-3 text-sm">
          <span className="flex items-center gap-1">
            <StarRating rating={helper.rating} size="sm" />
            <span className="font-semibold text-fg-white ms-1">
              {(Number.isFinite(helper.rating) ? helper.rating : 0).toFixed(1)}
            </span>
            <span className="text-fg-gray-muted text-xs">({helper.reviewCount})</span>
          </span>
          <span className="text-fg-gray">·</span>
          <span className="flex items-center gap-1 text-xs text-fg-gray-muted">
            <Briefcase className="w-3 h-3" aria-hidden="true" />
            {t('helpersDir.jobsCount', { count: helper.jobsCompleted })}
          </span>
        </div>

        {/* Short bio */}
        <p className="text-xs text-fg-gray-muted leading-relaxed line-clamp-2">{helper.shortBio}</p>

        {/* Learn certifications — show up to 3 badges */}
        {helper.skillBadges && helper.skillBadges.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {helper.skillBadges.slice(0, 3).map((badge) => (
              <span
                key={badge.category}
                title={`OxSteed Learn certified: ${badge.category}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-500/12 text-fg-amber-muted border border-amber-700/40"
              >
                🎓 {badge.category}
              </span>
            ))}
            {helper.skillBadges.length > 3 && (
              <span className="px-2 py-0.5 rounded-full text-xs text-fg-gray-muted border border-line-gray-700">
                +{helper.skillBadges.length - 3} more
              </span>
            )}
          </div>
        )}

        {/* Category + skill pills */}
        <div className="flex flex-wrap gap-1.5">
          {helper.categories.slice(0, 3).map((cat) => (
            <span
              key={cat}
              className={`px-2 py-0.5 rounded-full text-xs border font-medium ${
                highlightCategory && cat === highlightCategory
                  ? 'bg-brand-500/28 text-fg-brand border-brand-700/70'
                  : 'bg-surf-gray-800 text-fg-gray border-line-gray-700'
              }`}
            >
              {translateJobCategory(t, cat)}
            </span>
          ))}
          {helper.skills.slice(0, 2).map((sk) => (
            <span
              key={sk}
              className="px-2 py-0.5 bg-brand-500/21 text-fg-brand-muted rounded-full text-xs border border-brand-800/50"
            >
              {translateJobSkill(t, sk)}
            </span>
          ))}
          {helper.skills.length > 2 && (
            <span className="px-2 py-0.5 bg-surf-gray-800 text-fg-gray-muted rounded-full text-xs border border-line-gray-700">
              {t('helpersDir.moreSkills', { count: helper.skills.length - 2 })}
            </span>
          )}
        </div>

        {/* Top services */}
        <ul className="space-y-1" aria-label={t('helpersDir.topServicesAria')}>
          {helper.topServices.slice(0, 3).map((svc, idx) => {
            const row =
              typeof svc === 'string'
                ? { name: svc, priceExact: null, priceUnit: helper.startingPriceUnit, currencyCode: null }
                : svc;
            const name = row?.name || '';
            const price = row?.priceExact;
            const priceUnit = row?.priceUnit ?? helper.startingPriceUnit;
            return (
              <li key={`${name}-${idx}`} className="flex items-center justify-between text-xs">
                <span className="text-fg-gray-muted truncate pe-2">{name}</span>
                <span className="font-medium text-fg-white whitespace-nowrap flex-shrink-0">
                  {formatPrice(price, priceUnit, row?.currencyCode)}
                </span>
              </li>
            );
          })}
        </ul>

        {/* Trust row */}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-gray-muted">
          {helper.backgroundChecked && (
            <span className="flex items-center gap-1 text-fg-emerald-muted">
              <ShieldCheck className="w-3 h-3" aria-hidden="true" />
              {t('helpersDir.bgChecked')}
            </span>
          )}
          {helper.licenses.length > 0 && (
            <span className="flex items-center gap-1 text-fg-violet-muted">
              <Award className="w-3 h-3" aria-hidden="true" />
              {t('helpersDir.licenseCount', { count: helper.licenses.length })}
            </span>
          )}
          {helper.insurance.length > 0 && (
            <span className="flex items-center gap-1 text-fg-sky-muted">
              <BadgeCheck className="w-3 h-3" aria-hidden="true" />
              {t('helpersDir.insured')}
            </span>
          )}
        </div>

        {/* Location + response */}
        <div className="flex items-center gap-4 text-xs text-fg-gray-muted">
          <span className="flex items-center gap-1">
            <MapPin className="w-3 h-3" aria-hidden="true" />
            {helper.city}, {helper.state}
            {helper.distanceMiles !== undefined && (
              <span className="text-fg-gray ms-1">· {t('helpersDir.milesAway', { miles: helper.distanceMiles.toFixed(0) })}</span>
            )}
          </span>
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" aria-hidden="true" />
            {t('helpersDir.responds', { time: helper.responseTime })}
          </span>
        </div>

        {/* License tags */}
        {helper.licenses.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {helper.licenses.map((lic) => (
              <span
                key={lic}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-500/12 text-fg-violet-muted border border-violet-800/50 rounded-full text-xs"
              >
                <Award className="w-2.5 h-2.5" aria-hidden="true" />
                {translateJobLicense(t, lic)}
              </span>
            ))}
          </div>
        )}

        {/* Insurance tags */}
        {helper.insurance.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {helper.insurance.slice(0, 3).map((ins) => (
              <span
                key={ins}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-sky-500/11 text-fg-sky-muted border border-sky-800/40 rounded-full text-xs"
              >
                <ShieldCheck className="w-2.5 h-2.5" aria-hidden="true" />
                {translateJobInsurance(t, ins)}
              </span>
            ))}
            {helper.insurance.length > 3 && (
              <span className="px-2 py-0.5 bg-surf-gray-800 text-fg-gray-muted rounded-full text-xs border border-line-gray-700">
                {t('helpersDir.moreInsurance', { count: helper.insurance.length - 3 })}
              </span>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-2 pt-1 mt-auto">
          <button
            onClick={() => onMessage?.(helper.id)}
            className="flex items-center justify-center gap-1.5 flex-1 py-2 rounded-xl border border-line-gray-700 text-fg-gray text-xs font-medium hover:bg-surf-gray-800 hover:text-fg-white transition-colors"
            aria-label={t('helpersDir.messageHelperAria', { name: helper.businessName })} data-track="ui.4f6ace4fb4.1"
          >
            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
            {t('helpersDir.message')}
          </button>
          <Link
            to={profileLink}
            className={`flex items-center justify-center gap-1.5 flex-[2] py-2 rounded-xl text-on-solid text-xs font-semibold transition-colors ${
              isBusiness ? 'bg-solid-indigo hover:bg-solid-indigo-hover' : 'bg-solid-brand hover:bg-solid-brand-hover'
            }`}
            aria-label={t('helpersDir.viewProfileAria', { name: helper.businessName })}
          >
            {isBusiness ? <Building2 className="w-3.5 h-3.5" aria-hidden="true" /> : <CalendarCheck className="w-3.5 h-3.5" aria-hidden="true" />}
            {isBusiness ? t('helpersDir.viewBusiness') : t('helpersDir.viewAndBook')}
          </Link>
        </div>

        {/* Group 1, items 4-5: shortlist + comparison. Saving is helper-only
            (the saved-helpers API stores helper users); comparison is local. */}
        <div className="flex gap-2 pt-1">
          {!isBusiness && onToggleSave && (
            <button
              type="button"
              onClick={() => onToggleSave(helper.id)}
              aria-pressed={!!saved}
              className={`flex items-center justify-center gap-1.5 flex-1 py-2 rounded-xl border text-xs font-medium transition-colors ${
                saved
                  ? 'border-line-rose-500 bg-rose-500/15 text-fg-rose'
                  : 'border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white'
              }`} data-track="ui.4f6ace4fb4.2"
            >
              <Heart className="w-3.5 h-3.5" aria-hidden="true" fill={saved ? 'currentColor' : 'none'} />
              {saved ? t('helpersDir.saved') : t('helpersDir.saveToShortlist')}
            </button>
          )}
          {onToggleCompare && (
            <button
              type="button"
              onClick={() => onToggleCompare(helper.id)}
              aria-pressed={!!comparing}
              className={`flex items-center justify-center gap-1.5 flex-1 py-2 rounded-xl border text-xs font-medium transition-colors ${
                comparing
                  ? 'border-brand-500 bg-brand-500/28 text-fg-brand'
                  : 'border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white'
              }`} data-track="ui.4f6ace4fb4.3"
            >
              <GitCompare className="w-3.5 h-3.5" aria-hidden="true" />
              {comparing ? t('helpersDir.inComparison') : t('helpersDir.compare')}
            </button>
          )}
        </div>
      </div>
    </article>
  );
};

export default HelperCard;
