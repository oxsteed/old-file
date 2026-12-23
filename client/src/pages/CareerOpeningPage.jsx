import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import JsonLd, { buildBreadcrumbList } from '../components/JsonLd';
import { useAuth } from '../context/AuthContext';
import { readLastSubmission, rememberLastSubmission } from '../hooks/useProfilePrefill';
import {
  applyToCareerOpening, confirmGuestApplication, getCareerFacts, getPublicCareerOpening, getScreenerDefaults, startGuestApplication,
  trackCareerEvent,
} from '../api/careers';
import { Check, ErrorNotice, Field, Loading, LoadError, Notice, YesNo, useCareerErrors, useLoad } from '../components/careers/ui';
import EeoForm from '../components/careers/EeoForm';
import OpeningActions from '../components/careers/marketplace/OpeningActions';
import ScreenerFields from '../components/careers/marketplace/ScreenerFields';
import { missingScreenerAnswers, screenerPayload } from '../features/careers/marketplaceModel';
import {
  applicationPayload, fieldErrorsFrom, formatDate, formatPayRange, localizedOpening,
} from '../features/careers/careersModel';
import TurnstileWidget from '../components/TurnstileWidget';
import SectionLoadError from '../components/SectionLoadError';
import useCaptcha, { isCaptchaError } from '../hooks/useCaptcha';
import '../styles/CareerSystem.css';

const EMPTY_APPLY = {
  authorized_to_work: null, needs_sponsorship: null, preferred_location_ids: [], languages: '', cover_letter: '',
  resume_url: '', accommodation_requested: false, share_fact_types: null, eeo: {},
};
const EMPTY_GUEST = { first_name: '', last_name: '', email: '', phone: '', city: '', age_attested: false };

function GuestConfirm({ openingId }) {
  const { t } = useTranslation();
  const errorText = useCareerErrors();
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [state, setState] = useState({ status: 'working', error: null });
  useEffect(() => {
    let active = true;
    if (!token) { setState({ status: 'error', error: null }); return undefined; }
    confirmGuestApplication(openingId, token)
      .then(() => active && setState({ status: 'done', error: null }))
      .catch((error) => active && setState({ status: 'error', error }));
    return () => { active = false; };
  }, [openingId, token]);
  if (state.status === 'working') return <Loading />;
  if (state.status === 'done') return <Notice tone="success">{t('careers.guest.confirmed')}</Notice>;
  return <Notice tone="error">{state.error ? errorText(state.error) : t('careers.guest.missingToken')}</Notice>;
}

// Quick create Q16: remember the last work-authorization answers per
// country (this device, signed-in only). They prefill the next application
// and stay editable; the answers are still required on every application.
const workAuthFlow = (opening) => `careers.workAuth.${opening?.country_code || 'any'}`;
function rememberedWorkAuth(user, opening) {
  const last = user?.id ? readLastSubmission(user.id, workAuthFlow(opening))?.values : null;
  if (!last || typeof last.authorized_to_work !== 'boolean' || typeof last.needs_sponsorship !== 'boolean') return null;
  return { authorized_to_work: last.authorized_to_work, needs_sponsorship: last.needs_sponsorship };
}

