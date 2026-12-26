// OxSteed Invest "My investments".
//
// Separate sections for pending commitments, completed investments,
// cancelled or unsuccessful commitments, entity updates, distributions
// and adjustments, agreements and statements, and support requests.
// No live portfolio market value is shown anywhere: there is no
// defensible methodology for one, so only committed and distributed
// amounts appear. A suspended account renders its own records read-only
// with a clear notice; writes show the server's 403.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import { investAccessFromProjection } from '../../utils/invest';
import PageShell from '../../components/PageShell';
import EmptyState from '../../components/EmptyState';
import { Inbox } from 'lucide-react';
import { getMyInvestments, cancelCommitment, createSupportRequest, reconfirmAmendment, listAgreementVersions, newIdempotencyKey } from '../../api/invest';

import { applicationStatusLabel, InvestPageScope, useInvestLifecycle, investList, investRecord, projectionPending, formatInvestCents, InvestError, InvestLoading, InvestNotice, InvestSection, InvestField, formatInvestDate, investButtonClassName, investInputClassName, investSecondaryButtonClassName } from './InvestShared';

function MoneyList({ items, emptyTitle, emptyCopy, renderItem }) {
  if (!items || items.length === 0) {
    return <EmptyState icon={Inbox} title={emptyTitle} copy={emptyCopy} />;
  }
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li key={item.id} className="rounded-xl border border-line-gray-800 bg-surf-gray-800/50 px-4 py-3">
          {renderItem(item)}
        </li>
      ))}
    </ul>
  );
}

