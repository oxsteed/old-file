import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Layers3,
  LifeBuoy,
  MessageSquare,
  Search,
  UserRound,
  UserRoundCheck,
} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import ResourcesPage from '../components/resources/ResourcesPage';
import JsonLd, { buildBreadcrumbList, buildItemList } from '../components/JsonLd';
import useAuth from '../hooks/useAuth';
import {
  getHowItWorksStory,
  rememberStoryRole,
  readRememberedStoryRole,
  selectHowItWorksStory,
  STORY_ROLE_KEYS,
} from '../utils/howItWorksRoleModel';
import { getExperienceArea, getExperienceAreaKeys, experienceAreaTranslationKey } from '../utils/experienceGuideModel';
import './FeatureGuidePage.css';

const ICONS = {
  ArrowRight,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock3,
  Layers3,
  LifeBuoy,
  MessageSquare,
  Search,
  UserRoundCheck,
};

const STEP_ACTIONS = {
  customer: [['postJob'], ['findHelpers'], ['bookings', 'messages']],
  helper: [['browseJobs'], ['profile'], ['messages', 'calendar']],
  business: [['hub', 'support'], ['calendar'], ['messages']],
};

const FEATURED_GUIDES = ['marketplace', 'calendar', 'messages'];

function Icon({ name, size = 20, strokeWidth = 2 }) {
  const Component = ICONS[name] || ArrowRight;
  return <Component aria-hidden="true" size={size} strokeWidth={strokeWidth} />;
}

