import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { listLenderRaises } from '../../api/lender';
import { lenderAccessFromProjection } from '../../utils/lender';
import NotFoundPage from '../NotFoundPage';
import { formatUsdCents } from './LenderShared';

export default function LenderRaisesPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = lenderAccessFromProjection(projection);
  const [raises, setRaises] = useState([]);

  useEffect(() => {
    if (access.lenderEnabled && access.canParticipate) {
      listLenderRaises().then((d) => setRaises(d.raises || [])).catch(() => setRaises([]));
    }
  }, [access.lenderEnabled, access.canParticipate]);

  // #69 (D-1560): a closed Lender page is absent, not explained.
  if (access.settled && !(access.lenderEnabled && access.canParticipate)) return <NotFoundPage />;

  return (
    <PageShell>
      <div className="mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('lender.dashboard.viewRaises')}</h1>
        <ul className="mt-6 space-y-3">
          {raises.map((r) => (
            <li key={r.id} className="rounded-xl border border-line-gray-700 bg-surf-gray-900 p-4">
              <h2 className="text-lg font-semibold text-fg-white">{r.title}</h2>
              <p className="text-sm text-fg-gray-muted">{formatUsdCents(r.funded_cents)} / {formatUsdCents(r.goal_cents)}</p>
              <Link className="mt-2 inline-block text-fg-orange" to={`/lender/raises/${r.id}`}>{t('lender.dashboard.openRaise')}</Link>
            </li>
          ))}
        </ul>
      </div>
    </PageShell>
  );
}