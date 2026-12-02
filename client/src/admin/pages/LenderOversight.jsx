import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  approveLenderInviteSend,
  approveLenderPayoutRelease,
  approveLenderRaiseOpen,
  approveLenderWithdrawal,
  closeLenderRaise,
  confirmLenderProofFunding,
  createLenderRaise,
  fetchLenderOversight,
  proposeLenderInvite,
  queueLenderPayoutRelease,
  submitLenderRaiseOpen,
} from '../../api/adminLender';

const btn = 'rounded border border-orange-500/60 px-2 py-1 text-xs text-orange-200 hover:bg-orange-500/10 disabled:opacity-40';
const card = 'rounded border border-gray-700 bg-gray-900/60 p-3 text-sm';

function cents(n) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(n || 0) / 100);
}

export default function LenderOversight() {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [message, setMessage] = useState(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [raiseTitle, setRaiseTitle] = useState('');
  const [raiseGoal, setRaiseGoal] = useState('100000');
  const [raiseRateBps, setRaiseRateBps] = useState('800');
  const [raiseTermMonths, setRaiseTermMonths] = useState('12');
  const [draftRaiseId, setDraftRaiseId] = useState(null);

  const reload = useCallback(() => {
    setError(null);
    return fetchLenderOversight()
      .then(setSnapshot)
      .catch((e) => setError(e?.response?.data?.error || e.message));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  async function run(key, fn) {
    setBusyKey(key);
    setMessage(null);
    try {
      await fn();
      setMessage(t('lender.admin.actionOk'));
      await reload();
    } catch (e) {
      setMessage(e?.response?.data?.error || e.message);
    } finally {
      setBusyKey(null);
    }
  }

  if (error) return <p className="p-4 text-sm text-red-300">{error}</p>;
  if (!snapshot) return <p className="p-4 text-sm text-gray-400">{t('common.loading')}</p>;

  return (
    <main className="p-4 text-white">
      <h1 className="text-2xl font-bold">{t('lender.admin.title')}</h1>
      <p className="mt-2 text-sm text-gray-400">{t('lender.admin.intro')}</p>
      {message && <p className="mt-3 text-sm text-orange-200">{message}</p>}

      <section className="mt-6">
        <h2 className="text-lg font-semibold">{t('lender.admin.proposeInvite')}</h2>
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run('propose', () => proposeLenderInvite(inviteEmail.trim()));
          }}
        >
          <input
            className="min-w-[16rem] flex-1 rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm"
            type="email"
            required
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder={t('lender.admin.inviteEmailPlaceholder')}
          />
          <button type="submit" className={btn} disabled={busyKey === 'propose'}>
            {t('lender.admin.proposeInviteBtn')}
          </button>
        </form>
      </section>

      <section className="mt-6">
        <h2 className="text-lg font-semibold">{t('lender.admin.createRaiseTitle')}</h2>
        <form
          className="mt-2 grid gap-2 md:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            run('create-raise', async () => {
              const result = await createLenderRaise({
                title: raiseTitle.trim(),
                goalCents: Math.round(Number(raiseGoal) * 100),
                annualRateBps: Number(raiseRateBps),
                termMonths: Number(raiseTermMonths),
              });
              setDraftRaiseId(result.raise?.id || null);
            });
          }}
        >
          <input className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm" required value={raiseTitle} onChange={(e) => setRaiseTitle(e.target.value)} placeholder={t('lender.admin.createRaiseTitle')} />
          <input className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm" required value={raiseGoal} onChange={(e) => setRaiseGoal(e.target.value)} inputMode="decimal" placeholder={t('lender.admin.goalUsdPlaceholder')} aria-label={t('lender.admin.goalUsdPlaceholder')} />
          <input className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm" required value={raiseRateBps} onChange={(e) => setRaiseRateBps(e.target.value)} inputMode="numeric" placeholder={t('lender.admin.rateBpsPlaceholder')} aria-label={t('lender.admin.rateBpsPlaceholder')} />
          <input className="rounded border border-gray-700 bg-gray-950 px-3 py-2 text-sm" required value={raiseTermMonths} onChange={(e) => setRaiseTermMonths(e.target.value)} inputMode="numeric" placeholder={t('lender.admin.termMonthsPlaceholder')} aria-label={t('lender.admin.termMonthsPlaceholder')} />
          <button type="submit" className={btn} disabled={busyKey === 'create-raise'}>{t('lender.admin.createRaiseBtn')}</button>
          {draftRaiseId ? (
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button type="button" className={btn} disabled={busyKey === 'submit-open'} onClick={() => run('submit-open', () => submitLenderRaiseOpen(draftRaiseId))}>
                {t('lender.admin.submitOpenBtn')}
              </button>
              <button type="button" className={btn} disabled={busyKey === 'close-raise'} onClick={() => run('close-raise', () => closeLenderRaise(draftRaiseId))}>
                {t('lender.admin.closeRaiseBtn')}
              </button>
            </div>
          ) : null}
        </form>
      </section>

      <ul className="mt-6 grid gap-2 text-sm md:grid-cols-2">
        {(snapshot.raiseSummary || []).map((row) => (
          <li key={row.status} className={card}>
            {t('lender.admin.raiseSummaryLine', {
              status: row.status,
              goal: cents(row.goal_cents),
              funded: cents(row.funded_cents),
              reserved: cents(row.reserved_cents),
            })}
          </li>
        ))}
      </ul>

      <QueueSection title={t('lender.admin.duePayouts')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.duePayoutQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div className="font-medium">{row.raise_title}</div>
            <div className="mt-1 text-xs text-gray-500">
              {cents(row.amount_cents)} · {row.due_date} · {row.kind}
            </div>
            <button
              type="button"
              className={`mt-2 ${btn}`}
              disabled={busyKey === `due-${row.id}`}
              onClick={() => run(`due-${row.id}`, () => queueLenderPayoutRelease(row.id))}
            >
              {t('lender.admin.queuePayoutBtn')}
            </button>
          </li>
        ))}
      </QueueSection>

      <QueueSection title={t('lender.admin.queues.invite')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.inviteQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div>{row.email}</div>
            <div className="mt-1 text-xs text-gray-500">{t(`lender.admin.status.${row.status}`, { defaultValue: row.status })} · {t('lender.admin.expiresAt', { date: new Date(row.expires_at).toLocaleString() })}</div>
            <button
              type="button"
              className={`mt-2 ${btn}`}
              disabled={busyKey === `invite-${row.id}`}
              onClick={() => run(`invite-${row.id}`, () => approveLenderInviteSend(row.id))}
            >
              {t('lender.admin.approveSend')}
            </button>
          </li>
        ))}
      </QueueSection>

      <QueueSection title={t('lender.admin.queues.raiseOpen')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.raiseOpenQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div className="font-medium">{row.title}</div>
            <div className="mt-1 text-xs text-gray-500">
              {t('lender.admin.raiseOpenLine', { goal: cents(row.goal_cents), status: t(`lender.admin.status.${row.status}`, { defaultValue: row.status }) })}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busyKey === `raise1-${row.id}`} aria-label={t('lender.admin.firstApprovalFor', { id: row.id })} onClick={() => run(`raise1-${row.id}`, () => approveLenderRaiseOpen(row.id, 'first'))}>
                {t('lender.admin.firstApproval')}
              </button>
              <button type="button" className={btn} disabled={busyKey === `raise2-${row.id}`} aria-label={t('lender.admin.secondApprovalFor', { id: row.id })} onClick={() => run(`raise2-${row.id}`, () => approveLenderRaiseOpen(row.id, 'second'))}>
                {t('lender.admin.secondApproval')}
              </button>
            </div>
          </li>
        ))}
      </QueueSection>

      <QueueSection title={t('lender.admin.queues.proof')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.proofFundingQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div>{t('lender.admin.commitment', { id: row.id })}</div>
            <div className="mt-1 text-xs text-gray-500">{cents(row.amount_cents)} · lender {row.lender_user_id}</div>
            {row.proofDownloadUrl ? (
              <a className="mt-2 inline-block text-xs text-orange-300" href={row.proofDownloadUrl} target="_blank" rel="noreferrer">
                {t('lender.admin.viewProof')}
              </a>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busyKey === `proof1-${row.id}`} onClick={() => run(`proof1-${row.id}`, () => confirmLenderProofFunding(row.id, 'first'))}>
                {t('lender.admin.firstApproval')}
              </button>
              <button type="button" className={btn} disabled={busyKey === `proof2-${row.id}`} onClick={() => run(`proof2-${row.id}`, () => confirmLenderProofFunding(row.id, 'second'))}>
                {t('lender.admin.secondApproval')}
              </button>
            </div>
          </li>
        ))}
      </QueueSection>

      <QueueSection title={t('lender.admin.queues.payout')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.payoutQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div>{t('lender.admin.payoutRelease', { id: row.id })}</div>
            <div className="mt-1 text-xs text-gray-500">
              {cents(row.amount_cents)} · due {row.due_date} · {row.status}
              {row.requested_by ? ` · requested ${row.requested_by}` : ''}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busyKey === `pay1-${row.id}`} onClick={() => run(`pay1-${row.id}`, () => approveLenderPayoutRelease(row.id, 'first'))}>
                {t('lender.admin.firstApproval')}
              </button>
              <button type="button" className={btn} disabled={busyKey === `pay2-${row.id}`} onClick={() => run(`pay2-${row.id}`, () => approveLenderPayoutRelease(row.id, 'second'))}>
                {t('lender.admin.secondApproval')}
              </button>
            </div>
          </li>
        ))}
      </QueueSection>

      <QueueSection title={t('lender.admin.queues.withdrawal')} empty={t('lender.admin.queues.empty')}>
        {(snapshot.withdrawalQueue || []).map((row) => (
          <li key={row.id} className={card}>
            <div>{t('lender.admin.withdrawal', { id: row.id })}</div>
            <div className="mt-1 text-xs text-gray-500">
              {cents(row.amount_cents)} · {row.status} · earliest {new Date(row.earliest_release_at).toLocaleString()}
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={btn} disabled={busyKey === `wd1-${row.id}`} onClick={() => run(`wd1-${row.id}`, () => approveLenderWithdrawal(row.id, 'first'))}>
                {t('lender.admin.firstApproval')}
              </button>
              <button type="button" className={btn} disabled={busyKey === `wd2-${row.id}`} onClick={() => run(`wd2-${row.id}`, () => approveLenderWithdrawal(row.id, 'second'))}>
                {t('lender.admin.secondApproval')}
              </button>
            </div>
          </li>
        ))}
      </QueueSection>
    </main>
  );
}

function QueueSection({ title, empty, children }) {
  const items = React.Children.toArray(children);
  return (
    <section className="mt-8">
      <h2 className="text-lg font-semibold">{title}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500">{empty}</p>
      ) : (
        <ul className="mt-3 grid gap-3 lg:grid-cols-2">{items}</ul>
      )}
    </section>
  );
}