function ApplyPanel({ opening, user }) {
  const { t } = useTranslation();
  const [rememberedAuth] = useState(() => rememberedWorkAuth(user, opening));
  const [form, setForm] = useState(() => ({ ...EMPTY_APPLY, ...(rememberedAuth || {}) }));
  const [guest, setGuest] = useState(EMPTY_GUEST);
  const [errors, setErrors] = useState({});
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);
  const [sending, setSending] = useState(false);
  const [screenAnswers, setScreenAnswers] = useState({});
  const [screenerDefaultsError, setScreenerDefaultsError] = useState(false);
  const [screenerDefaultsRetry, setScreenerDefaultsRetry] = useState(0);
  const [saveDefaults, setSaveDefaults] = useState(true);
  // Guest apply is behind verifyCaptcha: the widget shows only when the
  // server enables the check; each token is single-use.
  const captcha = useCaptcha();
  const [captchaMessage, setCaptchaMessage] = useState('');
  const questions = opening.screener_questions || [];
  // Pre-fill preset questions from the worker's saved answers.
  useEffect(() => {
    if (!user || !questions.length) return;
    let live = true;
    getScreenerDefaults().then((d) => {
      if (!live) return;
      setScreenerDefaultsError(false);
      const filled = {};
      for (const q of questions) if (q.preset_code && d[q.preset_code] !== undefined) filled[q.id] = d[q.preset_code];
      setScreenAnswers((cur) => ({ ...filled, ...cur }));
    // A failed defaults read warns with retry (D-3010); answers already
    // typed stay, and blank preset fields never read as no saved answers.
    }).catch(() => { if (live) setScreenerDefaultsError(true); });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, opening.id, screenerDefaultsRetry]);
  const [started, setStarted] = useState(false);
  const facts = useLoad(() => (user ? getCareerFacts() : Promise.resolve({ facts: [] })), [user?.id]);
  const shareable = (facts.data?.facts || []).filter((f) => !f.hidden);
  const set = (k) => (v) => setForm((prev) => ({ ...prev, [k]: v }));
  const country = opening.country_code || t('careers.thisCountry');

  if (!opening.is_accepting && opening.is_accepting !== undefined) return <Notice>{t('careers.apply.closed')}</Notice>;
  if (!user && !opening.allow_guest_applications) {
    return (
      <div className="ox-careers-panel">
        <p>{t('careers.apply.signInToApply')}</p>
        <div className="ox-careers-actions">
          <Link className="ox-careers-btn primary" to={`/login?next=${encodeURIComponent(`/careers/${opening.id}`)}`}>{t('careers.apply.signIn')}</Link>
        </div>
      </div>
    );
  }
  if (result) {
    return <Notice tone="success">{result === 'guest' ? t('careers.guest.checkEmail') : t('careers.apply.submitted')}</Notice>;
  }

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    setFailure(null);
    const local = {};
    if (form.authorized_to_work === null) local.authorized_to_work = t('careers.apply.answerRequired');
    if (form.needs_sponsorship === null) local.needs_sponsorship = t('careers.apply.answerRequired');
    if (!user) {
      if (!guest.first_name.trim()) local.first_name = t('careers.apply.required');
      if (!guest.last_name.trim()) local.last_name = t('careers.apply.required');
      if (!guest.email.trim()) local.email = t('careers.apply.required');
      if (!guest.age_attested) local.age_attested = t('careers.guest.ageRequired');
    }
    for (const qid of missingScreenerAnswers(questions, screenAnswers)) local[`screener_answers.${qid}`] = t('careers.apply.answerRequired');
    if (Object.keys(local).length) { setErrors(local); return; }
    setCaptchaMessage('');
    if (!user && captcha.enabled) {
      if (captcha.unavailable) { setCaptchaMessage(t('careers.captcha.unavailable')); return; }
      if (!captcha.token) { setCaptchaMessage(t('careers.captcha.required')); return; }
    }
    setSending(true);
    try {
      const body = applicationPayload(form, opening);
      if (questions.length) {
        body.screener_answers = screenerPayload(questions, screenAnswers);
        if (user) body.save_screener_defaults = saveDefaults;
      }
      if (user) {
        await applyToCareerOpening(opening.id, body);
        if (typeof form.authorized_to_work === 'boolean' && typeof form.needs_sponsorship === 'boolean') {
          rememberLastSubmission(user.id, workAuthFlow(opening), { authorized_to_work: form.authorized_to_work, needs_sponsorship: form.needs_sponsorship });
        }
        setResult('account');
      } else {
        delete body.eeo;
        delete body.share_fact_types;
        try {
          await startGuestApplication(opening.id, { ...body, ...guest, locale: document.documentElement.lang || 'en', ...captcha.payload });
        } finally {
          if (captcha.enabled) captcha.consume();
        }
        setResult('guest');
      }
    } catch (err) {
      if (isCaptchaError(err)) {
        setCaptchaMessage(t(captcha.enabled ? 'careers.captcha.failed' : 'careers.captcha.required'));
        // The server now requires a check this page did not know about.
        if (!captcha.enabled) captcha.reload();
        return;
      }
      setErrors(fieldErrorsFrom(err));
      setFailure(err);
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="ox-careers-panel" onSubmit={submit} noValidate data-track="ui.b1e094aef2.1" onFocus={() => { if (!started) { setStarted(true); trackCareerEvent(opening.id, 'apply_start'); } }}>
      <h2>{t('careers.apply.title')}</h2>
      {!user ? (
        <>
          <Notice>{t('careers.guest.intro')}</Notice>
          <div className="ox-careers-form-grid">
            {['first_name', 'last_name', 'email', 'phone', 'city'].map((k) => (
              <Field key={k} label={t(`careers.fields.${k}`)} htmlFor={`guest-${k}`} error={errors[k]}>
                <input id={`guest-${k}`} type={k === 'email' ? 'email' : 'text'} autoComplete={k === 'email' ? 'email' : 'on'} value={guest[k]} onChange={(e) => setGuest((g) => ({ ...g, [k]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <Check id="guest-age" label={t('careers.guest.ageAttest')} checked={guest.age_attested} onChange={(v) => setGuest((g) => ({ ...g, age_attested: v }))} />
          {errors.age_attested ? <p className="ox-careers-error">{errors.age_attested}</p> : null}
        </>
      ) : null}
      {rememberedAuth ? <p className="ox-careers-subtle">{t('quickCareers.remembered')}</p> : null}
      <YesNo name="authorized_to_work" label={t('careers.apply.authorized', { country })} value={form.authorized_to_work} onChange={set('authorized_to_work')} error={errors.authorized_to_work} />
      <YesNo name="needs_sponsorship" label={t('careers.apply.sponsorship')} value={form.needs_sponsorship} onChange={set('needs_sponsorship')} error={errors.needs_sponsorship} />
      {opening.locations?.length ? (
        <fieldset className="ox-careers-section">
          <legend>{t('careers.apply.preferredStores')}</legend>
          {opening.locations.map((l) => (
            <Check
              key={l.id}
              id={`store-${l.id}`}
              label={[l.name, l.city].filter(Boolean).join(' · ')}
              checked={form.preferred_location_ids.includes(Number(l.id))}
              onChange={(on) => set('preferred_location_ids')(on ? [...form.preferred_location_ids, Number(l.id)] : form.preferred_location_ids.filter((x) => x !== Number(l.id)))}
            />
          ))}
          {errors.preferred_location_ids ? <p className="ox-careers-error">{errors.preferred_location_ids}</p> : null}
        </fieldset>
      ) : null}
      <div className="ox-careers-form-grid">
        <Field label={t('careers.fields.languages')} htmlFor="apply-languages" hint={t('careers.apply.languagesHint')}>
          <input id="apply-languages" value={form.languages} onChange={(e) => set('languages')(e.target.value)} />
        </Field>
        <Field label={t('careers.fields.resumeUrl')} htmlFor="apply-resume" error={errors.resume_url}>
          <input id="apply-resume" type="url" value={form.resume_url} onChange={(e) => set('resume_url')(e.target.value)} placeholder="https://" />
        </Field>
      </div>
      <Field label={t('careers.fields.coverLetter')} htmlFor="apply-cover">
        <textarea id="apply-cover" rows={4} maxLength={5000} value={form.cover_letter} onChange={(e) => set('cover_letter')(e.target.value)} />
      </Field>
      {user && facts.error ? <SectionLoadError compact onRetry={facts.reload} /> : null}
      {user && shareable.length ? (
        <fieldset className="ox-careers-section">
          <legend>{t('careers.apply.shareFacts')}</legend>
          <p className="ox-careers-subtle">{t('careers.apply.shareFactsHint')}</p>
          {shareable.map((f) => {
            const chosen = form.share_fact_types || shareable.map((x) => x.fact_type);
            return (
              <Check
                key={`${f.fact_type}-${f.id || ''}`}
                id={`share-${f.fact_type}-${f.id || ''}`}
                label={t(`careers.facts.${f.fact_type}`)}
                checked={chosen.includes(f.fact_type)}
                onChange={(on) => set('share_fact_types')(on ? [...new Set([...chosen, f.fact_type])] : chosen.filter((x) => x !== f.fact_type))}
              />
            );
          })}
        </fieldset>
      ) : null}
      {screenerDefaultsError ? <SectionLoadError compact onRetry={() => setScreenerDefaultsRetry((n) => n + 1)} /> : null}
      <ScreenerFields questions={questions} answers={screenAnswers} onChange={setScreenAnswers} errors={errors} />
      {user && questions.some((q) => q.preset_code) ? <Check id="apply-save-defaults" label={t('careers.mk.screener.saveDefaults')} checked={saveDefaults} onChange={setSaveDefaults} /> : null}
      <Check id="apply-accommodation" label={t('careers.apply.accommodation')} checked={form.accommodation_requested} onChange={set('accommodation_requested')} />
      {user && opening.country_code === 'US' ? <EeoForm value={form.eeo} onChange={set('eeo')} /> : null}
      {opening.ai_ranking_enabled ? <Notice>{t('careers.apply.aiNotice')}</Notice> : null}
      <p className="ox-careers-subtle">{t('careers.apply.privacy')}</p>
      {!user && captcha.siteKey ? (
        <div className="ox-careers-section">
          <p className="ox-careers-subtle">{t('careers.captcha.label')}</p>
          <TurnstileWidget {...captcha.widgetProps} />
        </div>
      ) : null}
      {captchaMessage ? <p className="ox-careers-error" role="alert">{captchaMessage}</p> : null}
      <ErrorNotice error={failure} fallbackKey="careers.apply.error" />
      <div className="ox-careers-actions">
        <button type="submit" className="ox-careers-btn primary" disabled={sending} data-track="ui.b1e094aef2.2">{sending ? t('careers.apply.sending') : t('careers.apply.submit')}</button>
      </div>
    </form>
  );
}

export default function CareerOpeningPage() {
  const { t, i18n } = useTranslation();
  const { id } = useParams();
  const { pathname } = useLocation();
  const { user } = useAuth();
  const confirming = pathname.endsWith('/confirm');
  const { data: raw, loading, error, reload } = useLoad(() => getPublicCareerOpening(id), [id]);
  const opening = useMemo(() => localizedOpening(raw, i18n.language), [raw, i18n.language]);

  // SEO (Track P): JobPosting from the loaded opening only. Salary is
  // included only when both ends are finite numbers and the pay period maps
  // to a schema unit; datePosted and employmentType are omitted because the
  // loaded opening does not carry them as schema-ready values.
  const careerPayUnit = { hourly: 'HOUR', weekly: 'WEEK', monthly: 'MONTH', yearly: 'YEAR', annual: 'YEAR' }[opening?.compensation_period];
  const careerPayMin = opening ? Number(opening.compensation_min) : NaN;
  const careerPayMax = opening ? Number(opening.compensation_max) : NaN;
  const careerJobPosting = opening ? {
    '@context': 'https://schema.org',
    '@type': 'JobPosting',
    title: opening.title,
    description: opening.description || undefined,
    url: `https://oxsteed.com/careers/${opening.id}`,
    hiringOrganization: { '@type': 'Organization', name: opening.employer_name },
    jobLocation: (opening.city || opening.region || opening.country_code)
      ? {
          '@type': 'Place',
          address: {
            '@type': 'PostalAddress',
            addressLocality: opening.city || undefined,
            addressRegion: opening.region || undefined,
            addressCountry: opening.country_code || undefined,
          },
        }
      : undefined,
    baseSalary: (careerPayUnit && Number.isFinite(careerPayMin) && Number.isFinite(careerPayMax))
      ? {
          '@type': 'MonetaryAmount',
          currency: opening.currency_code || 'USD',
          value: { '@type': 'QuantitativeValue', minValue: careerPayMin, maxValue: careerPayMax, unitText: careerPayUnit },
        }
      : undefined,
    validThrough: opening.applications_close_at || undefined,
  } : null;
  return (
    <PageShell>
      <PageMeta title={opening ? `${opening.title} · ${opening.employer_name}` : t('careers.metaTitle')} description={t('careers.metaDesc')} />
      <JsonLd data={careerJobPosting} />
      <JsonLd data={opening ? buildBreadcrumbList([
        { name: 'Home', url: 'https://oxsteed.com/' },
        { name: 'Careers', url: 'https://oxsteed.com/careers' },
        { name: opening.title, url: `https://oxsteed.com/careers/${opening.id}` },
      ]) : null} />
      <div className="ox-careers">
        <Link className="ox-careers-btn" to="/careers">{t('careers.back')}</Link>
        {confirming ? <GuestConfirm openingId={id} /> : null}
        {loading ? <Loading /> : null}
        {!loading && error ? (error?.response?.status === 404 ? <Notice>{t('careers.opening.notFound')}</Notice> : <LoadError error={error} onRetry={reload} />) : null}
        {opening ? (
          <>
            <p className="ox-careers-kicker">{opening.employer_name}{opening.employer_verified ? ` · ${t('careers.verifiedEmployer')}` : ''}</p>
            <h1>{opening.title}</h1>
            <div className="ox-careers-meta">
              <span className="ox-careers-chip ok">{formatPayRange(opening, i18n.language)} {t(`careers.period.${opening.compensation_period}`)}</span>
              <span className="ox-careers-chip">{t(`careers.workplace.${opening.workplace_type}`)}</span>
              {opening.path_stage ? <span className="ox-careers-chip">{t(`careers.path.${opening.path_stage}`)}</span> : null}
              <span className="ox-careers-chip">{[opening.city, opening.region, opening.country_code].filter(Boolean).join(', ') || t('careers.remoteWorldwide')}</span>
              {opening.sponsorship_available ? <span className="ox-careers-chip">{t('careers.authorization.visa_sponsorship')}</span> : null}
              {opening.employer_model === 'oxsteed_eor' ? <span className="ox-careers-chip">{t('careers.eorBadge')}</span> : null}
              {opening.applications_close_at ? <span className="ox-careers-chip warn">{t('careers.closesOn', { date: formatDate(opening.applications_close_at, i18n.language) })}</span> : null}
            </div>
            <OpeningActions opening={opening} user={user} />
            {opening.is_translated ? <p className="ox-careers-subtle">{t('careers.machineTranslated')}</p> : null}
            {opening.employer_model === 'oxsteed_eor' ? <Notice>{t('careers.eorExplainer')}</Notice> : null}
            {opening.schedule_summary ? (
              <section className="ox-careers-section"><h2>{t('careers.fields.schedule')}</h2><p className="ox-careers-prose">{opening.schedule_summary}</p></section>
            ) : null}
            <section className="ox-careers-section">
              <h2>{t('careers.fields.description')}</h2>
              <p className="ox-careers-prose">{opening.description || t('careers.opening.noDescription')}</p>
            </section>
            {opening.requirements ? (
              <section className="ox-careers-section"><h2>{t('careers.fields.requirements')}</h2><p className="ox-careers-prose">{opening.requirements}</p></section>
            ) : null}
            {opening.benefits_summary || opening.benefits ? (
              <section className="ox-careers-section"><h2>{t('careers.fields.benefits')}</h2><p className="ox-careers-prose">{opening.benefits_summary || opening.benefits}</p></section>
            ) : null}
            {opening.background_check_required ? <Notice>{t('careers.opening.backgroundCheck')}</Notice> : null}
            <p className="ox-careers-subtle">{t('careers.opening.minAge', { age: opening.min_age || 18 })}</p>
            {!confirming ? <ApplyPanel opening={opening} user={user} /> : null}
          </>
        ) : null}
      </div>
    </PageShell>
  );
}
