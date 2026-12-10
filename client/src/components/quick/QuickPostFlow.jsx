import { useNavigate } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Zap, ListChecks } from 'lucide-react';
import api from '../../api/axios';
import QuickCompose, { QuickModeToggle } from './QuickCompose';
import useProfilePrefill, { rememberLastSubmission } from '../../hooks/useProfilePrefill';
import { CAT_BY_ID, CATEGORY_NAMES, categoryI18nKey } from '../../constants/jobCategories';
import { postJobFieldErrors } from '../../utils/jobEditModel';
import './QuickCompose.css';

const MIN_DESCRIPTION = 50;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

function todayIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const NAME_TO_ID = Object.fromEntries(Object.entries(CATEGORY_NAMES).map(([id, name]) => [name.toLowerCase(), id]));

/** Post a Job → "How do you want to post?" */
export function QuickPostChoice({ onPick }) {
  const { t } = useTranslation();
  return (
    <div className="qc-page">
      <nav className="qc-crumb" aria-label={t('postJob.breadcrumb')}>
        <Link to="/">{t('postJob.home')}</Link><span aria-hidden="true">›</span>
        <Link to="/jobs">{t('postJob.jobs')}</Link><span aria-hidden="true">›</span>
        <span aria-current="page">{t('postJob.title')}</span>
      </nav>
      <p className="qc-kicker">{t('quickPost.kicker')}</p>
      <h1 className="qc-h1">{t('quickPost.choiceTitle')}</h1>
      <p className="qc-lead">{t('quickPost.choiceLead')}</p>
      <div className="qc-choice-grid">
        <section className="qc-choice featured" aria-labelledby="qc-choice-quick">
          <span className="qc-choice-ico" aria-hidden="true"><Zap size={22} /></span>
          <h2 id="qc-choice-quick">{t('quickPost.quickTitle')}</h2>
          <p>{t('quickPost.quickBlurb')}</p>
          <span className="qc-meta">{t('quickPost.quickMeta')}</span>
          <button type="button" className="qc-btn qc-btn-primary qc-btn-full" onClick={() => onPick('quick')} data-track="ui.32b0b04885.1">{t('quickPost.useQuick')}</button>
        </section>
        <section className="qc-choice" aria-labelledby="qc-choice-detailed">
          <span className="qc-choice-ico" aria-hidden="true"><ListChecks size={22} /></span>
          <h2 id="qc-choice-detailed">{t('quickPost.detailedTitle')}</h2>
          <p>{t('quickPost.detailedBlurb')}</p>
          <span className="qc-meta">{t('quickPost.detailedMeta')}</span>
          <button type="button" className="qc-btn qc-btn-ghost qc-btn-full" onClick={() => onPick('detailed')} data-track="ui.32b0b04885.2">{t('quickPost.useDetailed')}</button>
        </section>
      </div>
    </div>
  );
}

/** "What do you need done?" box for My Jobs, Home, Find Help and empty searches. */
export function QuickPostEntry({ onStart, title, seed = '' }) {
  const { t } = useTranslation();
  const [text, setText] = useState(seed);
  useEffect(() => { setText(seed); }, [seed]);
  return (
    <form className="qc-composer qc-entry" onSubmit={(event) => { event.preventDefault(); onStart(text.trim()); }} data-track="ui.32b0b04885.3">
      <label htmlFor="qc-entry-text" className="qc-label">{title || t('quickPost.whatDoYouNeed')}</label>
      <div className="qc-entry-row">
        <div className="qc-big-area qc-grow">
          <textarea id="qc-entry-text" className="qc-textarea" rows={2} value={text} maxLength={4000} placeholder={t('quickPost.entryPlaceholder')} onChange={(event) => setText(event.target.value)} />
        </div>
      </div>
      <div className="qc-compose-actions">
        <span className="qc-hint-line">{t('quickPost.entryHint')}</span>
        <button type="submit" className="qc-btn qc-btn-primary" data-track="ui.32b0b04885.4">{t('quickPost.quickTitle')}</button>
      </div>
    </form>
  );
}

/** Home / dashboard entry: types the need and opens Quick post with it. */
export function QuickPostHomeEntry({ title }) {
  const navigate = useNavigate();
  return (
    <QuickPostEntry
      title={title}
      onStart={(text) => navigate('/post-job?flow=quick', { state: text ? { quickSeed: text } : undefined })}
    />
  );
}

function jobToSeed(job) {
  if (!job) return null;
  const categoryId = NAME_TO_ID[String(job.category_name || '').toLowerCase()] || (CAT_BY_ID[job.category_name] ? job.category_name : '');
  return {
    text: String(job.description || ''),
    values: {
      title: job.title || '',
      categoryId: categoryId || 'other',
      locationCity: job.location_city || '',
      locationState: job.location_state || '',
      locationZip: job.location_zip || '',
      locationCountry: job.location_country || '',
      budget: job.budget_type === 'fixed' && (job.budget_max || job.budget_min) ? String(job.budget_max || job.budget_min) : '',
      // Post again: the customer always picks a new date.
      when: 'pick_date',
      scheduledDate: '',
    },
  };
}

