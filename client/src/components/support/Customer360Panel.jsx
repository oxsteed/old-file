import { collectAdminActionStepup } from '../../admin/lib/adminActionStepup';
import { useState } from 'react';
import toast from 'react-hot-toast';
import { Briefcase, CreditCard, FileImage, History, Mail, MessageSquare, ShoppingBag, UserRound, WalletCards } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';

function formatWhen(value) {
  if (!value) return '-';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(date);
}

function formatMoney(cents, currency = 'USD') {
  const amount = Number(cents || 0);
  if (!Number.isFinite(amount)) return '-';
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount / 100);
}

function isPreviewableImage(item) {
  const name = String(item?.attachment_name || '').toLowerCase();
  return /\.(?:png|jpe?g|gif|webp)$/i.test(name);
}

function Count({ label, value, icon: Icon }) {
  return <div className="rounded-xl border border-line-slate-800 bg-surf-slate-950/70 p-3"><Icon size={14} className="text-fg-orange" /><div className="mt-2 text-lg font-semibold text-fg-white">{value}</div><div className="text-[11px] text-fg-slate-muted">{label}</div></div>;
}

function ResolutionActionButton({ busy, onClick, children }) {
  return (
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className="rounded-lg border border-line-orange-500/75 px-2 py-1 text-[11px] font-semibold text-fg-orange-strong hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-85"
    >
      {busy ? '…' : children}
    </button>
  );
}

