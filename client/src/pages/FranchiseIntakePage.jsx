import { useMemo, useState, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Briefcase, Compass, Flag, Rocket, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../context/AuthContext';
import { FranchiseSession, useFranchiseApi, franchiseDecimal } from './FranchiseExperience';
import './FranchiseIntakePage.css';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import CountrySelect from '../components/CountrySelect';
import RegionInput from '../components/RegionInput';
import QuickFranchiseInterest from '../components/quick/QuickFranchiseInterest';

function capitalizeWords(value) {
  return String(value || '')
    .split(' ')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

const LEAD_SOURCE_FALLBACK = [
  'OxSteed platform',
  'Referral',
  'Social media',
  'Search',
  'Press or podcast',
  'Other',
];

const TIMELINE_FALLBACK = [
  'Immediately',
  'Within 30 days',
  'Within 90 days',
  'Within 6 months',
  'Just exploring',
];

const getLocalizedArray = (value, fallback) => {
  return Array.isArray(value) && value.length > 0 ? value : fallback;
};

export default function FranchiseIntakePage() {
  return <FranchiseSession Component={FranchiseIntakeContent}/>;
}
function FranchiseIntakeContent() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { user, loading: authLoading } = useAuth();
  const api = useFranchiseApi(user?.id ?? null, !!user);
  const lock = useRef(false);
  const [loading, setLoading] = useState(false);
  const [formError,setFormError]=useState('');
  const [uncertain,setUncertain]=useState(false);
  // G12-C4: the intake Didit refusal is shown inline with a link to
  // /verify-identity, instead of a bare toast with no path forward.
  const [identityBlocked, setIdentityBlocked] = useState(false);
  const [form, setForm] = useState({
    first_name: user?.first_name || '',
    last_name: user?.last_name || '',
    email: user?.email || '',
    phone: user?.phone || '',
    desired_country: user?.country || '',
    desired_region: '',
    desired_city: '',
    territory_summary: '',
    current_company_name: '',
    desired_brand_name: '',
    lead_source: '',
    business_background: '',
    operations_background: '',
    local_market_overview: '',
    timeline_window: '',
    preferred_store_count: '1',
    available_capital: '',
    liquid_capital: '',
    capital_currency: '',
  });

  const territoryLabel = t('franchiseIntakePage.labels.territoryAndState');

  const leadSources = useMemo(() => {
    const translated = t('franchiseIntakePage.leadSources', { returnObjects: true });
    return getLocalizedArray(translated, LEAD_SOURCE_FALLBACK);
  }, [t]);

  const timelineOptions = useMemo(() => {
    const translated = t('franchiseIntakePage.timelineOptions', { returnObjects: true });
    return getLocalizedArray(translated, TIMELINE_FALLBACK);
  }, [t]);

  const heroCards = [
    {
      title: t('franchiseIntakePage.heroCards.territory.title'),
      body: t('franchiseIntakePage.heroCards.territory.body'),
    },
    {
      title: t('franchiseIntakePage.heroCards.capital.title'),
      body: t('franchiseIntakePage.heroCards.capital.body'),
    },
    {
      title: t('franchiseIntakePage.heroCards.launchChecklist.title'),
      body: t('franchiseIntakePage.heroCards.launchChecklist.body'),
    },
  ];

  const reviewCards = [
    {
      icon: Compass,
      title: t('franchiseIntakePage.review.cards.market.title'),
      body: t('franchiseIntakePage.review.cards.market.body'),
    },
    {
      icon: Briefcase,
      title: t('franchiseIntakePage.review.cards.background.title'),
      body: t('franchiseIntakePage.review.cards.background.body'),
    },
    {
      icon: Users,
      title: t('franchiseIntakePage.review.cards.capital.title'),
      body: t('franchiseIntakePage.review.cards.capital.body'),
    },
    {
      icon: Rocket,
      title: t('franchiseIntakePage.review.cards.launch.title'),
      body: t('franchiseIntakePage.review.cards.launch.body'),
    },
  ];

  const handleChange = (event) => {
    const { name, value } = event.target;
    setForm((current) => ({ ...current, [name]: value }));
  };

  const handleCountryChange = (value) => {
    setForm((current) => ({
      ...current,
      desired_country: value,
      desired_region: '',
    }));
  };

  const validate = () => {
    if (!form.first_name.trim() || !form.last_name.trim() || !form.email.trim() || !form.desired_country) {
      toast.error(t('franchiseIntakePage.validation.missingRequired'));
      return false;
    }
    if (!form.territory_summary.trim() || !form.business_background.trim() || !form.timeline_window) {
      toast.error(t('franchiseIntakePage.validation.missingContext'));
      return false;
    }
    if (!franchiseDecimal(form.available_capital) || !franchiseDecimal(form.liquid_capital) || (form.capital_currency && !/^[A-Z]{3}$/.test(form.capital_currency)) || !/^\d+$/.test(form.preferred_store_count) || !Number.isSafeInteger(Number(form.preferred_store_count)) || Number(form.preferred_store_count) < 1 || Number(form.preferred_store_count) > 2147483647) { setFormError(t('franchiseIntakePage.validation.invalidAmounts')); return false; }
    return true;
  };

  const submitPayload = async (payload, success) => {
    if (!user || uncertain || lock.current || !api.active()) return;
    lock.current = true; setLoading(true); setIdentityBlocked(false); setFormError('');
    try {
      const result = await api.post('/franchise/applications', payload);
      if (!result.data?.application?.id) throw new Error('Application creation not confirmed');
      toast.success(t(success));
      navigate('/franchise/status', { replace:true });
    } catch(error) {
      if (!api.active()) return;
      if (error?.response?.data?.code === 'identity_not_verified') setIdentityBlocked(true);
      else {
        setFormError(error?.response?.data?.error || t('franchiseIntakePage.messages.submitFailed'));
        const status = error?.response?.status;
        if (!status || status >= 500) setUncertain(true);
      }
    } finally { lock.current=false; if(api.active())setLoading(false); }
  };
  const handleSubmit = async event => {
    event.preventDefault();
    if (!validate()) return;
    await submitPayload({
      ...form,
      first_name:capitalizeWords(form.first_name),last_name:capitalizeWords(form.last_name),
      preferred_store_count:Number(form.preferred_store_count),
    },'franchiseIntakePage.messages.success');
  };
  const field = (name,label,{type='text',required=false,autoComplete, ...rest}={}) => (
    <label className="fr-field"><span>{label}</span><input name={name} type={type} required={required} autoComplete={autoComplete} className="fr-input" value={form[name]} onChange={handleChange} disabled={loading || uncertain} {...rest}/></label>
  );
  const textarea = (name,label,required=false) => (
    <label className="fr-field"><span>{label}</span><textarea name={name} rows={4} className="fr-input" value={form[name]} onChange={handleChange} disabled={loading || uncertain} required={required}/></label>
  );
  return (
    <PageShell>
      <PageMeta
        title={t('franchiseIntakePage.meta.title')}
        description={t('franchiseIntakePage.meta.description')}
        url={`${window.location.origin}/franchise/apply`}
      />
      <div className="franchise-experience">
        <main className="fr-intake-main">
          <section className="fr-intake-grid">
            <article className="fr-panel fr-intake-hero fr-masthead">
              <div className="fr-chip"><Flag size={15}/>{t('franchiseIntakePage.hero.badge')}</div>
              <h1>{t('franchiseIntakePage.hero.heading')}</h1>
              <p className="fr-muted">{t('franchiseIntakePage.hero.description')}</p>
              {!authLoading&&<div>{user?<a className="fr-primary" href="#fr-intake-start" data-track="ui.ecc5611e10.3">{t('dashboards.franchise.startApp')}</a>:<Link className="fr-primary" to="/login?next=/franchise/apply">{t('franchiseIntakePage.signInRequired.cta.signIn')}</Link>}</div>}
              <div className="fr-grid">
                {heroCards.map(card=><div key={card.title} className="fr-panel"><h3 className="font-semibold">{card.title}</h3><p className="fr-muted text-sm">{card.body}</p></div>)}
              </div>
            </article>
            <aside className="fr-panel fr-help-grid">
              <h2>{t('franchiseIntakePage.review.title')}</h2>
              {reviewCards.map(card=><div className="fr-help-row" key={card.title}><card.icon size={22}/><div><h3 className="font-semibold">{card.title}</h3><p className="fr-muted text-sm">{card.body}</p></div></div>)}
            </aside>
          </section>
          {identityBlocked && <div role="alert" className="fr-intake-identity-banner">{t('franchiseIntakePage.messages.identityBlocked')} <Link to="/verify-identity" className="fr-secondary">{t('franchiseIntakePage.messages.verifyIdentity')}</Link></div>}
          {formError && <div role="alert" className="fr-detail-error">{formError}</div>}
          {uncertain && <div role="alert" className="fr-detail-error">{t('franchiseIntakePage.messages.unknownOutcome')} <Link to="/franchise/status" className="fr-secondary">{t('franchiseIntakePage.footer.viewStatus')}</Link></div>}
          {authLoading ? <p className="fr-loading" role="status">{t('franchiseIntakePage.messages.loading')}</p> : user ? <>
            {!uncertain && <QuickFranchiseInterest initial={form} onSubmit={interest=>submitPayload({...interest,phone:form.phone,first_name:capitalizeWords(interest.first_name),last_name:capitalizeWords(interest.last_name)},'quickFranchise.sent')}/>}
            <form id="fr-intake-start" tabIndex={-1} onSubmit={handleSubmit} className="space-y-4" data-track="ui.ecc5611e10.1" data-track-private>
              <section className="fr-panel space-y-4">
                <h2>{t('franchiseIntakePage.sections.applicantInformation')}</h2>
                <div className="fr-grid">
                  {field('first_name',t('franchiseIntakePage.placeholders.firstName'),{required:true,autoComplete:'given-name'})}
                  {field('last_name',t('franchiseIntakePage.placeholders.lastName'),{required:true,autoComplete:'family-name'})}
                  {field('email',t('franchiseIntakePage.placeholders.email'),{required:true,type:'email',autoComplete:'email'})}
                  {field('phone',t('franchiseIntakePage.placeholders.phone'),{type:'tel',autoComplete:'tel'})}
                </div>
              </section>
              <section className="fr-panel space-y-4">
                <h2>{t('franchiseIntakePage.sections.territoryTarget')}</h2>
                <div className="fr-grid">
                  <label className="fr-field"><span>{t('franchiseIntakePage.placeholders.country')}</span><CountrySelect value={form.desired_country} onChange={handleCountryChange} className="fr-input" placeholder={t('franchiseIntakePage.placeholders.country')} required name="desired_country" disabled={loading||uncertain}/></label>
                  <label className="fr-field"><span>{territoryLabel}</span><RegionInput country={form.desired_country} value={form.desired_region} onChange={value=>setForm(current=>({...current,desired_region:value}))} placeholder={t('franchiseIntakePage.placeholders.region',{locationLabel:territoryLabel.toLowerCase()})} className="fr-input" required={false} name="desired_region" disabled={loading||uncertain}/></label>
                  {field('desired_city',t('franchiseIntakePage.placeholders.city'))}
                  {field('desired_brand_name',t('franchiseIntakePage.placeholders.brandName'))}
                </div>
                {textarea('territory_summary',t('franchiseIntakePage.placeholders.territory'),true)}
              </section>
              <section className="fr-panel space-y-4">
                <h2>{t('franchiseIntakePage.sections.experience')}</h2>
                <div className="fr-grid">
                  {field('current_company_name',t('franchiseIntakePage.placeholders.currentCompany'))}
                  <label className="fr-field"><span>{t('franchiseIntakePage.selects.leadSource')}</span><select name="lead_source" className="fr-input" value={form.lead_source} onChange={handleChange} disabled={loading||uncertain}><option value="">—</option>{leadSources.map(source=><option key={source} value={source}>{source}</option>)}</select></label>
                  <label className="fr-field"><span>{t('franchiseIntakePage.selects.timeline')}</span><select name="timeline_window" className="fr-input" value={form.timeline_window} onChange={handleChange} disabled={loading||uncertain} required><option value="">—</option>{timelineOptions.map(option=><option key={option} value={option}>{option}</option>)}</select></label>
                  {field('preferred_store_count',t('franchiseIntakePage.placeholders.storeCount'),{type:'number',min:1,step:1,required:true})}
                  <label className="fr-field"><span>{t('franchiseIntakePage.labels.capitalCurrency')}</span><input name="capital_currency" className="fr-input" maxLength={3} value={form.capital_currency} onChange={event=>setForm(current=>({...current,capital_currency:event.target.value.toUpperCase()}))} disabled={loading||uncertain}/><small className="fr-muted">{t('franchiseIntakePage.labels.capitalCurrencyHint')}</small></label>
                  {field('available_capital',t('franchiseIntakePage.labels.availableCapital'),{inputMode:'decimal'})}
                  {field('liquid_capital',t('franchiseIntakePage.labels.liquidCapital'),{inputMode:'decimal'})}
                </div>
                {textarea('business_background',t('franchiseIntakePage.placeholders.businessBackground'),true)}
                {textarea('operations_background',t('franchiseIntakePage.placeholders.operationsBackground'))}
                {textarea('local_market_overview',t('franchiseIntakePage.placeholders.marketOverview'))}
              </section>
              <section className="fr-panel space-y-3">
                <p className="fr-muted">{t('franchiseIntakePage.formFooter')}</p>
                <div className="fr-actions">
                  <Link to="/franchise/status" className="fr-secondary">{t('franchiseIntakePage.footer.viewStatus')}</Link>
                  <button type="submit" className="fr-primary" disabled={loading||uncertain} data-track="ui.ecc5611e10.2">{loading?t('franchiseIntakePage.buttons.submitting'):t('franchiseIntakePage.buttons.submit')}</button>
                </div>
              </section>
            </form>
          </> : <section className="fr-panel space-y-3">
            <h2>{t('franchiseIntakePage.signInRequired.title')}</h2>
            <p className="fr-muted">{t('franchiseIntakePage.signInRequired.body')}</p>
            <div className="fr-actions">
              <Link to="/login?next=/franchise/apply" className="fr-primary">{t('franchiseIntakePage.signInRequired.cta.signIn')}</Link>
              <Link to="/join" className="fr-secondary">{t('franchiseIntakePage.signInRequired.cta.createAccount')}</Link>
            </div>
          </section>}
        </main>
      </div>
    </PageShell>
  );
}