/**
 * Quick post for jobs. Posts through the same POST /api/jobs as the detailed
 * form with the same server rules (title ≥ 10, description ≥ 50, city,
 * country). Posting is free; Credit is held as escrow only at hire.
 */
export default function QuickPostFlow({ createJob, onPosted, onSwitchDetailed, seedText = '', repostId = '', carry = null }) {
  const { t } = useTranslation();
  const prefill = useProfilePrefill('job');
  const [repost, setRepost] = useState(repostId ? undefined : null);

  useEffect(() => {
    if (!repostId) return undefined;
    let active = true;
    api.get(`/jobs/${encodeURIComponent(repostId)}`, { timeout: 10000 })
      .then(({ data }) => { if (active) setRepost(jobToSeed(data?.job || data)); })
      .catch(() => { if (active) setRepost(null); });
    return () => { active = false; };
  }, [repostId]);

  const categoryOptions = useMemo(() => Object.values(CAT_BY_ID).map((o) => ({ value: o.id, label: t(`postJob.categories.${categoryI18nKey(o.id)}`, o.name) })), [t]);
  const whenOptions = [
    { value: 'asap', label: t('postJob.asap') },
    { value: 'this_week', label: t('postJob.thisWeek') },
    { value: 'pick_date', label: t('quickPost.pickDate') },
  ];

  if (repost === undefined) return <p className="qc-hint-line" role="status">{t('quickCompose.loading')}</p>;

  const profileLocation = {
    locationCity: prefill.city,
    locationState: prefill.state,
    locationZip: prefill.zip,
    locationCountry: prefill.country,
    __fromProfile: Boolean(prefill.city || prefill.country),
  };
  const initialValues = {
    when: 'this_week',
    budget: '',
    scheduledDate: '',
    ...profileLocation,
    ...(carry?.values || {}),
    ...(repost?.values || {}),
  };
  const initialText = repost?.text || carry?.text || seedText;

  const dateField = (values, set) => (
    values.when === 'pick_date' ? (
      <input type="date" className="qc-input qc-date" min={todayIso()} value={values.scheduledDate || ''} aria-label={t('quickPost.pickDate')}
        onChange={(event) => set('scheduledDate', event.target.value)} />
    ) : null
  );

  const config = {
    id: 'job',
    domain: 'job',
    label: t('quickPost.whatDoYouNeed'),
    placeholder: t('quickPost.placeholder'),
    minLength: MIN_DESCRIPTION,
    maxLength: 10000,
    autoFocus: !initialText,
    photos: { max: 5, maxBytes: MAX_FILE_BYTES, accept: 'image/jpeg,image/png,image/webp,image/gif' },
    location: { city: 'locationCity', state: 'locationState', zip: 'locationZip', country: 'locationCountry' },
    chips: [{ name: 'when', label: t('quickPost.when'), options: whenOptions, extra: dateField }],
    inline: [{ name: 'budget', label: t('quickPost.budgetOptional'), type: 'number', min: 1, step: '1', inputMode: 'decimal', placeholder: '$' }],
    keepUserValues: ['budget'],
    suggestOptions: { categoryNames: CATEGORY_NAMES, allowed: Object.keys(CATEGORY_NAMES) },
    derive: (fields) => ({
      title: fields.title || '',
      categoryId: CAT_BY_ID[fields.category] ? fields.category : 'other',
      budget: fields.budget ? String(fields.budget) : undefined,
      ...(fields.urgency === 'asap' ? { when: 'asap' } : {}),
    }),
    switchLabel: t('quickPost.useDetailedLink'),
    continueLabel: t('quickPost.continue'),
    review: {
      heading: t('quickPost.reviewTitle'),
      title: { name: 'title', label: t('postJob.jobTitleLabel'), minLength: 10, maxLength: 255, minMessage: t('postJob.titleValidation') },
      chips: [
        { name: 'categoryId', label: t('quickPost.category'), type: 'select', options: categoryOptions, required: true },
        {
          name: 'when', label: t('quickPost.when'), type: 'select', options: whenOptions,
          format: (v, values) => (v === 'pick_date' ? (values.scheduledDate || t('quickPost.pickDate')) : whenOptions.find((o) => o.value === v)?.label),
          render: (values, set) => (
            <span className="qc-row-actions">
              <select className="qc-input" value={values.when} onChange={(event) => set('when', event.target.value)} aria-label={t('quickPost.when')}>
                {whenOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              {dateField(values, set)}
            </span>
          ),
        },
        {
          name: 'locationCity', label: t('quickPost.location'),
          format: (_v, values) => [values.locationCity, values.locationState, values.locationCountry].filter(Boolean).join(', ') || t('quickCompose.locationNotSet'),
          render: (values, set) => (
            <span className="qc-row-actions">
              <input className="qc-input" value={values.locationCity || ''} placeholder={t('quickCompose.city')} aria-label={t('quickCompose.city')} onChange={(event) => set('locationCity', event.target.value)} />
              <input className="qc-input" value={values.locationState || ''} placeholder={t('quickCompose.state')} aria-label={t('quickCompose.state')} onChange={(event) => set('locationState', event.target.value)} />
              <input className="qc-input" value={values.locationCountry || ''} placeholder={t('quickCompose.country')} aria-label={t('quickCompose.country')} onChange={(event) => set('locationCountry', event.target.value)} />
            </span>
          ),
        },
        { name: 'budget', label: t('quickPost.budget'), type: 'number', min: 1, step: '1', format: (v) => (v ? `$${v}` : t('postJob.openToBids')) },
      ],
      suggestedHint: t('quickPost.categorySuggested'),
      lowConfidenceHint: t('quickPost.categoryCheck'),
      acknowledgements: [{
        name: 'termsAccepted',
        label: (
          <>
            {t('postJob.termsPrefix')} <Link to="/terms" target="_blank" rel="noreferrer">{t('postJob.termsOfService')}</Link> {t('postJob.termsAnd')} <Link to="/privacy" target="_blank" rel="noreferrer">{t('postJob.privacyPolicy')}</Link>. {t('postJob.termsConfirm')}
          </>
        ),
      }],
      note: t('quickPost.escrowNote'),
      submitLabel: t('quickPost.postJob'),
    },
    validate: (values) => {
      const errs = {};
      if (!String(values.locationCity || '').trim()) errs.locationCity = t('postJob.cityValidation');
      if (!String(values.locationCountry || '').trim()) errs.locationCity = errs.locationCity || t('postJob.countryValidation');
      if (values.when === 'pick_date') {
        if (!values.scheduledDate) errs.when = t('quickPost.pickDateRequired');
        else if (values.scheduledDate < todayIso()) errs.when = t('quickPost.pastDate');
      }
      if (values.budget !== '' && values.budget !== undefined && !(Number(values.budget) > 0)) errs.budget = t('quickPost.budgetInvalid');
      return errs;
    },
  };

  const submit = async (values, photos) => {
    const fd = new FormData();
    const category = CAT_BY_ID[values.categoryId] ? values.categoryId : 'other';
    fd.append('title', String(values.title || '').trim());
    fd.append('category_name', CATEGORY_NAMES[category] || category);
    fd.append('description', values.text);
    fd.append('location_city', String(values.locationCity || '').trim());
    fd.append('location_state', String(values.locationState || '').trim());
    fd.append('location_zip', String(values.locationZip || '').trim());
    fd.append('location_country', String(values.locationCountry || '').trim());
    fd.append('site_access', 'easy');
    fd.append('job_type_label', 'one_time');
    const budget = Number(values.budget);
    if (values.budget !== '' && budget > 0) {
      fd.append('budget_type', 'fixed');
      fd.append('budget_min', String(budget));
      fd.append('budget_max', String(budget));
    } else {
      fd.append('budget_type', 'open');
    }
    if (values.when === 'pick_date') {
      fd.append('urgency', 'flexible');
      fd.append('scheduled_date', values.scheduledDate);
    } else {
      fd.append('urgency', values.when === 'asap' ? 'asap' : 'this_week');
    }
    fd.append('requirements', '[]');
    fd.append('notes', '');
    (photos || []).forEach((file) => fd.append('media', file));
    try {
      const job = await createJob(fd);
      rememberLastSubmission(prefill.userId, 'job', {
        locationCity: values.locationCity, locationState: values.locationState, locationZip: values.locationZip, locationCountry: values.locationCountry,
      });
      onPosted(job, values);
    } catch (err) {
      const fields = err?.response?.data?.fields;
      if (fields) throw new Error(Object.values(postJobFieldErrors(fields, t)).join(' '));
      throw new Error(err?.response?.data?.error || t('postJob.errorToast'));
    }
  };

  return (
    <div className="qc-page">
      <nav className="qc-crumb" aria-label={t('postJob.breadcrumb')}>
        <Link to="/">{t('postJob.home')}</Link><span aria-hidden="true">›</span>
        <Link to="/jobs">{t('postJob.jobs')}</Link><span aria-hidden="true">›</span>
        <span aria-current="page">{repostId ? t('quickPost.postAgain') : t('quickPost.quickTitle')}</span>
      </nav>
      <p className="qc-kicker">{t('quickPost.kicker')}</p>
      <h1 className="qc-h1">{repostId ? t('quickPost.postAgainTitle') : t('quickPost.quickTitle')}</h1>
      <p className="qc-lead">{repostId ? t('quickPost.postAgainLead') : t('quickPost.lead')}</p>
      <QuickModeToggle mode="quick" onChange={(mode) => { if (mode === 'detailed') onSwitchDetailed({ text: initialText, values: initialValues }, []); }}
        quickLabel={t('quickPost.quickTitle')} detailedLabel={t('quickPost.detailedTitle')} />
      <QuickCompose
          config={config}
          initialText={initialText}
          initialValues={initialValues}
          onSubmit={submit}
          onSwitchDetailed={(values, photos) => onSwitchDetailed({ text: values.text, values }, photos)}
        />
    </div>
  );
}