export default function Customer360Panel({ data, loading, lifecycle = [], lifecycleLoading = false, canIssueRefunds = false, canAdjustCredit = false, onResolutionAction = null }) {
  const { t } = useTranslation();
  const copy = (key, options) => t(`support.customer360.${key}`, options);
  const [resolutionBusy, setResolutionBusy] = useState(null);

  // Agent resolution actions. Each one calls an EXISTING money-moving backend
  // (server enforces the issue_refunds grant; the client only shows these to
  // platform admins). Confirmation + reason are collected in a single prompt;
  // the action is idempotent server-side where the backend supports it.
  const runResolutionAction = async ({ key, promptMessage, request }) => {
    if (resolutionBusy) return;
    const reason = window.prompt(promptMessage, '');
    if (reason === null) return;
    if (!reason.trim()) {
      toast.error(copy('resolution.reasonRequired', { defaultValue: 'A reason is required to proceed.' }));
      return;
    }
    setResolutionBusy(key);
    try {
      const response = await request(reason.trim());
      toast.success(response?.status === 202 ? t('adminOpsAudit.refundQueued') : copy('resolution.success', { defaultValue: 'Done. The action was recorded.' }));
      if (onResolutionAction) await onResolutionAction();
    } catch (error) {
      const message = error?.response?.data?.error || error?.response?.data?.message || error?.message || 'unknown';
      toast.error(copy('resolution.failed', { defaultValue: 'Action failed: {{error}}', error: message }));
    } finally {
      setResolutionBusy(null);
    }
  };

  const refundPayment = (payment) => runResolutionAction({
    key: `payment-${payment.id}`,
    promptMessage: copy('resolution.refundPaymentPrompt', { defaultValue: 'Refund payment #{{id}} to the customer? Type the reason and choose OK to confirm:', id: payment.id }),
    // ADM-009: declare the full refund explicitly; the server rejects a
    // missing amount without the flag instead of silently assuming one.
    request: (reason) => api.post('/payments/refund', { payment_id: payment.id, reason, fullRefund: true }),
  });

  const refundMarketplaceOrder = (order) => runResolutionAction({
    key: `morder-refund-${order.id}`,
    promptMessage: copy('resolution.refundOrderPrompt', { defaultValue: 'Refund marketplace order #{{id}} ({{amount}})? Type the reason and choose OK to confirm:', id: order.id, amount: formatMoney(order.total_cents) }),
    // ADM-009: explicit full refund + idempotency key (the endpoint
    // requires both; without the key the request was rejected).
    request: (reason) => api.post(`/admin/orders/${order.id}/refund`, { reason, fullRefund: true }, {
      headers: { 'Idempotency-Key': `support-panel-${order.id}-${Date.now()}` },
    }),
  });

  const cancelMarketplaceOrder = (order) => runResolutionAction({
    key: `morder-cancel-${order.id}`,
    promptMessage: copy('resolution.cancelOrderPrompt', { defaultValue: 'Cancel unpaid order #{{id}}? Type the reason and choose OK to confirm:', id: order.id }),
    request: (reason) => api.post(`/admin/orders/${order.id}/cancel`, { reason }),
  });

  const refundJobPayment = (job) => runResolutionAction({
    key: `job-refund-${job.id}`,
    promptMessage: copy('resolution.refundJobPrompt', { defaultValue: 'Refund the payment for job "{{title}}" (#{{id}}) to the customer? Type the reason and choose OK to confirm:', title: job.title, id: job.id }),
    request: (reason) => api.post(`/admin/jobs/${job.id}/refund`, { reason }),
  });

  const cancelJob = (job) => runResolutionAction({
    key: `job-cancel-${job.id}`,
    promptMessage: copy('resolution.cancelJobPrompt', { defaultValue: 'Cancel job "{{title}}" (#{{id}})? Type the reason and choose OK to confirm:', title: job.title, id: job.id }),
    request: (reason) => api.post(`/admin/jobs/${job.id}/cancel`, { reason }),
  });

  const cancelBooking = (booking) => runResolutionAction({
    key: `booking-cancel-${booking.id}`,
    promptMessage: copy('resolution.cancelBookingPrompt', { defaultValue: 'Cancel booking "{{service}}" (#{{id}})? Both the customer and the provider will be notified. Type the reason and choose OK to confirm:', service: booking.service_name, id: booking.id }),
    request: (reason) => api.post(`/agent/bookings/${booking.id}/cancel`, { reason }),
  });

  const refundFoodOrder = (order) => runResolutionAction({
    key: `foodorder-refund-${order.id}`,
    promptMessage: copy('resolution.refundFoodOrderPrompt', { defaultValue: 'Refund food order #{{id}} ({{amount}})? Type the reason and choose OK to confirm:', id: order.id, amount: formatMoney(order.total_cents, order.currency_code) }),
    request: async (reason) => {
      // Auth audit item 6: agent refunds are full-order, so the server
      // binds the challenge to the order total.
      const stepup = await collectAdminActionStepup(api, '/admin/food-orders/stepup-challenges/refund', t, { orderId: order.id, amountCents: order.total_cents });
      const response = await api.post(`/agent/food-orders/${order.id}/refund`, { reason, ...stepup });
      return response;
    },
  });

  const adjustCreditAccount = async (account) => {
    if (resolutionBusy) return;
    const amountInput = window.prompt(
      copy('resolution.creditAdjustAmountPrompt', { defaultValue: 'Amount in dollars (use a negative number to debit, e.g. -10 for a $10 debit):' }), '');
    if (amountInput === null) return;
    const dollars = Number(String(amountInput).trim());
    if (!Number.isFinite(dollars) || dollars === 0) {
      toast.error(copy('resolution.creditAdjustInvalidAmount', { defaultValue: 'Enter a valid non-zero amount.' }));
      return;
    }
    const amountCents = Math.round(dollars * 100);
    const reason = window.prompt(
      copy('resolution.creditAdjustPrompt', {
        defaultValue: "Adjust {{name}}'s OxSteed Credit wallet by {{amount}}? Type the reason and choose OK to confirm. {{thresholdNote}}",
        name, amount: formatMoney(amountCents, account.currencyCode || 'USD'),
        thresholdNote: copy('resolution.creditAdjustThresholdNote', { defaultValue: 'Adjustments of $50 or more need approval from a second admin.' }),
      }), '');
    if (reason === null) return;
    if (!reason.trim()) {
      toast.error(copy('resolution.reasonRequired', { defaultValue: 'A reason is required to proceed.' }));
      return;
    }
    setResolutionBusy(`credit-adjust-${account.id}`);
    try {
      const { data } = await api.post('/agent/credit-adjustments', {
        customerId: profile.id,
        amountCents,
        currencyCode: account.currencyCode || 'USD',
        reason: reason.trim(),
        idempotencyKey: `agent-ui-${account.id}-${Date.now()}`,
      });
      toast.success(data?.adjustment?.status === 'pending'
        ? copy('resolution.creditAdjustPending', { defaultValue: 'Adjustment proposed. A second admin must approve it before it applies.' })
        : copy('resolution.creditAdjustApplied', { defaultValue: 'Credit adjustment applied.' }));
      if (onResolutionAction) await onResolutionAction();
    } catch (error) {
      const message = error?.response?.data?.error || error?.message || 'unknown';
      toast.error(copy('resolution.failed', { defaultValue: 'Action failed: {{error}}', error: message }));
    } finally {
      setResolutionBusy(null);
    }
  };

  if (loading) return <section className="rounded-2xl border border-line-slate-700 bg-surf-slate-900/80 p-4 text-sm text-fg-slate-muted">{copy('loading')}</section>;
  if (!data) return null;
  const profile = data.profile || {};
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.email || copy('customer');
  const orders = [
    ...(data.orders?.marketplace || []).map((order) => ({ ...order, source: 'marketplace_order' })),
    ...(data.orders?.food || []).map((order) => ({ ...order, source: 'food_order' })),
  ];
  const supportConversations = data.supportConversations || [];
  const conversationMessages = data.conversationMessages || [];
  const attachments = data.attachments || [];
  const assignmentHistory = data.assignmentHistory || [];
  const credit = data.credit || { accounts: [], transactions: [], holds: [], disputes: [], summary: {} };
  const messagesByConversation = conversationMessages.reduce((groups, message) => {
    const messages = groups.get(message.conversation_id) || [];
    messages.push(message);
    groups.set(message.conversation_id, messages);
    return groups;
  }, new Map());

  return (
    <section className="rounded-2xl border border-line-blue-500/55 bg-blue-500/5 p-4" aria-labelledby="customer-360-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-fg-blue-strong"><UserRound size={16} /> {copy('title')}</div>
          <h4 id="customer-360-title" className="mt-1 text-base font-semibold text-fg-white">{name}</h4>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-fg-slate-muted"><span className="inline-flex items-center gap-1"><Mail size={12} /> {profile.email || copy('noEmail')}</span>{profile.phone && <span>{profile.phone}</span>}{profile.preferred_language && <span>{copy('language')}: {profile.preferred_language}</span>}</div>
        </div>
        <span className="rounded-full border border-line-blue-400/60 px-2.5 py-1 text-[11px] text-fg-blue-strong">{copy('staffOnly')}</span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-7">
        <Count label={copy('counts.conversations')} value={data.summary?.conversations || 0} icon={MessageSquare} />
        <Count label={copy('counts.jobs')} value={data.summary?.jobs || 0} icon={Briefcase} />
        <Count label={copy('counts.payments')} value={data.summary?.payments || 0} icon={CreditCard} />
        <Count label={copy('counts.orders')} value={data.summary?.orders || 0} icon={ShoppingBag} />
        <Count label={copy('counts.attachments')} value={data.summary?.attachments || 0} icon={FileImage} />
        <Count label={copy('counts.internalNotes')} value={data.summary?.internalNotes || 0} icon={History} />
        <Count label={copy('counts.creditHolds')} value={credit.summary?.activeHoldCount || 0} icon={WalletCards} />
      </div>
      <div className="mt-4 grid gap-3 lg:grid-cols-2 xl:grid-cols-3">
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('conversationHistory')}</summary>
          <div className="mt-3 space-y-2">
            {supportConversations.slice(0, 8).map((conversation) => (
              <div key={conversation.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{conversation.subject || copy('supportConversation')}</div>
                  {conversation.review_rating != null && <span className="text-fg-amber-strong">{conversation.review_rating}/5</span>}
                </div>
                <div className="mt-1 text-fg-slate-muted">{conversation.status || copy('open')} · {conversation.agent_name || copy('unassigned')} · {conversation.channel || copy('webChat')} · {formatWhen(conversation.updated_at || conversation.created_at)}</div>
                {(messagesByConversation.get(conversation.id) || []).slice(0, 4).map((message) => (
                  <div key={message.id} className="mt-2 border-s-2 border-line-slate-700 ps-2 text-fg-slate-muted">
                    <div className="text-[10px] uppercase tracking-wide text-fg-slate-muted">{message.is_agent ? (message.is_ai ? copy('aiSupport') : message.sender_name || copy('agent')) : copy('customer')} · {formatWhen(message.created_at)}</div>
                    <div className="mt-0.5 whitespace-pre-wrap">{message.content || `[${message.message_type || copy('message')}]`}</div>
                  </div>
                ))}
              </div>
            ))}
            {!supportConversations.length && <p className="text-xs text-fg-slate-muted">{copy('noConversations')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('emailHistory')}</summary>
          <div className="mt-3 space-y-2">
            {(data.emailHistory || []).slice(0, 10).map((email) => (
              <div key={email.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{email.subject || copy('supportEmail')}</div>
                  <span className={email.status === 'sent' ? 'text-fg-emerald' : email.status === 'failed' ? 'text-fg-red' : 'text-fg-amber'}>{email.status}</span>
                </div>
                <div className="mt-1 text-fg-slate-muted">{email.kind || copy('support')} · {email.recipient} · {formatWhen(email.sent_at || email.created_at)}</div>
                {Number(email.attempts || 0) > 0 && <div className="mt-1 text-fg-slate-muted">{copy('attempts')}: {email.attempts}</div>}
                {email.last_error && <div className="mt-1 text-fg-red/80">{email.last_error}</div>}
              </div>
            ))}
            {!data.emailHistory?.length && <p className="text-xs text-fg-slate-muted">{copy('noEmailHistory')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('recentJobs')}</summary>
          <div className="mt-3 space-y-2">
            {(data.jobs || []).slice(0, 5).map((job) => (
              <div key={job.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{job.title}</div>
                  {canIssueRefunds && (
                    <span className="flex items-center gap-1.5">
                      <ResolutionActionButton busy={resolutionBusy === `job-refund-${job.id}`} onClick={() => refundJobPayment(job)}>
                        {copy('resolution.refundJobPayment', { defaultValue: 'Refund payment' })}
                      </ResolutionActionButton>
                      {job.status !== 'cancelled' && (
                        <ResolutionActionButton busy={resolutionBusy === `job-cancel-${job.id}`} onClick={() => cancelJob(job)}>
                          {copy('resolution.cancelJob', { defaultValue: 'Cancel job' })}
                        </ResolutionActionButton>
                      )}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-fg-slate-muted">{job.status} · {formatWhen(job.updated_at || job.created_at)}</div>
              </div>
            ))}
            {!data.jobs?.length && <p className="text-xs text-fg-slate-muted">{copy('noJobs')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('recentBookings')}</summary>
          <div className="mt-3 space-y-2">
            {(data.bookings || []).slice(0, 5).map((booking) => (
              <div key={booking.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{booking.service_name}</div>
                  {canIssueRefunds && ['pending', 'accepted'].includes(booking.status) && (
                    <ResolutionActionButton busy={resolutionBusy === `booking-cancel-${booking.id}`} onClick={() => cancelBooking(booking)}>
                      {copy('resolution.cancelBooking', { defaultValue: 'Cancel booking' })}
                    </ResolutionActionButton>
                  )}
                </div>
                <div className="mt-1 text-fg-slate-muted">{booking.status} · {booking.requested_date || formatWhen(booking.created_at)}</div>
              </div>
            ))}
            {!data.bookings?.length && <p className="text-xs text-fg-slate-muted">{copy('noBookings')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('ordersPayments')}</summary>
          <div className="mt-3 space-y-2">
            {[
              ...(data.payments || []).slice(0, 3).map((payment) => ({ ...payment, source: 'payment', kind: copy('payment'), detail: payment.status })),
              ...orders.slice(0, 3).map((order) => ({ ...order, kind: copy('order'), detail: order.status })),
            ].map((item, index) => (
              <div key={`${item.kind}-${item.id}-${index}`} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{item.kind} {item.id}</div>
                  {canIssueRefunds && item.source === 'payment' && item.status !== 'refunded' && (
                    <ResolutionActionButton busy={resolutionBusy === `payment-${item.id}`} onClick={() => refundPayment(item)}>
                      {copy('resolution.refund', { defaultValue: 'Refund' })}
                    </ResolutionActionButton>
                  )}
                  {canIssueRefunds && item.source === 'marketplace_order' && !['cancelled', 'refunded'].includes(item.status) && (
                    <span className="flex items-center gap-1.5">
                      <ResolutionActionButton busy={resolutionBusy === `morder-refund-${item.id}`} onClick={() => refundMarketplaceOrder(item)}>
                        {copy('resolution.refund', { defaultValue: 'Refund' })}
                      </ResolutionActionButton>
                      <ResolutionActionButton busy={resolutionBusy === `morder-cancel-${item.id}`} onClick={() => cancelMarketplaceOrder(item)}>
                        {copy('resolution.cancelOrder', { defaultValue: 'Cancel order' })}
                      </ResolutionActionButton>
                    </span>
                  )}
                  {canIssueRefunds && item.source === 'food_order' && item.refundable === true && (
                    <ResolutionActionButton busy={resolutionBusy === `foodorder-refund-${item.id}`} onClick={() => refundFoodOrder(item)}>
                      {copy('resolution.refundFoodOrder', { defaultValue: 'Refund food order' })}
                    </ResolutionActionButton>
                  )}
                </div>
                <div className="mt-1 text-fg-slate-muted">{item.detail} · {formatWhen(item.updated_at || item.created_at)}</div>
              </div>
            ))}
            {!data.payments?.length && !orders.length && <p className="text-xs text-fg-slate-muted">{copy('noOrdersPayments')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('priorAgentsNotes')}</summary>
          <div className="mt-3 space-y-2">
            {(data.priorAgents || []).map((agent) => <div key={agent.id} className="text-xs text-fg-slate">{agent.name}</div>)}
            {assignmentHistory.slice(0, 8).map((assignment) => <div key={assignment.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs"><div className="font-semibold text-fg-slate-strong">{assignment.agent_name}</div><div className="mt-1 text-fg-slate-muted">{assignment.assignment_type || copy('assignment')} · {assignment.status || copy('active')} · {formatWhen(assignment.claimed_at)}</div></div>)}
            {(data.internalNotes || []).slice(0, 4).map((note) => <div key={note.id} className="rounded-lg border border-line-amber-500/55 bg-amber-500/5 p-2 text-xs text-fg-amber-strong"><div className="font-semibold">{note.subject || copy('supportNote')}</div><div className="mt-1 whitespace-pre-wrap">{note.content}</div><div className="mt-1 text-[10px] text-fg-amber-strong/60">{note.author_name} · {formatWhen(note.created_at)}</div></div>)}
            {!data.priorAgents?.length && !assignmentHistory.length && !data.internalNotes?.length && <p className="text-xs text-fg-slate-muted">{copy('noAgentsNotes')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-emerald-500/55 bg-emerald-500/5 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-emerald-strong">{copy('oxsteedCredit')}</summary>
          <div className="mt-3 space-y-3">
            {credit.accounts.length > 0 ? credit.accounts.map((account) => (
              <div key={account.id} className="rounded-lg border border-line-emerald-500/55 bg-surf-slate-900 p-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-fg-slate-strong">{account.currencyCode || 'USD'} {copy('wallet')}</span>
                  <span className={account.status === 'active' ? 'text-fg-emerald' : 'text-fg-amber'}>{account.status}</span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                  <span className="text-fg-slate-muted">{copy('balance')} <strong className="block text-fg-slate-strong">{formatMoney(account.balanceCents, account.currencyCode)}</strong></span>
                  <span className="text-fg-slate-muted">{copy('reserved')} <strong className="block text-fg-amber-strong">{formatMoney(account.reservedCents, account.currencyCode)}</strong></span>
                  <span className="text-fg-slate-muted">{copy('spendable')} <strong className="block text-fg-emerald-strong">{formatMoney(account.availableCents, account.currencyCode)}</strong></span>
                </div>
                {canAdjustCredit && (
                  <div className="mt-2">
                    <ResolutionActionButton busy={resolutionBusy === `credit-adjust-${account.id}`} onClick={() => adjustCreditAccount(account)}>
                      {copy('resolution.creditAdjustButton', { defaultValue: 'Adjust credit' })}
                    </ResolutionActionButton>
                  </div>
                )}
              </div>
            )) : <p className="text-xs text-fg-slate-muted">{copy('noCreditAccount')}</p>}
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-fg-slate-muted">
              <span>{credit.summary?.transactionCount || 0} {copy('transactions')}</span>
              <span>{credit.summary?.activeHoldCount || 0} {copy('activeHolds')}</span>
              <span>{credit.summary?.openDisputeCount || 0} {copy('openDisputes')}</span>
            </div>
            {credit.transactions.slice(0, 6).map((transaction) => {
              const signedAmount = transaction.direction === 'debit' ? -transaction.amountCents : transaction.amountCents;
              return (
                <div key={transaction.id} className="flex items-start justify-between gap-3 rounded-lg bg-surf-slate-900 p-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-fg-slate-strong">{transaction.description || transaction.transactionType || copy('creditActivity')}</div>
                    <div className="mt-1 truncate text-fg-slate-muted">{transaction.restaurantName || copy('oxsteed')} · {transaction.status} · {formatWhen(transaction.postedAt || transaction.createdAt)}</div>
                  </div>
                  <strong className={signedAmount < 0 ? 'shrink-0 text-fg-amber-strong' : 'shrink-0 text-fg-emerald'}>{signedAmount < 0 ? '-' : '+'}{formatMoney(Math.abs(signedAmount), transaction.currencyCode)}</strong>
                </div>
              );
            })}
            {credit.disputes.slice(0, 3).map((dispute) => (
              <div key={dispute.id} className="rounded-lg border border-line-amber-500/55 bg-amber-500/5 p-2 text-xs text-fg-amber-strong">
                <div className="font-semibold">{copy('dispute')} · {dispute.status}</div>
                <div className="mt-1 text-fg-amber-strong/80">{dispute.reasonCode} · {dispute.restaurantName || copy('oxsteedCredit')}</div>
              </div>
            ))}
            {!credit.transactions.length && !credit.disputes.length && credit.accounts.length > 0 && <p className="text-xs text-fg-slate-muted">{copy('noCreditActivity')}</p>}
            <p className="text-[10px] leading-4 text-fg-slate-muted">{copy('creditDisclaimer')}</p>
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('recentAttachments')}</summary>
          <div className="mt-3 space-y-2">
            {attachments.slice(0, 8).map((item) => (
              <div key={item.id} className="rounded-lg bg-surf-slate-900 p-2 text-xs">
                {item.attachment_url && isPreviewableImage(item) && (
                  <a
                    href={item.attachment_url}
                    target="_blank"
                    rel="noreferrer"
                    className="mb-2 block overflow-hidden rounded-md border border-line-slate-700 bg-surf-slate-950"
                  >
                    <img
                      src={item.attachment_url}
                      alt={item.attachment_name || copy('attachmentPreview')}
                      loading="lazy"
                      className="max-h-32 w-full object-contain"
                    />
                  </a>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-fg-slate-strong">{item.attachment_name || copy('supportAttachment')}</div>
                  {item.attachment_url && (
                    <span className="flex items-center gap-2">
                      <a
                        href={item.attachment_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-fg-blue hover:text-fg-blue-strong hover:underline"
                      >
                        {copy('open')}
                      </a>
                      <a
                        href={item.attachment_url}
                        download={item.attachment_name || true}
                        className="text-fg-orange hover:text-fg-orange-strong hover:underline"
                      >
                        {copy('download')}
                      </a>
                    </span>
                  )}
                </div>
                <div className="mt-1 text-fg-slate-muted">{item.subject || copy('supportConversation')} · {formatWhen(item.created_at)}</div>
              </div>
            ))}
            {!attachments.length && <p className="text-xs text-fg-slate-muted">{copy('noAttachments')}</p>}
          </div>
        </details>
        <details className="rounded-xl border border-line-slate-800 bg-surf-slate-950/50 p-3">
          <summary className="cursor-pointer text-xs font-semibold text-fg-slate-strong">{copy('lifecycle')}</summary>
          <div className="mt-3 space-y-2">
            {lifecycleLoading && <p className="text-xs text-fg-slate-muted">{copy('loadingLifecycle')}</p>}
            {!lifecycleLoading && lifecycle.slice(-12).map((event) => (
              <div key={event.id} className="rounded-lg border border-line-slate-800 bg-surf-slate-900 p-2 text-xs">
                <div className="font-semibold text-fg-slate-strong">
                  {event.status_from ? `${event.status_from} → ` : ''}{event.status_to}
                </div>
                <div className="mt-1 text-fg-slate-muted">{event.changed_by_name || copy('system')} · {formatWhen(event.changed_at)}</div>
                {event.change_reason && <div className="mt-1 text-fg-slate-muted">{event.change_reason}</div>}
              </div>
            ))}
            {!lifecycleLoading && !lifecycle.length && <p className="text-xs text-fg-slate-muted">{copy('noLifecycle')}</p>}
          </div>
        </details>
      </div>
    </section>
  );
}
