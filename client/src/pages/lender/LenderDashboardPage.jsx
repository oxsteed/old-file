import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { lenderAccessFromProjection } from '../../utils/lender';
import NotFoundPage from '../NotFoundPage';
import { getLenderDashboard, getLenderTaxStatement } from '../../api/lender';
import { formatUsdCents, exactLenderMinor, lenderButtonClassName,LenderHeader,LenderNav,LenderReadState,lenderScopeKey,useLenderCurrent } from './LenderShared';
import LenderSetupPanel from '../../components/lender/LenderSetupPanel';

export default function LenderDashboardPage(){const {user}=useAuth();return <DashboardBody key={lenderScopeKey(user)} user={user}/>;}
function DashboardBody({user}) {
  const { t } = useTranslation();
  const projection = useAccessProjection(user);
  const access = lenderAccessFromProjection(projection);
  const allowed=access.lenderEnabled&&access.canParticipate,current=useLenderCurrent(allowed),seq=useRef(0),taxSeq=useRef(0),taxLock=useRef(false);
  const [taxError,setTaxError]=useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [taxPreview, setTaxPreview] = useState(null);
  const [taxBusy, setTaxBusy] = useState(false);

  const load = useCallback(async () => {
    if(!allowed)return;const mine=++seq.current;setLoading(true);
    setError(null);
    try {
      const data = await getLenderDashboard();
      if(!current()||mine!==seq.current)return;
      if(!data||!Array.isArray(data.positions)||!Array.isArray(data.withdrawals)||!Array.isArray(data.taxStatements))throw Error('invalid dashboard');
      setDashboard(data);
    } catch (e) {
      if(current()&&mine===seq.current)setError(t('lender.common.loadFailed'));
    } finally {
      if(current()&&mine===seq.current)setLoading(false);
    }
  }, [allowed,t]);

  useEffect(() => {
    if (access.lenderEnabled && access.canParticipate) load();
    else{seq.current++;taxSeq.current++;setDashboard(null);setTaxPreview(null);setTaxBusy(false);setTaxError('');setLoading(true);}
    return()=>{seq.current++;taxSeq.current++;};
  }, [access.lenderEnabled, access.canParticipate, load]);

  const principalAmounts=dashboard?.positions?.filter(p=>p.status==='active').map(p=>exactLenderMinor(p.amount_cents));
  const activePrincipal=principalAmounts&&principalAmounts.every(v=>v!==null)?principalAmounts.reduce((a,b)=>a+b,0n):null;
  // #69 (D-1560): a closed Lender page is absent, not explained.
  if (access.settled && !(access.lenderEnabled && access.canParticipate)) return <NotFoundPage />;

  return (
    <PageShell>
      <main className="lender-experience"><div className="lender-shell">
        {allowed&&<><LenderNav/><LenderHeader title={t('lender.dashboard.title')} detail={t('lender.dashboard.intro')}/></>}
        <LenderReadState loading={!allowed||loading} error={error} onRetry={load}>

        {dashboard ? (
          <div className="lender-stack">
            <section className="lender-card">
              <h2 className="">{t('lender.dashboard.balanceTitle')}</h2>
              <p className="lender-amount mt-2">{formatUsdCents(activePrincipal)}</p>
              <Link className={`${lenderButtonClassName} mt-4 inline-block`} to="/lender/raises">{t('lender.dashboard.viewRaises')}</Link>
            </section>

            <section className="lender-card">
              <h2 className="">{t('lender.dashboard.positionsTitle')}</h2>
              <ul className="mt-3 space-y-3">
                {dashboard.positions.length===0&&<li className="lender-meta">{t('lender.dashboard.noPositions')}</li>}
                {(dashboard.positions || []).map((p) => (
                  <li key={p.commitment_id} className="lender-row">
                    <div className="font-medium">{p.raise_title}</div>
                    <div>{formatUsdCents(p.amount_cents)} · {t(`lender.dashboard.status.${p.status}`, { defaultValue: p.status })}</div>
                    <Link className="lender-button lender-button--secondary w-fit" to={`/lender/raises/${p.raise_id}`}>{t('lender.dashboard.openRaise')}</Link>
                  </li>
                ))}
              </ul>
            </section>

            {dashboard.nextPayout ? (
              <section className="lender-card">
                <h2 className="">{t('lender.dashboard.nextPayoutTitle')}</h2>
                <p className="mt-2 text-sm text-fg-gray">
                  {dashboard.nextPayout.due_date} · {formatUsdCents(dashboard.nextPayout.amount_cents)} · {t(`lender.calculator.kind.${dashboard.nextPayout.kind}`)}
                </p>
              </section>
            ) : <section className="lender-card"><h2>{t('lender.dashboard.nextPayoutTitle')}</h2><p className="lender-meta">{t('lender.dashboard.noPayout')}</p></section>}

            <LenderSetupPanel positions={dashboard.positions || []} profile={dashboard.profile} onRefresh={load} allowed={allowed&&!loading&&!error} />

            <section className="lender-card">
              <h2 className="">{t('lender.dashboard.withdrawalsTitle')}</h2>
              <ul className="mt-3 space-y-2 text-sm text-fg-gray">
                {dashboard.withdrawals.length===0&&<li className="lender-meta">{t('lender.dashboard.noWithdrawals')}</li>}
                {(dashboard.withdrawals || []).map((w) => (
                  <li key={w.id}>
                    {formatUsdCents(w.amount_cents)} · {t('lender.setup.withdrawalStatus.'+w.status,{defaultValue:w.status})} · {t('lender.dashboard.earliestRelease', { date: new Date(w.earliest_release_at).toLocaleDateString() })}
                  </li>
                ))}
              </ul>
            </section>

            <section className="lender-card">
              <h2 className="">{t('lender.dashboard.taxTitle')}</h2>
              <button
                type="button"
                className={`${lenderButtonClassName} mt-3`}
                disabled={taxBusy}
                onClick={async () => {
                  if(taxLock.current||!current())return;taxLock.current=true;const mine=++taxSeq.current;setTaxBusy(true);setTaxError('');setTaxPreview(null);
                  try {
                    const year = new Date().getFullYear() - 1;
                    const { statement } = await getLenderTaxStatement(year);
                    if(current()&&mine===taxSeq.current){if(!statement||Number(statement.tax_year)!==year)throw Error('invalid statement');setTaxPreview(statement);}
                  } catch (e) {
                    if(current()&&mine===taxSeq.current)setTaxError(t('lender.common.loadFailed'));
                  } finally {
                    taxLock.current=false;if(current()&&mine===taxSeq.current)setTaxBusy(false);
                  }
                }}
              >
                {taxBusy ? t('lender.dashboard.loadingTax') : t('lender.dashboard.loadTax', { year: new Date().getFullYear() - 1 })}
              </button>
              {taxError&&<p role="alert">{taxError}</p>}
              {taxPreview ? (
                <p className="mt-3 text-sm text-fg-gray">
                  {taxPreview.tax_year}: {formatUsdCents(taxPreview.total_interest_cents)} {t('lender.dashboard.interestLabel')},{' '}
                  {formatUsdCents(taxPreview.total_principal_returned_cents)} {t('lender.dashboard.principalLabel')}
                </p>
              ) : null}
              <ul className="mt-3 space-y-2 text-sm text-fg-gray">
                {dashboard.taxStatements.length===0&&<li className="lender-meta">{t('lender.dashboard.noTax')}</li>}
                {(dashboard.taxStatements || []).map((s) => (
                  <li key={s.id}>{s.tax_year}: {formatUsdCents(s.total_interest_cents)} {t('lender.dashboard.interestLabel')}</li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}
        </LenderReadState>
      </div></main>
    </PageShell>
  );
}