export default function InvestMyInvestmentsPage() {
  return <InvestPageScope Content={InvestMyInvestmentsPageContent} />;
}
function InvestMyInvestmentsPageContent() {
  const life = useInvestLifecycle();
  const { user } = useAuth();
  const access = investAccessFromProjection(useAccessProjection(user));
  const { t } = useTranslation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [supportSubject, setSupportSubject] = useState('');
  const [supportDetails, setSupportDetails] = useState('');
  const [supportCategory, setSupportCategory] = useState('investment');
  const [supportError, setSupportError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [amendmentReview, setAmendmentReview] = useState(null);
  const [amendmentSeen, setAmendmentSeen] = useState(false);
  const supportKeys = useRef(new Map());

  const load = useCallback(async () => {
    const token = life.readStart();
    setLoading(true); setError(null); setData(null); setAmendmentReview(null); setAmendmentSeen(false);
    try {
      const result = await getMyInvestments();
      if (!life.readCurrent(token)) return;
      for (const key of ['pending','completed','cancelled','positions','applications','updates','distributions','agreements','amendments','reconfirmationRequired','support']) investList(result?.[key]);
      if (typeof result.restrictedRead !== 'boolean' || typeof result.suspended !== 'boolean') throw new Error('Invalid investment account response');
      setData(result);
    } catch (e) { if (life.readCurrent(token)) setError(e?.response?.data?.error || e.message || t('invest.my.error.loadFailed')); }
    finally { if (life.readCurrent(token)) setLoading(false); }
  }, [t, life]);
  useEffect(() => { load(); return () => life.invalidate(); }, [load,life]);
  const readOnly = !data || data.restrictedRead !== false || data.suspended !== false;
  const canCancel = !readOnly && access.canParticipate && access.investEnabled;
  const reconfirmItems = data ? [...new Map(data.reconfirmationRequired.map(item => [JSON.stringify([item.amendmentId,item.opportunityId]),item])).values()] : [];
  const completedPositions = data ? [...data.positions, ...data.completed.filter(commitment => !data.positions.some(position => String(position.commitmentId) === String(commitment.id)))] : [];

  const cancel = async (commitmentId) => {
    if (!canCancel || loading || !data.pending.some(item => String(item.id) === String(commitmentId) && item.status === 'reserved')) return;
    const token = life.actionStart(); if (!token) return;
    setBusy(true); setNotice(null); setActionError(null);
    try {
      const result = await cancelCommitment(commitmentId);
      if (!life.actionCurrent(token)) return;
      if (investRecord(result?.commitment,commitmentId).status !== 'cancelled') throw new Error('Cancellation not confirmed');
      setNotice(t('invest.my.cancelledNotice')); await load();
    } catch (e) { if (life.actionCurrent(token)) setActionError(e?.response?.data?.error || e.message || t('invest.my.error.cancelFailed')); }
    finally { life.actionFinish(token); if (life.alive()) setBusy(false); }
  };

  const prepareReconfirm = async (item) => {
    if (readOnly || loading) return;
    const amendment = data.amendments.find(a => String(a.id) === String(item.amendmentId) && String(a.opportunityId) === String(item.opportunityId));
    if (!amendment?.newAgreementVersionId) return;
    const token = life.actionStart(); if (!token) return;
    setBusy(true); setActionError(null); setAmendmentSeen(false); setAmendmentReview({ amendment, version:null });
    try {
      const result = await listAgreementVersions(item.opportunityId);
      if (!life.actionCurrent(token)) return;
      const version = investList(result?.agreementVersions).find(v => String(v.id) === String(amendment.newAgreementVersionId) && String(v.opportunityId) === String(item.opportunityId));
      setAmendmentReview({ amendment, version: version || null });
    } catch (e) { if (life.actionCurrent(token)) setActionError(e?.response?.data?.error || e.message || t('invest.common.sectionLoadFailed')); }
    finally { life.actionFinish(token); if (life.alive()) setBusy(false); }
  };
  const reconfirm = async (amendment) => {
    if (readOnly || loading || !amendmentSeen || !amendmentReview?.version?.body || String(amendmentReview.version.id) !== String(amendment.newAgreementVersionId)) return;
    const token = life.actionStart(); if (!token) return;
    setBusy(true); setNotice(null); setActionError(null);
    try {
      const result = await reconfirmAmendment(amendment.opportunityId, amendment.id);
      if (!life.actionCurrent(token)) return;
      investRecord(result?.amendment, amendment.id);
      if (!Array.isArray(result?.reconfirmedCommitments) || String(result?.application?.agreementVersionId) !== String(amendment.newAgreementVersionId)) throw new Error('Reconfirmation not confirmed');
      setNotice(t('invest.my.reconfirmed')); await load();
    } catch (e) { if (life.actionCurrent(token)) setActionError(e?.response?.data?.error || e.message || t('invest.my.error.reconfirmFailed')); }
    finally { life.actionFinish(token); if (life.alive()) setBusy(false); }
  };

  const submitSupport = async (event) => {
    event.preventDefault(); if (readOnly || loading) return;
    setSupportError(null);
    if (!supportSubject.trim() || !supportDetails.trim()) { setSupportError(t('invest.my.support.required')); return; }
    const token = life.actionStart(); if (!token) return;
    setBusy(true);
    const payload = { category: supportCategory, subject: supportSubject.trim(), details: supportDetails.trim() };
    const fingerprint = JSON.stringify(payload);
    if (!supportKeys.current.has(fingerprint)) supportKeys.current.set(fingerprint,newIdempotencyKey());
    try {
      const result = await createSupportRequest({ ...payload, idempotencyKey: supportKeys.current.get(fingerprint) });
      if (!life.actionCurrent(token)) return;
      investRecord(result?.ticket); supportKeys.current.delete(fingerprint);
      setSupportSubject(''); setSupportDetails(''); setNotice(t('invest.my.support.sent')); await load();
    } catch (e) { if (life.actionCurrent(token)) setSupportError(e?.response?.data?.error || e.message || t('invest.my.support.failed')); }
    finally { life.actionFinish(token); if (life.alive()) setBusy(false); }
  };

  return (
    <PageShell>
      <div className="invest-experience mx-auto max-w-5xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{t('invest.my.title')}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted leading-relaxed">{t('invest.my.intro')}</p>

        {loading ? <InvestLoading label={t('invest.common.loading')} /> : null}
        {error ? <div className="mt-6"><InvestError message={error} retryLabel={t('invest.common.retry')} onRetry={load} /></div> : null}
        {actionError && <div className="mt-4"><InvestError message={actionError} /></div>}
        {notice ? <div className="mt-6"><InvestNotice tone="ok">{notice}</InvestNotice></div> : null}

        {!loading && !error && data ? (
          <div className="mt-6 flex flex-col gap-6">
            {readOnly ? (
              <InvestNotice tone="warn">{t('invest.my.suspendedNotice')}</InvestNotice>
            ) : null}
            {typeof data.eligibleCreditCents === 'number' ? (
              <p className="text-sm text-fg-gray">
                {t('invest.my.eligibleBalance', { amount: formatInvestCents(data.eligibleCreditCents, 'USD') })}
              </p>
            ) : null}

            {reconfirmItems.length > 0 ? (
              <InvestSection title={t('invest.my.reconfirmation.title')} hint={t('invest.my.reconfirmation.hint')}>
                {reconfirmItems.map((item) => (
                  <div key={`${item.amendmentId}-${item.opportunityId}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-amber-500/75 bg-amber-500/10 px-4 py-3">
                    <div><p className="text-sm font-medium text-fg-white">{data.pending.find(commitment => String(commitment.opportunityId) === String(item.opportunityId))?.opportunityTitle || t('invest.common.notSet')}</p><p className="text-sm text-fg-amber-strong">{t('invest.my.reconfirmation.item')}</p></div>
                    <button
                      type="button"
                      disabled={busy || readOnly}
                      onClick={() => prepareReconfirm(item)}
                      className={investButtonClassName}
                    >
                      {t('invest.my.reconfirmation.button')}
                    </button>
                  </div>
                ))}
              </InvestSection>
            ) : null}

            {amendmentReview && <InvestSection title={t('invest.my.reconfirmation.title')}>
              <p className="text-sm">{amendmentReview.amendment.changes?.summary || t('invest.common.notSet')}</p>
              {amendmentReview.version?.body ? <>
                <pre className="whitespace-pre-wrap text-sm">{amendmentReview.version.body}</pre>
                <label className="flex gap-2"><input type="checkbox" checked={amendmentSeen} onChange={event => setAmendmentSeen(event.target.checked)} disabled={busy || readOnly} />{t('invest.common.agreementRead')}</label>
                <button type="button" className={investButtonClassName} disabled={!amendmentSeen || busy || readOnly} onClick={() => reconfirm(amendmentReview.amendment)}>{t('invest.my.reconfirmation.button')}</button>
              </> : <InvestNotice tone="warn">{t('invest.common.agreementUnavailable')}</InvestNotice>}
            </InvestSection>}
            <InvestSection title={t('invest.my.pending.title')} hint={t('invest.my.pending.hint')}>
              <MoneyList
                items={data.pending}
                emptyTitle={t('invest.my.pending.empty.title')}
                emptyCopy={t('invest.my.pending.empty.copy')}
                renderItem={(item) => (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-fg-white">{item.opportunityTitle}</p>
                      <p className="mt-1 text-sm text-fg-gray">
                        {formatInvestCents(item.amountCents, item.currencyCode)}
                        {' - '}
                        {t('invest.my.pending.status')}
                      </p>
                      <p className="mt-1 text-xs text-fg-gray-muted">
                        {t('invest.my.agreementVersion', { version: item.agreementVersionNumber })}
                      </p>
                    </div>
                    {canCancel ? (
                      <button type="button" disabled={busy} onClick={() => cancel(item.id)} className={investSecondaryButtonClassName}>
                        {t('invest.my.pending.cancel')}
                      </button>
                    ) : null}
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.completed.title')} hint={t('invest.my.completed.hint')}>
              <MoneyList
                items={completedPositions}
                emptyTitle={t('invest.my.completed.empty.title')}
                emptyCopy={t('invest.my.completed.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">{item.opportunityTitle}</p>
                    <p className="mt-1 text-sm text-fg-gray">
                      {formatInvestCents(item.amountCents, item.currencyCode)}
                      {' - '}
                      {t('invest.my.completed.status')}
                    </p>
                    {item.acquiredAt ? (
                      <p className="mt-1 text-xs text-fg-gray-muted">{formatInvestDate(item.acquiredAt)}</p>
                    ) : null}
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.cancelled.title')} hint={t('invest.my.cancelled.hint')}>
              <MoneyList
                items={data.cancelled}
                emptyTitle={t('invest.my.cancelled.empty.title')}
                emptyCopy={t('invest.my.cancelled.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">{item.opportunityTitle}</p>
                    <p className="mt-1 text-sm text-fg-gray">{formatInvestCents(item.amountCents, item.currencyCode)}</p>
                    {item.cancellationReason ? <p className="mt-1 text-xs text-fg-gray-muted">{item.cancellationReason}</p> : null}
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.applications.title')}>
              <MoneyList
                items={data.applications}
                emptyTitle={t('invest.my.applications.empty.title')}
                emptyCopy={t('invest.my.applications.empty.copy')}
                renderItem={(item) => (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-fg-white">{item.opportunityTitle}</p>
                      <p className="mt-1 text-sm text-fg-gray">{applicationStatusLabel(item.status, t)}</p>
                      {item.reviewNote ? <p className="mt-1 text-xs text-fg-amber-strong">{item.reviewNote}</p> : null}
                    </div>
                    <Link to={`/invest/apply?opportunityId=${item.opportunityId}`} className={investSecondaryButtonClassName}>
                      {t('invest.my.applications.view')}
                    </Link>
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.updates.title')} hint={t('invest.my.updates.hint')}>
              <MoneyList
                items={data.updates}
                emptyTitle={t('invest.my.updates.empty.title')}
                emptyCopy={t('invest.my.updates.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">{item.title}</p>
                    <p className="mt-1 text-sm text-fg-gray leading-relaxed">{item.body}</p>
                    <p className="mt-1 text-xs text-fg-gray-muted">
                      {item.status === 'overdue' ? t('invest.my.updates.overdue') : formatInvestDate(item.dueAt) || formatInvestDate(item.publishedAt) || ''}
                    </p>
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.distributions.title')} hint={t('invest.my.distributions.hint')}>
              <MoneyList
                items={data.distributions}
                emptyTitle={t('invest.my.distributions.empty.title')}
                emptyCopy={t('invest.my.distributions.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">{item.opportunityTitle}</p>
                    <p className="mt-1 text-sm text-fg-gray">
                      {formatInvestCents(item.amountCents, item.currencyCode)}
                      {' - '}
                      {item.status}
                    </p>
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.agreements.title')} hint={t('invest.my.agreements.hint')}>
              <MoneyList
                items={data.agreements}
                emptyTitle={t('invest.my.agreements.empty.title')}
                emptyCopy={t('invest.my.agreements.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">
                      {t('invest.my.agreementVersion', { version: item.versionNumber })}
                    </p>
                    <p className="mt-1 break-all font-mono text-xs text-fg-gray-muted">{item.contentHash}</p>
                    {item.createdAt ? <p className="mt-1 text-xs text-fg-gray-muted">{formatInvestDate(item.createdAt)}</p> : null}
                  </div>
                )}
              />
            </InvestSection>

            <InvestSection title={t('invest.my.support.title')} hint={t('invest.my.support.hint')}>
              <form onSubmit={submitSupport} className="flex flex-col gap-3">
                <InvestField label={t('invest.my.support.category')}>
                  <select value={supportCategory} onChange={(e) => setSupportCategory(e.target.value)} className={investInputClassName} disabled={readOnly || busy}>
                    <option value="investment">{t('invest.my.support.categoryInvestment')}</option>
                    <option value="complaint">{t('invest.my.support.categoryComplaint')}</option>
                    <option value="distribution">{t('invest.my.support.categoryDistribution')}</option>
                    <option value="agreement">{t('invest.my.support.categoryAgreement')}</option>
                  </select>
                </InvestField>
                <InvestField label={t('invest.my.support.subject')}>
                  <input type="text" value={supportSubject} onChange={(e) => setSupportSubject(e.target.value)} className={investInputClassName} disabled={readOnly || busy} />
                </InvestField>
                <InvestField label={t('invest.my.support.details')}>
                  <textarea rows={4} value={supportDetails} onChange={(e) => setSupportDetails(e.target.value)} className={investInputClassName} disabled={readOnly || busy} />
                </InvestField>
                {supportError ? <p className="text-sm text-fg-red" role="alert">{supportError}</p> : null}
                <div>
                  <button type="submit" disabled={busy || readOnly} className={investButtonClassName}>
                    {t('invest.my.support.submit')}
                  </button>
                </div>
              </form>
              <MoneyList
                items={data.support}
                emptyTitle={t('invest.my.support.empty.title')}
                emptyCopy={t('invest.my.support.empty.copy')}
                renderItem={(item) => (
                  <div>
                    <p className="text-sm font-medium text-fg-white">{item.subject}</p>
                    <p className="mt-1 text-sm text-fg-gray">
                      {t('invest.my.support.ticket', { number: item.ticketNumber, status: item.status })}
                    </p>
                  </div>
                )}
              />
            </InvestSection>

            <div>
              <Link to="/invest" className={investSecondaryButtonClassName}>{t('invest.directory.title')}</Link>
            </div>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
