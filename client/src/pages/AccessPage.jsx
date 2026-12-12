import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, Briefcase, Building2, Camera, GraduationCap, Hammer, HeartHandshake, Languages,
  MessagesSquare, Network, Package, ShoppingBag, Soup, Sparkles, Store, TrendingUp, Truck,
  UtensilsCrossed, Users, Wallet,
} from 'lucide-react';
import PageShell from '../components/PageShell';
import AuthNavbar from '../components/AuthNavbar';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../hooks/useAuth';
import { useFeatureAccess } from '../components/featureAccess/FeatureAccessContext';
import { fetchAccessAreas } from '../api/accessControl';
import { accessActionKey, accessBadge, groupAccessAreas, identityModel, isSectorKey, safeAccessHref } from '../utils/accessAreas';
import './AccessPage.css';

const ICONS = {
  helper: Users,
  product_marketplace: ShoppingBag,
  media: Camera,
  learn: GraduationCap,
  careers: Briefcase,
  translator: Languages,
  business_owner: Store,
  restaurant_owner: Soup,
  restaurant_team: UtensilsCrossed,
  local_delivery: Truck,
  consultant: MessagesSquare,
  tool_rental: Hammer,
  logistics: Package,
  franchise: Building2,
  oxsteed_credit: Wallet,
  partner_affiliate: HeartHandshake,
  investor: TrendingUp,
  vortex_network: Network,
};

function AreaIcon({ sector, size = 22 }) {
  const Icon = ICONS[sector] || Sparkles;
  return <Icon size={size} aria-hidden="true" />;
}

// Area copy: the Access page's own titles first, then the sector catalog.
function useAreaCopy() {
  const { t } = useTranslation();
  return (sector) => ({
    title: t(`access.areas.${sector}.title`, { defaultValue: t(`accessControl.sectors.${sector}`, { defaultValue: sector }) }),
    body: t(`access.areas.${sector}.body`, { defaultValue: t(`accessControl.sectorCard.${sector}`, { defaultValue: '' }) }),
    short: t(`access.areas.${sector}.short`, { defaultValue: t(`accessControl.sectorNav.${sector}`, { defaultValue: sector }) }),
  });
}

function useAccessAreas() {
  const { user } = useAuth();
  const access = useFeatureAccess();
  const [state, setState] = useState({ loading: true, data: null, error: false });
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: false }));
    try {
      const data = await fetchAccessAreas();
      setState({ loading: false, data, error: false });
      // A just-claimed invite changes what navigation may show.
      if (data?.claimed?.length) access?.refresh?.();
    } catch {
      // Fail closed: show nothing rather than a guess.
      setState({ loading: false, data: null, error: true });
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);
  useEffect(() => { load(); }, [load]);
  return { ...state, reload: load };
}

function AreaCard({ area }) {
  const { t } = useTranslation();
  const copy = useAreaCopy()(area.sector);
  const badge = accessBadge(area);
  const actionKey = accessActionKey(area);
  const href = safeAccessHref(area.href);
  return (
    <article className="access-card" data-sector={area.sector} data-status={area.status}>
      <span className="access-ico"><AreaIcon sector={area.sector} /></span>
      <div className="access-copy">
        <h3>{copy.title}</h3>
        {copy.body ? <p>{copy.body}</p> : null}
      </div>
      <div className="access-actions">
        {badge ? <span className={`access-badge ${badge.tone}`}>{t(badge.key)}</span> : null}
        {area.status === 'in_review' ? (
          <span className="access-note">{t('access.reviewNote')}</span>
        ) : null}
        {actionKey && href ? (
          <Link className="access-cta ghost" to={href} aria-label={`${t(actionKey)}: ${copy.title}`}>{t(actionKey)}</Link>
        ) : null}
      </div>
    </article>
  );
}

const EMAIL_SLOT = '%%EMAIL%%';

function InvitedBanner({ area, email }) {
  const { t } = useTranslation();
  const copy = useAreaCopy()(area.sector);
  const href = safeAccessHref(area.href);
  return (
    <section className="access-invite" data-sector={area.sector} aria-labelledby={`invite-${area.sector}`}>
      <span className="access-ico"><AreaIcon sector={area.sector} size={26} /></span>
      <div className="access-copy">
        <div className="access-kicker">{t('access.invitedKicker')}</div>
        <h2 id={`invite-${area.sector}`}>{copy.title}</h2>
        <p>
          {email ? (() => {
            // Keep the email as one left-to-right run inside any language.
            const [before, after = ''] = t('access.invitedLead', { email: EMAIL_SLOT }).split(EMAIL_SLOT);
            return <>{before}<b dir="ltr">{email}</b>{after}</>;
          })() : t('access.invitedLeadPlain')}
        </p>
      </div>
      {href ? <Link className="access-cta" to={href} aria-label={`${t('access.action.open')}: ${copy.title}`}>{t('access.action.open')}</Link> : null}
    </section>
  );
}