// Static, code-native product illustrations. They never simulate live
// requests, real helpers, calendars, chats or clickable form controls.
function PreviewArtwork({ index }) {
  if (index === 0) {
    return (
      <div className="how-works-artwork how-works-artwork--form" aria-hidden="true">
        <div className="how-works-artwork__field"><i /><i /></div>
        <div className="how-works-artwork__fields">
          <span><Search size={13} /><i /></span>
          <span><CalendarDays size={13} /><i /></span>
        </div>
        <span className="how-works-artwork__accent-bar"><i /></span>
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="how-works-artwork how-works-artwork--responses" aria-hidden="true">
        {[0, 1, 2].map((n) => (
          <div className="how-works-response-illustration" key={n}>
            <span className="how-works-response-illustration__avatar"><UserRound size={19} /></span>
            <span className="how-works-artwork__lines"><i /><i /><i /></span>
            <span className="how-works-response-illustration__edge"><i /></span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="how-works-artwork how-works-artwork--schedule" aria-hidden="true">
      <div className="how-works-calendar-illustration">
        <CalendarDays size={18} />
        <div className="how-works-calendar-grid">
          {Array.from({ length: 24 }, (_, day) => <i className={day === 12 ? 'is-highlighted' : ''} key={day} />)}
        </div>
      </div>
      <div className="how-works-chat-illustration">
        <MessageSquare size={18} />
        <span><i /><i /></span>
        <span><i /><i /></span>
        <span className="how-works-chat-illustration__composer"><i /><ArrowRight size={13} /></span>
      </div>
    </div>
  );
}

function StoryStep({ step, index, story, t }) {
  const base = `howOxsteedWorks.experience.steps.${story.role}.${step.key}`;
  const actionKeys = STEP_ACTIONS[story.role][index];
  const stepActions = story.cards.filter(({ key }) => actionKeys.includes(key));
  return (
    <article className="how-works-step" data-step-index={index}>
      <div className="company-pair how-works-step__copy">
        <span className="company-number" aria-hidden="true">{index + 1}</span>
        <div>
          <h3 className="company-card-title">{t(`${base}.title`)}</h3>
          <p className="company-copy">{t(`${base}.description`)}</p>
        </div>
        {index < story.steps.length - 1 && <ArrowRight size={21} className="how-works-step__arrow company-icon-rtl" aria-hidden="true" />}
      </div>
      <div className="how-works-preview" aria-label={t(`${base}.cardAria`)}>
        <div className="how-works-preview__surface">
          <div className="how-works-preview__head">
            <Icon name={step.icon} size={17} />
            <strong>{t(`${base}.cardTitle`)}</strong>
            <span className="how-works-preview__status"><CheckCircle2 size={13} aria-hidden="true" />{t(`${base}.status`)}</span>
          </div>
          <PreviewArtwork index={index} />
          <div className="how-works-preview__caption">
            <strong>{t(`${base}.cardHeadline`)}</strong>
            <span>{t(`${base}.cardDetail`)}</span>
          </div>
        </div>
      </div>
      <div className="company-actions how-works-step__actions">
        {stepActions.map((card) => (
          <Link
            className={`company-button${card.key === story.primary.key || card.key === 'bookings' ? ' company-button--primary' : ''}`}
            key={card.key}
            to={card.to}
            title={t(`howOxsteedWorks.experience.cards.${story.role}.${card.key}.description`)}
          >
            {card.key === story.primary.key || card.key === story.secondary.key
              ? t(`howOxsteedWorks.experience.actions.${story.role}.${card.key}`)
              : t(`howOxsteedWorks.experience.cards.${story.role}.${card.key}.title`)}
          </Link>
        ))}
      </div>
    </article>
  );
}

export default function FeatureGuidePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [selectedRole, setSelectedRole] = useState('customer');
  const tabRefs = useRef({});

  useEffect(() => {
    setSelectedRole(selectHowItWorksStory(user, readRememberedStoryRole()).role);
  }, [user]);

  const story = useMemo(() => getHowItWorksStory(user, selectedRole), [user, selectedRole]);
  const availableKeys = getExperienceAreaKeys();
  const guideKeys = [...FEATURED_GUIDES.filter((key) => availableKeys.includes(key)), ...availableKeys.filter((key) => !FEATURED_GUIDES.includes(key))];

  const changeRole = (role) => {
    setSelectedRole(role);
    rememberStoryRole(role);
  };

  const changeRoleWithKeyboard = (event, role) => {
    const index = STORY_ROLE_KEYS.indexOf(role);
    const rtl = window.getComputedStyle(event.currentTarget).direction === 'rtl';
    let next;
    if (event.key === 'Home') next = STORY_ROLE_KEYS[0];
    else if (event.key === 'End') next = STORY_ROLE_KEYS[STORY_ROLE_KEYS.length - 1];
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      const offset = (event.key === 'ArrowRight' ? 1 : -1) * (rtl ? -1 : 1);
      next = STORY_ROLE_KEYS[(index + offset + STORY_ROLE_KEYS.length) % STORY_ROLE_KEYS.length];
    } else return;
    event.preventDefault();
    changeRole(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <PageShell>
      <PageMeta
        title={t('howOxsteedWorks.experience.metaTitle')}
        description={t('howOxsteedWorks.experience.metaDescription')}
      />
      {/* SEO: BreadcrumbList plus an ItemList of the experience guides this
          page actually links to. No FAQPage: this page renders no FAQs. */}
      <JsonLd data={buildBreadcrumbList([
        { name: 'Home', url: 'https://oxsteed.com/' },
        { name: 'How it works', url: 'https://oxsteed.com/how-it-works' },
      ])} />
      <JsonLd data={buildItemList(availableKeys.map((areaKey) => ({
        name: t(`experienceGuides.areas.${experienceAreaTranslationKey(areaKey)}.title`, { defaultValue: areaKey }),
        url: `https://oxsteed.com/how-it-works/${areaKey}`,
      })))} />
      <ResourcesPage className="how-works-page">
        <header className="company-title-block how-works-header">
          <p className="how-works-kicker">{t('howOxsteedWorks.experience.redesign.kicker')}</p>
          <h1 className="company-heading" id="how-works-title">{t('howOxsteedWorks.experience.title')}</h1>
          <p className="company-lead">{t('howOxsteedWorks.experience.redesign.lead')}</p>
        </header>
        <section className="how-works-role-section" aria-label={t('howOxsteedWorks.experience.chooseRole')}>
          <div className="how-works-role-tabs" role="tablist" aria-label={t('howOxsteedWorks.experience.roleChooserAria')}>
            {STORY_ROLE_KEYS.map((role) => (
              <button
                key={role}
                id={`how-works-role-${role}`}
                ref={(element) => { tabRefs.current[role] = element; }}
                type="button"
                role="tab"
                aria-selected={selectedRole === role}
                aria-controls="how-works-story"
                tabIndex={selectedRole === role ? 0 : -1}
                className={`how-works-role-tab${selectedRole === role ? ' is-selected' : ''}`}
                onClick={() => changeRole(role)}
                onKeyDown={(event) => changeRoleWithKeyboard(event, role)}
                data-track="ui.6b94de402f.1"
              >
                {t(`howOxsteedWorks.experience.roles.${role}.label`)}
              </button>
            ))}
          </div>
          <p className="company-copy how-works-role-hint">{t('howOxsteedWorks.experience.roleHint')}</p>
        </section>

        <section
          id="how-works-story"
          className="company-surface how-works-story"
          role="tabpanel"
          aria-labelledby={`how-works-role-${selectedRole}`}
          tabIndex={0}
        >
          <div className="how-works-story-intro">
            <h2 className="company-card-title">{t(`howOxsteedWorks.experience.roles.${story.role}.title`)}</h2>
            <p className="company-copy">{t(`howOxsteedWorks.experience.roles.${story.role}.description`)}</p>
          </div>
          <div className="company-three how-works-story__steps">
            {story.steps.map((step, index) => (
              <StoryStep key={`${story.role}-${step.key}`} step={step} index={index} story={story} t={t} />
            ))}
          </div>
        </section>

        <section className="how-works-experience-directory" aria-labelledby="how-works-experience-title">
          <h2 className="company-section-title" id="how-works-experience-title">{t('howOxsteedWorks.experience.redesign.guidesTitle')}</h2>
          <div className="company-three how-works-guide-grid">
            {guideKeys.map((areaKey) => {
              const area = getExperienceArea(areaKey);
              const translationKey = experienceAreaTranslationKey(areaKey);
              const previewIcon = areaKey === 'marketplace' ? 'Search' : areaKey === 'calendar' ? 'Layers3' : areaKey === 'messages' ? 'MessageSquare' : area.enabled ? 'ArrowRight' : 'Clock3';
              return (
                <Link className="company-surface how-works-action-card" key={areaKey} to={`/how-it-works/${areaKey}`}>
                  <span className="company-accent-icon"><Icon name={previewIcon} size={32} strokeWidth={1.65} /></span>
                  <span className="how-works-action-card__copy">
                    <strong className="company-card-title">{t(`experienceGuides.areas.${translationKey}.title`, { defaultValue: areaKey })}</strong>
                    <span className="company-copy">{t(`experienceGuides.areas.${translationKey}.description`, { defaultValue: t('experienceGuides.directoryDescription') })}</span>
                  </span>
                  <ArrowRight className="company-accent-icon company-icon-rtl how-works-action-card__arrow" size={21} aria-hidden="true" />
                </Link>
              );
            })}
          </div>
        </section>

        <section className="company-section how-works-bottom-cta" aria-labelledby="how-works-bottom-title">
          <div>
            <p className="how-works-kicker">{t('howOxsteedWorks.experience.nextKicker')}</p>
            <h2 className="company-section-title" id="how-works-bottom-title">{t('howOxsteedWorks.experience.nextTitle')}</h2>
            <p className="company-copy">{t('howOxsteedWorks.experience.nextDescription')}</p>
          </div>
          <Link className="company-button company-button--primary" to={story.primary.to}>
            {t(`howOxsteedWorks.experience.actions.${story.role}.${story.primary.key}`)} <ArrowRight className="company-icon-rtl" size={17} aria-hidden="true" />
          </Link>
        </section>
      </ResourcesPage>
    </PageShell>
  );
}
