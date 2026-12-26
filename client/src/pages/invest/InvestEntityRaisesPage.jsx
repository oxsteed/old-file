// OxSteed Invest entity fundraising: "My raises".
//
// The caller's own entity raises (drafts and published raises) via
// GET /api/invest/opportunities?scope=mine. Drafts stay private here:
// only the entity representative sees them. Rendering is projection-only.
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import EmptyState from '../../components/EmptyState';
import { Inbox } from 'lucide-react';
import { listMyOpportunities } from '../../api/invest';
import { investAccessFromProjection } from '../../utils/invest';
import { opportunityStatusLabel, InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, formatInvestCents, fundingProgress, InvestError, InvestLoading, InvestNotice, InvestSection, formatInvestDate, investButtonClassName, investSecondaryButtonClassName } from './InvestShared';

export default function InvestEntityRaisesPage() {
  return <InvestPageScope Content={InvestEntityRaisesPageContent} />;
}
function InvestEntityRaisesPageContent() {
  const life = useInvestLifecycle();
  const { user } = useAuth();
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const projection = useAccessProjection(user);
  const access = investAccessFromProjection(projection);
  const [opportunities, setOpportunities] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const preselectedBusiness = searchParams.get('businessId') || '';

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setOpportunities(null);
    setError(null);
    try {
      const data = await listMyOpportunities('publication_date');
      if (life.readCurrent(token)) setOpportunities(investList(data?.opportunities));
    } catch (e) {
      if (life.readCurrent(token)) setError(e?.response?.data?.error || e.message || t('invest.entity.raises.error.loadFailed'));
    } finally {
      if (life.readCurrent(token)) setLoading(false);
    }
  }, [t, life]);

  useEffect(() => { if (access.investEnabled) load(); else if (!projectionPending(projection)) setLoading(false); return () => life.invalidate(); }, [access.investEnabled, projection, load, life]);

  const raiseHref = preselectedBusiness ? `/invest/entity/raise?businessId=${encodeURIComponent(preselectedBusiness)}` : '/invest/entity/raise';

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('invest.entity.raises.title')}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{t('invest.entity.raises.intro')}</p>

        {(projectionPending(projection) || loading) ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {!projectionPending(projection) && !access.investEnabled ? (
          <div className="mt-6"><InvestNotice tone="warn">{t('invest.common.notAvailable')}</InvestNotice></div>
        ) : null}
        {error ? <div className="mt-6"><InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /></div> : null}

        {!loading && !error && access.investEnabled ? (
          <div className="mt-6 flex flex-col gap-6">
            <div>
              <Link to={raiseHref} className={investButtonClassName}>{t('invest.entity.raises.newRaise')}</Link>
            </div>
            {opportunities && opportunities.length === 0 ? (
              <EmptyState icon={Inbox} title={t('invest.entity.raises.empty.title')} copy={t('invest.entity.raises.empty.copy')} />
            ) : null}
            {(opportunities || []).map((opportunity) => {
              const progress = fundingProgress(opportunity.targetCents, opportunity.reservedCents, opportunity.completedCents);
              return (
                <InvestSection key={opportunity.id} title={opportunity.title}>
                  <p className="text-sm text-fg-gray">
                    {opportunityStatusLabel(opportunity.status, t)}
                    {' - '}
                    {t('invest.entity.raises.card.target', { amount: formatInvestCents(opportunity.targetCents, 'USD') })}
                  </p>
                  <p className="text-sm text-fg-gray">
                    {t('invest.entity.raises.card.committed', { amount: formatInvestCents(progress.reservedCents, 'USD') })}
                    {' - '}
                    {t('invest.entity.raises.card.completed', { amount: formatInvestCents(progress.completedCents, 'USD') })}
                    {' - '}
                    {t('invest.entity.raises.card.progress', { percent: progress.percent ?? '—' })}
                  </p>
                  <p className="text-xs text-fg-gray-muted">
                    {t('invest.entity.raises.card.deadline', { date: formatInvestDate(opportunity.deadlineAt) || t('invest.common.notSet') })}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Link to={`/invest/entity/raises/${opportunity.id}`} className={investSecondaryButtonClassName}>
                      {t('invest.entity.raises.card.manage')}
                    </Link>
                    {opportunity.status === 'draft' ? (
                      <Link to={`/invest/entity/raises/${opportunity.id}/edit`} className={investSecondaryButtonClassName}>
                        {t('invest.entity.raises.card.edit')}
                      </Link>
                    ) : null}
                    {opportunity.status === 'published' ? (
                      <Link to={`/invest/opportunities/${opportunity.id}`} className={investSecondaryButtonClassName}>
                        {t('invest.entity.raises.card.viewPublic')}
                      </Link>
                    ) : null}
                  </div>
                </InvestSection>
              );
            })}
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
