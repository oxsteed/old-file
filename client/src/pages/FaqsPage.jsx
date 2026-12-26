import { useRef, useState } from 'react';
import { LifeBuoy, Search, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import InfoAccordion from '../components/InfoAccordion';
import '../styles/FooterPages.css';
import '../styles/ExploreExperience.css';
import './SupportInformation.css';

// Every answer below is drawn from a live surface (D-1784): routes named
// here were verified in client/src/App.jsx, and anything that needs a human
// points at support escalation or support@oxsteed.com instead of guessing.
const GROUPS = {
  start: ['whatIs', 'createAccount', 'cantSignIn'],
  food: ['howToOrder', 'trackOrder', 'paymentMethods', 'pickupOrDelivery'],
  jobs: ['postJob', 'findWork', 'hireHelper'],
  credit: ['whatIsCredit', 'creditBalance', 'cashback', 'stations'],
  support: ['getHelp', 'accountSettings', 'privacy'],
};

// Working link per answer, where a live surface answers it. Answers with no
// entry here genuinely have no destination (for example order tracking,
// which needs the token from the order confirmation).
const ITEM_LINKS = {
  'start-whatIs': { to: '/about', labelKey: 'faqs.links.about' },
  'start-createAccount': { to: '/join', labelKey: 'faqs.links.join' },
  'start-cantSignIn': { to: '/forgot-password', labelKey: 'faqs.links.resetPassword' },
  'food-howToOrder': { to: '/food', labelKey: 'faqs.links.browseFood' },
  'food-pickupOrDelivery': { to: '/food', labelKey: 'faqs.links.browseFood' },
  'jobs-postJob': { to: '/post-job', labelKey: 'faqs.links.postJob' },
  'jobs-findWork': { to: '/jobs', labelKey: 'faqs.links.browseJobs' },
  'jobs-hireHelper': { to: '/post-job', labelKey: 'faqs.links.postJob' },
  'credit-whatIsCredit': { to: '/oxsteed-credit', labelKey: 'faqs.links.credit' },
  'credit-creditBalance': { to: '/statements?statementRecord=oxsteedCredit', labelKey: 'faqs.links.statements' },
  'credit-cashback': { to: '/oxsteed-credit/cashback-stations', labelKey: 'faqs.links.cashbackStations' },
  'credit-stations': { to: '/oxsteed-credit/cashback-stations', labelKey: 'faqs.links.cashbackStations' },
  'support-getHelp': { to: '/support/escalation', labelKey: 'faqs.links.support' },
  'support-accountSettings': { to: '/settings', labelKey: 'faqs.links.settings' },
  'support-privacy': { to: '/privacy', labelKey: 'faqs.links.privacy' },
};

export default function FaqsPage() {
  const { t, i18n } = useTranslation();
  const [category,setCategory]=useState('all');
  const [search,setSearch]=useState('');
  const searchRef=useRef(null);
  function clearSearch(){setSearch('');searchRef.current?.focus();}
  const locale=i18n.resolvedLanguage||i18n.language;
  const normalize=value=>value.normalize('NFKD').replace(/\p{Mark}/gu,'').toLocaleLowerCase(locale).trim();
  const items = Object.entries(GROUPS).flatMap(([group, keys]) =>
    keys.map((key) => {
      const id = `${group}-${key}`;
      const link = ITEM_LINKS[id];
      return {
        id,
        category:group,
        searchText:normalize([t(`faqs.groups.${group}.title`),t(`faqs.groups.${group}.items.${key}.q`),t(`faqs.groups.${group}.items.${key}.a`)].join(' ')),
        group: t(`faqs.groups.${group}.title`),
        title: t(`faqs.groups.${group}.items.${key}.q`),
        body: (
          <>
            <p>{t(`faqs.groups.${group}.items.${key}.a`)}</p>
            {link && (
              <p><Link to={link.to}>{t(link.labelKey)}</Link></p>
            )}
          </>
        ),
      };
    })
  );

  const filtered=items.filter(item=>(category==='all'||item.category===category)&&(!normalize(search)||normalize(search).split(/\s+/).every(term=>item.searchText.includes(term))));
  return (
    <PageShell>
      <PageMeta title={t('faqs.metaTitle')} description={t('faqs.metaDesc')} />
      <div className="support-info ox-explore-container">
        <header className="ox-explore-hero support-info__hero support-info__hero--faq">
          <div>
            <p className="support-info__eyebrow"><LifeBuoy size={20} aria-hidden="true"/>{t('faqs.kicker')}</p>
            <h1 className="ox-explore-title">{t('faqs.title')}</h1>
            <p className="ox-explore-subtitle">{t('faqs.lead')}</p>
            <label className="support-info__search-label" htmlFor="faq-search">{t('supportInfo.searchQuestions')}</label>
            <div className="support-info__search"><Search size={20} aria-hidden="true"/><input type="search" className="ox-explore-control" id="faq-search" ref={searchRef} value={search} onChange={e=>setSearch(e.target.value)} placeholder={t('supportInfo.searchPlaceholder')}/>{search&&<button type="button" className="ox-explore-action ox-explore-action--tertiary" aria-label={t('supportInfo.clearSearch')} onClick={clearSearch}><X size={20} aria-hidden="true"/></button>}</div>
          </div>
          <aside className="support-info__hero-panel">
            <LifeBuoy size={30} aria-hidden="true"/>
            <h2 className="ox-explore-section-title">{t('supportInfo.stillNeedHelp')}</h2>
            <p>{t('supportInfo.helpSummary')}</p>
            <Link className="ox-explore-action ox-explore-action--primary" to="/support/escalation">{t('faqs.contactSupport')}</Link>
          </aside>
        </header>
        <section className="support-info__guidance" aria-labelledby="faq-browse">
          <h2 id="faq-browse" className="ox-explore-section-title">{t('supportInfo.browseQuestions')}</h2>
          <div className="support-info__tabs" role="group" aria-label={t('supportInfo.questionTopics')}>
            <button type="button" className="ox-explore-filter" aria-pressed={category==='all'} onClick={()=>setCategory('all')}>{t('supportInfo.allTopics')}</button>
            {Object.keys(GROUPS).map(group=><button key={group} type="button" className="ox-explore-filter" aria-pressed={category===group} onClick={()=>setCategory(group)}>{t(`faqs.groups.${group}.title`)}</button>)}
          </div>
          <p className="support-info__results" role="status">{t('supportInfo.questionCount',{count:filtered.length})}</p>
          {filtered.length?<InfoAccordion key={category} items={filtered} ariaLabel={t('faqs.title')} />:<div className="ox-explore-state"><p>{t('supportInfo.noQuestions')}</p><button className="ox-explore-action ox-explore-action--secondary" type="button" onClick={()=>{clearSearch();setCategory('all');}}>{t('supportInfo.clearFilters')}</button></div>}
        </section>
        <section className="ox-explore-panel support-info__end">
          <LifeBuoy size={28} aria-hidden="true"/>
          <div><h2 className="ox-explore-section-title">{t('supportInfo.stillNeedHelp')}</h2><p>{t('supportInfo.helpSummary')}</p></div>
          <a className="ox-explore-action ox-explore-action--secondary" href="mailto:support@oxsteed.com">support@oxsteed.com</a>
          <Link className="ox-explore-action ox-explore-action--secondary" to="/how-it-works">{t('faqs.howItWorks')}</Link>
        </section>
      </div>
    </PageShell>
  );
}