export default function AccessPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { loading, data, error, reload } = useAccessAreas();
  const signedIn = Boolean(user?.id);
  // D-2009: state drives the section, so a held area never sits under Apply.
  const grouped = groupAccessAreas(data);

  return (
    <PageShell>
      <PageMeta title={t('access.title')} description={t('access.lead')} url="https://oxsteed.com/access" />
      <div className="access-page" data-testid="access-page">
        <p className="access-page-kicker">{t('access.kicker')}</p>
        <h1>{t('access.title')}</h1>
        {signedIn && identityModel(user) ? (
          <p className="access-lead">
            {identityModel(user).email ? <b dir="ltr">{identityModel(user).email}</b> : null}
            {' '}
            {identityModel(user).verified ? t('nav.identityVerified') : t('access.settings.identityNotVerified')}
          </p>
        ) : null}
        <p className="access-lead">{signedIn ? t('access.lead') : t('access.leadGuest')}</p>
        {!signedIn ? (
          <div className="access-guest-actions">
            <Link className="access-cta" to={`/login?next=${encodeURIComponent('/access')}`}>{t('access.signIn')}</Link>
            <Link className="access-cta ghost" to="/join">{t('access.createAccount')}</Link>
          </div>
        ) : null}
        {loading && !data ? <p role="status" className="access-status">{t('access.loading')}</p> : null}
        {error ? (
          <div role="alert" className="access-error">
            <p>{t('access.unavailable')}</p>
            <button type="button" className="access-cta ghost" onClick={reload}>{t('access.retry')}</button>
          </div>
        ) : null}
        {data ? (
          <>
            {grouped.invited.length ? (
              <div className="access-invited">
                {grouped.invited.map((area) => (
                  <InvitedBanner key={area.sector} area={area} email={user?.email_verified ? user?.email : null} />
                ))}
              </div>
            ) : null}
            <section className="access-section" aria-labelledby="access-ready-title">
              <h2 id="access-ready-title">{t('access.readyTitle')}</h2>
              {grouped.ready.length ? (
                <div className="access-cards">{grouped.ready.map((area) => <AreaCard key={area.sector} area={area} />)}</div>
              ) : <p className="access-empty">{t('access.emptyReady')}</p>}
            </section>
            <section className="access-section" aria-labelledby="access-apply-title">
              <h2 id="access-apply-title">{t('access.applyTitle')}</h2>
              {grouped.apply.length ? (
                <div className="access-cards">{grouped.apply.map((area) => <AreaCard key={area.sector} area={area} />)}</div>
              ) : <p className="access-empty">{t('access.emptyApply')}</p>}
            </section>
          </>
        ) : null}
      </div>
    </PageShell>
  );
}

/**
 * Shown right after someone signs up (or signs in) with an invite tied to
 * their verified email: the invited area is already open, no application.
 */
export function AccessWelcomePage() {
  const { t } = useTranslation();
  const { sectorKey } = useParams();
  const { user } = useAuth();
  const { loading, data, error } = useAccessAreas();
  const copy = useAreaCopy()(sectorKey);
  if (!isSectorKey(sectorKey)) return <Navigate to="/access" replace />;
  if (!user?.id) return <Navigate to={`/login?next=${encodeURIComponent(`/access/welcome/${sectorKey}`)}`} replace />;
  if (loading && !data) {
    return <div className="access-welcome-wrap"><p role="status" className="access-status">{t('access.loading')}</p></div>;
  }
  const area = (data?.invited || []).find((a) => a.sector === sectorKey);
  // Not invited (or the sector was turned off): the Access page explains the rest.
  if (error || !area) return <Navigate to="/access" replace />;
  const href = safeAccessHref(area.href) || '/access';
  const firstName = user?.first_name || user?.firstName || '';
  return (
    <div className="access-welcome-wrap" data-testid="access-welcome">
      <PageMeta title={t('access.welcome.title', { name: copy.title })} url={`https://oxsteed.com/access/welcome/${sectorKey}`} />
      <AuthNavbar links={[]} cta={null} />
      <main className="access-welcome-card">
        <span className="access-ico"><AreaIcon sector={sectorKey} size={34} /></span>
        <div className="access-page-kicker">{t('access.welcome.kicker')}</div>
        <h1>{t('access.welcome.title', { name: copy.title })}</h1>
        <p className="access-lead">{firstName ? t('access.welcome.lead', { firstName }) : t('access.welcome.leadPlain')}</p>
        <Link className="access-cta big" to={href}>
          {t('access.welcome.enter', { name: copy.short })}
          <ArrowRight size={18} aria-hidden="true" className="access-arrow" />
        </Link>
        <div><Link className="access-back" to="/access">{t('access.welcome.back')}</Link></div>
      </main>
    </div>
  );
}
