import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Sparkles, Search } from 'lucide-react';
import PageShell from '../PageShell';
import { useAuth } from '../../hooks/useAuth';
import { useFeatureAccess } from './FeatureAccessContext';
import SectorIcon from './SectorIcon';

// Sectors that have a home card, in the order they appear on the starter home.
const CARD_ORDER = [
  'customer_jobs', 'food', 'product_marketplace', 'careers', 'household_life', 'helper',
  'local_delivery', 'direct_booking', 'translator', 'calendar',
];
const CARD_PATH = {
  customer_jobs: '/jobs',
  food: '/food',
  product_marketplace: '/products',
  careers: '/careers',
  household_life: '/household',
  helper: '/helper-dashboard',
  local_delivery: '/delivery',
  direct_booking: '/direct',
  translator: '/translator',
  calendar: '/calendar',
};

/**
 * Simplified home for new accounts while the starter set applies: a search
 * box, the starter sectors as cards and a quiet "More coming" note. Nothing
 * here explains why other sectors are not shown.
 */
export default function StarterHome() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const access = useFeatureAccess();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const visible = CARD_ORDER.filter((k) => access?.sectors?.[k]?.visible).slice(0, 6);
  const first = String(user?.first_name || '').trim();

  function submit(event) {
    event.preventDefault();
    const query = q.trim();
    navigate(query ? `/discover?q=${encodeURIComponent(query)}` : '/discover');
  }

  return (
    <PageShell>
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6" data-testid="starter-home">
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-800 dark:bg-[#111318] sm:p-6">
          <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-orange-800 dark:text-orange-300">
            {first ? t('accessControl.home.welcomeName', { name: first }) : t('accessControl.home.welcome')}
          </p>
          <h1 className="mt-1 text-[28px] font-bold tracking-tight text-gray-900 dark:text-white">{t('accessControl.home.title')}</h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('accessControl.home.lead')}</p>
          <form onSubmit={submit} className="mt-4 flex flex-wrap gap-2" role="search" data-track="ui.a89a0e03cc.1">
            <label htmlFor="starter-search" className="sr-only">{t('accessControl.home.searchLabel')}</label>
            <div className="relative min-w-[14rem] flex-1">
              <Search className="pointer-events-none absolute start-3 top-3 h-4 w-4 text-gray-500" aria-hidden="true" />
              <input
                id="starter-search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t('accessControl.home.searchPlaceholder')}
                className="w-full rounded-lg border border-gray-300 bg-white py-2.5 pe-3 ps-9 text-sm text-gray-900 placeholder-gray-500 focus:border-orange-500 focus:outline-none focus:ring-2 focus:ring-orange-500/30 dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>
            <button type="submit" className="rounded-lg bg-orange-700 px-5 py-2.5 text-sm font-semibold text-[#fff] hover:bg-orange-800" data-track="ui.a89a0e03cc.2">{t('accessControl.home.search')}</button>
          </form>
        </section>

        {visible.length ? (
          <section aria-labelledby="starter-explore">
            <h2 id="starter-explore" className="mb-3 text-base font-bold text-gray-900 dark:text-white">{t('accessControl.home.explore')}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {visible.map((key) => (
                <Link
                  key={key}
                  to={CARD_PATH[key]}
                  className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm transition hover:border-orange-400 hover:shadow dark:border-gray-800 dark:bg-[#111318] dark:hover:border-orange-500/60"
                  data-testid={`starter-card-${key}`}
                >
                  <SectorIcon sectorKey={key} />
                  <h3 className="mt-4 text-base font-bold text-gray-900 dark:text-white">{t(`accessControl.sectors.${key}`)}</h3>
                  <p className="mt-1 text-[13px] text-gray-600 dark:text-gray-400">{t(`accessControl.sectorCard.${key}`)}</p>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-gray-300 bg-white/60 p-4 dark:border-gray-700 dark:bg-transparent" data-testid="more-coming">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-slate-100 text-slate-600 dark:bg-white/5 dark:text-slate-300"><Sparkles className="h-4 w-4" aria-hidden="true" /></span>
          <span className="flex-1">
            <b className="block text-sm text-gray-900 dark:text-white">{t('accessControl.home.moreTitle')}</b>
            <span className="text-[13px] text-gray-600 dark:text-gray-400">{t('accessControl.home.moreBody')}</span>
          </span>
          <Link to="/discover" className="text-sm font-semibold text-orange-800 hover:underline dark:text-orange-300">{t('accessControl.home.browseAll')}</Link>
        </section>
      </div>
    </PageShell>
  );
}
