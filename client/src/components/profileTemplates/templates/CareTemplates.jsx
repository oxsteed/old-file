// CareTemplates.jsx — Care & Education templates (4 templates)
// Per-template internal migration checkpoint (2026-12-19): this family
// composes semantic tone pairs (violet/success/indigo/warning) and the
// shared template surfaces in index.css. No hex, pale-hue Tailwind
// class, inline style, hardcoded price, or English copy lives here;
// every string is a profileTemplates.* key in en/es/fr/ht/ar, and
// invented credentials, availability, requirements, and zero stats
// were deleted rather than localized (page honesty).
import { useTranslation } from 'react-i18next';
import {
  StarRating, Avatar, BadgeList, GalleryGrid, ReviewCard, FAQList,
  LocationChip, ContactRow, SectionHead, StatsRow,
  HorizontalServiceBar, SpecialtyPill,
} from '../shared.jsx';
import { Heart, Star, Baby, BookOpen } from 'lucide-react';

function Hero({ tone, eyebrow, icon: Icon, helper, countText, children }) {
  return (
    <div className={`ox-tone-${tone} ox-template-hero`}>
      <div className="max-w-5xl mx-auto px-6 py-10">
        <div className="flex flex-col sm:flex-row items-center gap-5">
          <Avatar src={helper.avatar} name={helper.ownerName} size={88}
            className="ox-template-avatar flex-shrink-0" />
          <div className="text-center sm:text-start flex-1">
            <span className="ox-template-eyebrow flex items-center gap-2 justify-center sm:justify-start mb-1">
              {Icon ? <Icon size={13} aria-hidden="true" /> : null}{eyebrow}
            </span>
            <h1 className="text-3xl font-black">{helper.businessName}</h1>
            {helper.tagline ? <p className="text-sm mt-1">{helper.tagline}</p> : null}
            <div className="flex flex-wrap items-center gap-3 mt-2 justify-center sm:justify-start">
              <StarRating rating={helper.rating} size={13} />
              {countText ? <span className="text-xs">{countText}</span> : null}
              <LocationChip city={helper.city} state={helper.state} className="text-xs" />
            </div>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

function Panel({ title, titleClass = '', children }) {
  return (
    <section className="ox-template-section">
      {title ? <SectionHead className={titleClass}>{title}</SectionHead> : null}
      {children}
    </section>
  );
}

function Services({ title, services, tone }) {
  if (!services.length) return null;
  return (
    <Panel title={title}>
      <div className="space-y-2">
        {services.map((s) => (
          <HorizontalServiceBar key={s.id} service={s}
            accentColor={`var(--${tone === 'violet' || tone === 'indigo' ? 'accent' : 'tone'}-${tone}-border)`}
            bgClass={`ox-tone-${tone} ox-template-tone-card`} />
        ))}
      </div>
    </Panel>
  );
}

function Reviews({ title, reviews, tone, cols = false }) {
  if (!reviews.length) return null;
  return (
    <Panel title={title}>
      <div className={cols ? 'grid sm:grid-cols-2 gap-3' : 'space-y-3'}>
        {reviews.slice(0, 4).map((r) => (
          <ReviewCard key={r.id} review={r} cardClass={`ox-tone-${tone} ox-template-tone-card`} />
        ))}
      </div>
    </Panel>
  );
}

function Sidebar({ helper, phone, website, faqs, tone, badgesTitle, faqTitle }) {
  const hasStats = Number(helper.rating) > 0 || Number(helper.reviewCount) > 0 || Number(helper.jobsCompleted) > 0;
  return (
    <div className="space-y-4">
      {hasStats ? (
        <Panel>
          <StatsRow rating={helper.rating} reviewCount={helper.reviewCount}
            jobsCompleted={helper.jobsCompleted} labelClass="ox-template-muted" />
        </Panel>
      ) : null}
      {helper.badges.length > 0 ? (
        <Panel title={badgesTitle} titleClass="text-sm">
          <BadgeList badges={helper.badges} tone={tone} />
        </Panel>
      ) : null}
      {phone || website ? (
        <Panel>
          <ContactRow phone={phone} website={website} linkClass="ox-template-link" />
        </Panel>
      ) : null}
      {faqs.length > 0 ? (
        <Panel title={faqTitle} titleClass="text-sm">
          <FAQList faqs={faqs} itemClass={`ox-tone-${tone} ox-template-tone-card`} />
        </Panel>
      ) : null}
    </div>
  );
}

// ─── 17. CARE & TRUST ────────────────────────────────────────────────────────
export function CareTrustTemplate({ profileData }) {
  const { t } = useTranslation();
  const { helper, services, reviews, faqs, phone, website } = profileData;
  const careTypes = [
    t('profileTemplates.care.types.elderCare'),
    t('profileTemplates.care.types.disabilitySupport'),
    t('profileTemplates.care.types.postSurgeryRecovery'),
    t('profileTemplates.care.types.companionship'),
    t('profileTemplates.care.types.medicationReminders'),
    t('profileTemplates.care.types.mealPreparation'),
    t('profileTemplates.care.types.lightHousekeeping'),
    t('profileTemplates.care.types.transportation'),
  ];
  return (
    <div className="ox-template-page font-sans">
      <Hero tone="violet" helper={helper} eyebrow={t('profileTemplates.care.trustedCaregiver')}
        countText={Number(helper.reviewCount) > 0
          ? t('profileTemplates.care.familiesServed', { count: helper.reviewCount }) : ''} />
      <div className="max-w-5xl mx-auto px-4 py-8 grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-5">
          {helper.bio ? (
            <Panel title={t('profileTemplates.aboutMe')}>
              <p className="leading-relaxed text-sm">{helper.bio}</p>
            </Panel>
          ) : null}
          <Panel title={t('profileTemplates.care.specialties')}>
            <div className="grid grid-cols-2 gap-2">
              {careTypes.map((c) => (
                <div key={c} className="flex items-center gap-2 py-1">
                  <Heart size={13} className="flex-shrink-0" aria-hidden="true" />
                  <span className="text-sm">{c}</span>
                </div>
              ))}
            </div>
          </Panel>
          <Services title={t('profileTemplates.servicesRates')} services={services} tone="violet" />
          <Reviews title={t('profileTemplates.care.familyReviews')} reviews={reviews} tone="violet" />
        </div>
        <Sidebar helper={helper} phone={phone} website={website} faqs={faqs} tone="violet"
          badgesTitle={t('profileTemplates.licensesCertifications')} faqTitle={t('profileTemplates.faq')} />
      </div>
    </div>
  );
}

// ─── 18. PET SERVICES ────────────────────────────────────────────────────────
export function PetServicesTemplate({ profileData }) {
  const { t } = useTranslation();
  const { helper, services, gallery, reviews, faqs, phone, website } = profileData;
  const petTypes = [
    t('profileTemplates.pet.types.smallDogs'),
    t('profileTemplates.pet.types.mediumDogs'),
    t('profileTemplates.pet.types.largeDogs'),
    t('profileTemplates.pet.types.cats'),
    t('profileTemplates.pet.types.puppies'),
    t('profileTemplates.pet.types.seniorPets'),
    t('profileTemplates.pet.types.multiplePets'),
    t('profileTemplates.pet.types.exoticPets'),
  ];
  return (
    <div className="ox-template-page font-sans">
      <Hero tone="success" helper={helper} eyebrow={t('profileTemplates.pet.professionalPetCare')}
        countText={Number(helper.reviewCount) > 0
          ? t('profileTemplates.pet.happyPetParents', { count: helper.reviewCount }) : ''}>
        {Number(helper.jobsCompleted) > 0 ? (
          <div className="ox-tone-success ox-template-tone-card rounded-2xl p-4 text-center">
            <div className="text-3xl font-black">{helper.jobsCompleted}</div>
            <div className="text-xs">{t('profileTemplates.pet.happyPetsCaredFor')}</div>
          </div>
        ) : null}
      </Hero>
      <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
        <Panel title={t('profileTemplates.pet.petsIWorkWith')}>
          <div className="flex flex-wrap gap-2">
            {petTypes.map((p) => <SpecialtyPill key={p} label={p} tone="success" />)}
          </div>
        </Panel>
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">
            <Services title={t('profileTemplates.services')} services={services} tone="success" />
            {helper.bio ? (
              <Panel title={t('profileTemplates.pet.aboutMeAnimals')}>
                <p className="leading-relaxed text-sm">{helper.bio}</p>
              </Panel>
            ) : null}
            {gallery.length > 0 ? (
              <Panel title={t('profileTemplates.pet.furryFriends')}>
                <GalleryGrid gallery={gallery} cols={3} rounded="rounded-xl" />
              </Panel>
            ) : null}
            <Reviews title={t('profileTemplates.pet.happyParentsSay')} reviews={reviews} tone="success" cols />
          </div>
          <Sidebar helper={helper} phone={phone} website={website} faqs={faqs} tone="success"
            badgesTitle={t('profileTemplates.certifications')} faqTitle={t('profileTemplates.faq')} />
        </div>
      </div>
    </div>
  );
}

// ─── 19. TUTORING & EDUCATION ────────────────────────────────────────────────
export function TutoringEducationTemplate({ profileData }) {
  const { t } = useTranslation();
  const { helper, services, reviews, faqs, phone, website } = profileData;
  const subjects = [
    t('profileTemplates.tutoring.subjects.math'),
    t('profileTemplates.tutoring.subjects.algebra'),
    t('profileTemplates.tutoring.subjects.calculus'),
    t('profileTemplates.tutoring.subjects.physics'),
    t('profileTemplates.tutoring.subjects.chemistry'),
    t('profileTemplates.tutoring.subjects.biology'),
    t('profileTemplates.tutoring.subjects.english'),
    t('profileTemplates.tutoring.subjects.essayWriting'),
    t('profileTemplates.tutoring.subjects.history'),
    t('profileTemplates.tutoring.subjects.spanish'),
    t('profileTemplates.tutoring.subjects.french'),
    t('profileTemplates.tutoring.subjects.satPrep'),
    t('profileTemplates.tutoring.subjects.actPrep'),
    t('profileTemplates.tutoring.subjects.apCourses'),
  ];
  const gradeLevels = [
    t('profileTemplates.tutoring.grades.elementary'),
    t('profileTemplates.tutoring.grades.middleSchool'),
    t('profileTemplates.tutoring.grades.highSchool'),
    t('profileTemplates.tutoring.grades.college'),
    t('profileTemplates.tutoring.grades.adultLearners'),
  ];
  return (
    <div className="ox-template-page font-sans">
      <Hero tone="indigo" helper={helper} icon={BookOpen}
        eyebrow={t('profileTemplates.tutoring.academicTutor')}
        countText={Number(helper.reviewCount) > 0
          ? t('profileTemplates.tutoring.students', { count: helper.reviewCount }) : ''} />
      <div className="max-w-5xl mx-auto px-4 py-8 grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-5">
          <Panel title={t('profileTemplates.tutoring.gradeLevels')}>
            <div className="flex flex-wrap gap-2">
              {gradeLevels.map((g) => <SpecialtyPill key={g} label={g} tone="indigo" />)}
            </div>
          </Panel>
          <Panel title={t('profileTemplates.tutoring.subjectsTitle')}>
            <div className="flex flex-wrap gap-2">
              {subjects.map((s) => <SpecialtyPill key={s} label={s} tone="indigo" />)}
            </div>
          </Panel>
          {helper.bio ? (
            <Panel title={t('profileTemplates.aboutMe')}>
              <p className="leading-relaxed text-sm">{helper.bio}</p>
            </Panel>
          ) : null}
          <Services title={t('profileTemplates.tutoring.sessionTypesRates')} services={services} tone="indigo" />
          <Reviews title={t('profileTemplates.tutoring.studentReviews')} reviews={reviews} tone="indigo" />
        </div>
        <Sidebar helper={helper} phone={phone} website={website} faqs={faqs} tone="indigo"
          badgesTitle={t('profileTemplates.tutoring.qualifications')} faqTitle={t('profileTemplates.faq')} />
      </div>
    </div>
  );
}

// ─── 20. CHILD DEVELOPMENT ───────────────────────────────────────────────────
export function ChildDevelopmentTemplate({ profileData }) {
  const { t } = useTranslation();
  const { helper, services, gallery, reviews, faqs, phone, website } = profileData;
  const ageGroups = [
    { label: t('profileTemplates.child.ages.infants'), range: t('profileTemplates.child.ages.infantsRange'), tone: 'warning' },
    { label: t('profileTemplates.child.ages.toddlers'), range: t('profileTemplates.child.ages.toddlersRange'), tone: 'success' },
    { label: t('profileTemplates.child.ages.preschool'), range: t('profileTemplates.child.ages.preschoolRange'), tone: 'info' },
    { label: t('profileTemplates.child.ages.schoolAge'), range: t('profileTemplates.child.ages.schoolAgeRange'), tone: 'error' },
  ];
  const activities = [
    t('profileTemplates.child.activities.sensoryPlay'),
    t('profileTemplates.child.activities.creativeArts'),
    t('profileTemplates.child.activities.storytelling'),
    t('profileTemplates.child.activities.musicMovement'),
    t('profileTemplates.child.activities.outdoorExploration'),
    t('profileTemplates.child.activities.learningThroughPlay'),
    t('profileTemplates.child.activities.socialSkills'),
    t('profileTemplates.child.activities.fineMotor'),
  ];
  return (
    <div className="ox-template-page font-sans">
      <Hero tone="warning" helper={helper} icon={Baby}
        eyebrow={t('profileTemplates.child.specialist')}
        countText={Number(helper.reviewCount) > 0
          ? t('profileTemplates.child.families', { count: helper.reviewCount }) : ''} />
      <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <section>
          <p className="ox-tone-warning ox-template-eyebrow mb-3">{t('profileTemplates.child.ageGroups')}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {ageGroups.map((ag) => (
              <div key={ag.label} className={`ox-tone-${ag.tone} ox-template-tone-card rounded-2xl p-4 text-center`}>
                <div className="text-2xl font-black">{ag.label}</div>
                <div className="text-xs mt-1 font-semibold">{ag.range}</div>
              </div>
            ))}
          </div>
        </section>
        <div className="grid lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-5">
            <Panel title={t('profileTemplates.child.activitiesTitle')}>
              <div className="grid grid-cols-2 gap-2">
                {activities.map((a) => (
                  <div key={a} className="flex items-center gap-2 py-1">
                    <Star size={12} className="flex-shrink-0" aria-hidden="true" />
                    <span className="text-sm">{a}</span>
                  </div>
                ))}
              </div>
            </Panel>
            {helper.bio ? (
              <Panel title={t('profileTemplates.aboutMe')}>
                <p className="leading-relaxed text-sm">{helper.bio}</p>
              </Panel>
            ) : null}
            <Services title={t('profileTemplates.child.programsSessions')} services={services} tone="warning" />
            {gallery.length > 0 ? (
              <Panel title={t('profileTemplates.child.learningInAction')}>
                <GalleryGrid gallery={gallery} cols={3} rounded="rounded-xl" />
              </Panel>
            ) : null}
            <Reviews title={t('profileTemplates.child.whatParentsSay')} reviews={reviews} tone="warning" cols />
          </div>
          <Sidebar helper={helper} phone={phone} website={website} faqs={faqs} tone="warning"
            badgesTitle={t('profileTemplates.child.safetyCertifications')} faqTitle={t('profileTemplates.faq')} />
        </div>
      </div>
    </div>
  );
}
