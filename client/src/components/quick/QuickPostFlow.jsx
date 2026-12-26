import { useNavigate } from 'react-router-dom';
import { useEffect, useMemo, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Zap, ListChecks } from 'lucide-react';
import api from '../../api/axios';
import QuickCompose from './QuickCompose';
import { markJobIntent,clearJobIntent } from '../../utils/postJobIntent';
import { supportsPricedJob, exactJobBudgetMinor, appendJobBudget } from '../../utils/postJobMoney';
import { formatMoney } from '../../lib/format';
import { fromMinor } from '../../shared/money';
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
    <div className="qc-page ox-account-container">
      <nav className="qc-crumb" aria-label={t('postJob.breadcrumb')}>
        <Link to="/">{t('postJob.home')}</Link><span aria-hidden="true">›</span>
        <Link to="/jobs">{t('postJob.jobs')}</Link><span aria-hidden="true">›</span>
        <span aria-current="page">{t('postJob.title')}</span>
      </nav>
      <p className="qc-kicker">{t('quickPost.kicker')}</p>
      <h1 className="qc-h1 ox-account-heading">{t('quickPost.choiceTitle')}</h1>
      <p className="qc-lead ox-account-lead">{t('quickPost.choiceLead')}</p>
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
  const categoryId = NAME_TO_ID[String(job.original_category_name || job.category_name || '').toLowerCase()] || (CAT_BY_ID[job.category_name] ? job.category_name : '');
  return {
    text: String(job.original_description ?? job.description ?? ''),
    values: {
      title: job.original_title ?? job.title ?? '',
      categoryId: categoryId || 'other',
      locationCity: job.location_city || '',
      locationState: job.location_state || '',
      locationZip: job.location_zip || '',
      locationCountry: job.location_country || '',
      budget: job.budget_type==='fixed' && (job.budget_max_cents??job.budget_min_cents)!=null && Number.isSafeInteger(Number(job.budget_max_cents??job.budget_min_cents)) ? (fromMinor(Number(job.budget_max_cents??job.budget_min_cents),job.currency_code)||'') : '',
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
export default function QuickPostFlow({ createJob, onPosted, onSwitchDetailed, seedText = '', repostId = '', carry = null, currency, activeSession=()=>true }) {
  const { t } = useTranslation();
  const prefill = useProfilePrefill('job');
  const [repost, setRepost] = useState(repostId ? undefined : null);
  const [repostError,setRepostError]=useState(false);
  const [repostRetry,setRepostRetry]=useState(0);
  const [pending,setPending]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const lock=useRef(false);
  const intent=useRef(null);

  useEffect(() => {
    if (!repostId) return undefined;
    let active = true;setRepost(undefined);setRepostError(false);
    api.get(`/jobs/${encodeURIComponent(repostId)}`, { timeout: 10000 })
      .then(({ data }) => { if (active && activeSession()) {const job=data?.job||data;if(!job?.id || String(job.id)!==String(repostId) || String(job.client_id)!==String(prefill.userId)){setRepostError(true);setRepost(null);}else {const seed=jobToSeed(job);if(job.currency_code!==currency || !supportsPricedJob(currency))seed.values.budget='';setRepost(seed);}} })
      .catch(() => { if (active && activeSession()){setRepostError(true);setRepost(null);} });
    return () => { active = false; };
  }, [repostId,repostRetry]);

  const categoryOptions = useMemo(() => Object.values(CAT_BY_ID).map((o) => ({ value: o.id, label: t(`postJob.categories.${categoryI18nKey(o.id)}`, o.name) })), [t]);
  const whenOptions = [
    { value: 'asap', label: t('postJob.asap') },
    { value: 'this_week', label: t('postJob.thisWeek') },
    { value: 'pick_date', label: t('quickPost.pickDate') },
  ];

  if(repostError)return <div className="ox-account-state" role="alert">{t('postJob.prefillFromBookingError')} <button type="button" className="ox-account-action ox-account-action--secondary" onClick={()=>setRepostRetry(n=>n+1)} data-track="ui.32b0b04885.5">{t('common.retry')}</button><Link to="/my-jobs" className="ox-account-action ox-account-action--tertiary">{t('postJob.viewMyJobs')}</Link></div>;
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
    inline: supportsPricedJob(currency) ? [{ name: 'budget', label: t('quickPost.budgetOptional')+' ('+currency+')', type: 'number', min: 0.01, step: '0.01', inputMode: 'decimal', placeholder: currency }] : [],
    keepUserValues: ['budget'],
    suggestOptions: { categoryNames: CATEGORY_NAMES, allowed: Object.keys(CATEGORY_NAMES) },
    derive: (fields) => ({
      title: fields.title || '',
      categoryId: CAT_BY_ID[fields.category] ? fields.category : 'other',
      budget: supportsPricedJob(currency) && fields.budget && exactJobBudgetMinor(String(fields.budget),currency)!==null ? String(fields.budget) : undefined,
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
        ...(supportsPricedJob(currency)?[{ name:'budget',label:t('quickPost.budget')+' ('+currency+')',type:'number',min:0.01,step:'0.01',format:(v)=>(v?formatMoney(v,{currency}):t('postJob.openToBids')) }]:[]),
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
      if(!currency)errs.budget=t('postJob.budgetCurrencyUnavailable');else if(values.budget!==''&&values.budget!==undefined&&exactJobBudgetMinor(values.budget,currency)===null)errs.budget=t('quickPost.budgetInvalid');
      return errs;
    },
  };

  const submit = async (values, photos) => {
    if(!activeSession() || lock.current || uncertain)return;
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
    const hasBudget=values.budget!==''&&values.budget!=null;
    if(!appendJobBudget(fd,hasBudget?'fixed':'open',values.budget,currency))throw new Error(t('postJob.budgetCurrencyUnavailable'));
    if (values.when === 'pick_date') {
      fd.append('urgency', 'flexible');
      fd.append('scheduled_date', values.scheduledDate);
    } else {
      fd.append('urgency', values.when === 'asap' ? 'asap' : 'this_week');
    }
    fd.append('requirements', '[]');
    fd.append('notes', '');
    (photos || []).forEach((file) => fd.append('media', file));
    intent.current={fd,key:crypto.randomUUID(),values};
    await sendIntent(intent.current);
  };

  const sendIntent=async(current)=>{
    if(!activeSession() || lock.current || !current)return;
    lock.current=true;setPending(true);
    try{
      markJobIntent(prefill.userId,current.key);
      const job=await createJob(current.fd,{idempotencyKey:current.key});
      if(!activeSession())return;
      if(!job?.id){setUncertain(true);return;}
      clearJobIntent(prefill.userId,current.key);intent.current=null;setUncertain(false);
      rememberLastSubmission(prefill.userId,'job',{
        locationCity:current.values.locationCity,locationState:current.values.locationState,locationZip:current.values.locationZip,locationCountry:current.values.locationCountry,
      });
      onPosted(job,current.values);
    }catch(err){
      if(!activeSession())return;
      const code=err?.response?.data?.code;
      if(['job_creation_idempotency_conflict','job_creation_result_unavailable'].includes(code)){intent.current=null;setUncertain(true);return;}
      if(!err?.response||Number(err.response.status)>=500||Number(err.response.status)===409){setUncertain(true);return;}
      clearJobIntent(prefill.userId,current.key);intent.current=null;setUncertain(false);
      const fields=err?.response?.data?.fields;
      if(fields)throw new Error(Object.values(postJobFieldErrors(fields,t)).join(' '));
      throw new Error(t('postJob.errorToast'));
    }finally{lock.current=false;if(activeSession())setPending(false);}
  };

  return (
    <div className="qc-page ox-account-container">
      <nav className="qc-crumb" aria-label={t('postJob.breadcrumb')}>
        <Link to="/">{t('postJob.home')}</Link><span aria-hidden="true">›</span>
        <Link to="/jobs">{t('postJob.jobs')}</Link><span aria-hidden="true">›</span>
        <span aria-current="page">{repostId ? t('quickPost.postAgain') : t('quickPost.quickTitle')}</span>
      </nav>
      <p className="qc-kicker">{t('quickPost.kicker')}</p>
      <h1 className="qc-h1 ox-account-heading">{repostId ? t('quickPost.postAgainTitle') : t('quickPost.quickTitle')}</h1>
      <p className="qc-lead ox-account-lead">{repostId ? t('quickPost.postAgainLead') : t('quickPost.lead')}</p>
      <p className="qc-hint-line">{t('postJob.budgetCurrency',{currency:currency||t('postJob.notSet')})}</p>
      {!supportsPricedJob(currency)&&<p role="note" className="qc-hint-line warn">{t('postJob.budgetCurrencyUnavailable')}</p>}
      {uncertain&&<div role="alert" className="ox-account-state">{t('postJob.publishUncertain')} {intent.current?<button type="button" disabled={pending} onClick={()=>sendIntent(intent.current).catch(()=>setUncertain(true))} className="ox-account-action ox-account-action--primary" data-track="ui.32b0b04885.6">{t('postJob.retrySamePost')}</button>:<button type="button" className="ox-account-action ox-account-action--secondary" onClick={()=>{clearJobIntent(prefill.userId);setUncertain(false);}} data-track="ui.32b0b04885.7">{t('postJob.checkedJobsStartNew')}</button>}<Link to="/my-jobs" className="ox-account-action ox-account-action--secondary">{t('postJob.viewMyJobs')}</Link></div>}
      <div inert={pending||uncertain?true:undefined}>
      <QuickCompose
          config={config}
          initialText={initialText}
          initialValues={initialValues}
          onSubmit={submit}
          onSwitchDetailed={(values, photos) => onSwitchDetailed({ text: values.text, values }, photos)}
        />
      </div>
    </div>
  );
}
