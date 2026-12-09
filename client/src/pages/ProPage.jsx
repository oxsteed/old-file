import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import FmAccordion from '../components/FmAccordion';
import { formatMoney } from '../lib/format';
import './FooterMissingPages.css';

// D-1792: Pro is described only from what UpgradePage.jsx and the plans
// API actually say. Pro is $14.99/month or $79.99/year (UpgradePage.jsx
// proMonthly/proYearly) with the proF1..proF10 feature list from the
// upgrade.* locale keys. Checkout is NOT live: the /upgrade subscribe
// button reads "(coming soon)" and billing actions are informational only
// during launch, so this page says so and sends helpers to /upgrade to
// compare plans. No perk is invented here.
const PRO_FEATURES = ['proF1', 'proF2', 'proF3', 'proF4', 'proF5', 'proF6', 'proF7', 'proF8', 'proF9', 'proF10'];
const SECTIONS = ['who', 'billing', 'cancel'];
const PRO_MONTHLY = 14.99;
const PRO_YEARLY = 79.99;

export default function ProPage() {
  const { t } = useTranslation();
  const [billing, setBilling] = useState('monthly');
  const yearlySavings = Math.round((1 - (PRO_YEARLY / (PRO_MONTHLY * 12))) * 100);
  const displayPrice = billing === 'yearly' ? PRO_YEARLY : PRO_MONTHLY;
  return (
    <PageShell>
      <PageMeta title={t('pro.metaTitle')} description={t('pro.metaDesc')} />
      <div className="fm-page">
        <div className="fm-wrap">
          <div className="fm-hero">
            <h1>{t('pro.title')}</h1>
            <p className="fm-lead">{t('pro.lead')}</p>
          </div>

          <div className="fm-card">
            <h2>{t('pro.pricingTitle')}</h2>
            <div className="fm-toggle" role="group" aria-label={t('pro.billingToggle')}>
              <button type="button" aria-pressed={billing === 'monthly'} onClick={() => setBilling('monthly')}>{t('upgrade.monthly')}</button>
              <button type="button" aria-pressed={billing === 'yearly'} onClick={() => setBilling('yearly')}>{t('upgrade.yearly')}</button>
            </div>
            <p>
              <span className="fm-price">{formatMoney(displayPrice)}</span>
              {' '}
              <span className="fm-price-period">/{billing === 'yearly' ? t('plans.year') : t('plans.month')}</span>
            </p>
            {billing === 'yearly' ? (
              <p>{t('pro.yearlySavings', { pct: yearlySavings, monthly: formatMoney(PRO_YEARLY / 12) })}</p>
            ) : (
              <p>{t('pro.monthlyNote')}</p>
            )}
            <p className="fm-muted">{t('pro.comingSoon')}</p>
            <div className="fm-actions">
              <Link className="ox-btn ox-btn-primary" to="/upgrade">{t('pro.upgradeCta')}</Link>
            </div>
          </div>

          <div className="fm-card">
            <h2>{t('pro.featuresTitle')}</h2>
            <ul className="fm-feature-list">
              {PRO_FEATURES.map((f) => (
                <li key={f}><span className="fm-feature-check" aria-hidden="true">✓</span><span>{t(`upgrade.${f}`)}</span></li>
              ))}
            </ul>
          </div>

          <FmAccordion sections={SECTIONS} ns="pro" />
        </div>
      </div>
    </PageShell>
  );
}
