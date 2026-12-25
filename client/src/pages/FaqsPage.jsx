import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import InfoAccordion from '../components/InfoAccordion';
import '../styles/FooterPages.css';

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
  const { t } = useTranslation();
  const items = Object.entries(GROUPS).flatMap(([group, keys]) =>
    keys.map((key) => {
      const id = `${group}-${key}`;
      const link = ITEM_LINKS[id];
      return {
        id,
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

  return (
    <PageShell>
      <PageMeta title={t('faqs.metaTitle')} description={t('faqs.metaDesc')} />
      <div className="ox-info">
        <p className="ox-info-eyebrow">{t('faqs.kicker')}</p>
        <h1>{t('faqs.title')}</h1>
        <p className="ox-info-lead">{t('faqs.lead')}</p>
        <InfoAccordion items={items} ariaLabel={t('faqs.title')} />
        <div className="ox-info-actions">
          <Link className="ox-info-btn primary" to="/support/escalation">{t('faqs.contactSupport')}</Link>
          <a className="ox-info-btn" href="mailto:support@oxsteed.com">support@oxsteed.com</a>
          <Link className="ox-info-btn" to="/how-it-works">{t('faqs.howItWorks')}</Link>
        </div>
      </div>
    </PageShell>
  );
}
