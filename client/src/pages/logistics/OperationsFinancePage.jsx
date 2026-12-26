import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import { useAuth } from '../../context/AuthContext';
import {
  createQuote, publishQuote, listStaffQuotes, listLogisticsReconciliation,
  resolveLogisticsReconciliation, listLogisticsExceptions, resolveLogisticsException,
  recordPlacementApproval, adminUpdateCampaignStatus,
} from '../../api/logistics';
import UnsavedChangesGuard from '../../components/logistics/UnsavedChangesGuard';
import { formatUsdMinor, parseMajorUsd, positiveId } from './logisticsFinanceDisplay';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsOperations.css';
import '../../styles/logistics/LogisticsOperatorWorkspace.css';

const emptyRead = { phase: 'idle', rows: [] };
const initialForm = { type: 'purchase_order', id: '', description: '', amount: '', deposit: '30', depositDate: '', finalDate: '', terms: '' };

export default function OperationsFinancePage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  // Server resolves platform admin roles before stored logistics_role.
  // App's LogisticsOperatorGuard still enforces the internal route.
  const staff = ['admin', 'super_admin'].includes(user?.role) || user?.logistics_role === 'logistics_coordinator';
  return <PageShell><LogisticsLayout className="logistics-experience logistics-operator lx-operator-workspace" title={t('logistics.staff.title')}>
    {!staff ? <p role="alert">{t('logistics.operations.internalOnly.body')}</p> : <FinanceWorkspace key={user?.id} user={user}/>}
  </LogisticsLayout></PageShell>;
}

function FinanceWorkspace({ user }) {
  const { t, i18n } = useTranslation();
  const label = key => t(`logistics.staff.${key}`);
  const [form, setForm] = useState(initialForm);
  const [reconciliation, setReconciliation] = useState(emptyRead);
  const [exceptions, setExceptions] = useState(emptyRead);
  const [quoteRead, setQuoteRead] = useState(emptyRead);
  const [campaign, setCampaign] = useState('');
  const [deadline, setDeadline] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const writeLock = useRef(false);
  const reads = useRef({ reconciliation: 0, exceptions: 0, quotes: 0 });

  const scope = `${form.type}:${form.id}`;
  const validSubject = positiveId(form.id);
  const subject = () => ({ subject_type: form.type, purchase_order_id: form.type === 'purchase_order' ? Number(form.id) : undefined, participant_id: form.type === 'pooled_participant' ? Number(form.id) : undefined });
  const apiError = e => t(`logistics.errors.${e?.response?.data?.code}`, { defaultValue: t('logistics.checkout.errors.generic') });

  async function read(key, setter, getter, field, selectedScope) {
    const seq = ++reads.current[key];
    setter({ phase: 'loading', rows: [], scope: selectedScope });
    try {
      const result = await getter();
      const rows = result?.data?.[field];
      if (!Array.isArray(rows)) throw new Error('Invalid response');
      if (seq === reads.current[key]) setter({ phase: 'ready', rows, scope: selectedScope });
    } catch {
      if (seq === reads.current[key]) setter({ phase: 'error', rows: [], scope: selectedScope });
    }
  }
  const loadReconciliation = () => read('reconciliation', setReconciliation, listLogisticsReconciliation, 'items');
  const loadExceptions = () => read('exceptions', setExceptions, listLogisticsExceptions, 'items');
  const fetchQuotes = () => validSubject && read('quotes', setQuoteRead, () => listStaffQuotes(subject()), 'quotes', scope);
  useEffect(() => {
    loadReconciliation(); loadExceptions();
    return () => { for (const key of Object.keys(reads.current)) reads.current[key] += 1; };
  }, []);

  async function action(work, after) {
    if (writeLock.current) return;
    writeLock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await work();
      setNotice(label('actionRecorded'));
      // A failed reload is a read error, not a failed or unrecorded mutation.
      await after?.();
    } catch (e) {
      setError(apiError(e));
    } finally {
      writeLock.current = false; setBusy(false);
    }
  }

  const update = (key, value) => {
    if (key === 'type' || key === 'id') {
      reads.current.quotes += 1;
      setQuoteRead(emptyRead);
    }
    setForm(previous => ({ ...previous, [key]: value }));
    setDirty(true);
  };
  const amount = parseMajorUsd(form.amount);
  const validAmount = amount !== null && amount > 0n && amount <= BigInt(Number.MAX_SAFE_INTEGER);
  const percentage = Number(form.deposit);
  const validQuote = validSubject && validAmount && form.description.trim() && form.terms.trim()
    && Number.isFinite(percentage) && percentage >= 1 && percentage <= 100 && form.depositDate && form.finalDate;
  const save = e => {
    e.preventDefault();
    if (!validQuote) return;
    action(() => createQuote({
      ...subject(), line_items: [{ label: form.description, amount_cents: Number(amount) }],
      deposit_pct: percentage / 100, deposit_due_at: form.depositDate, final_due_at: form.finalDate, cancellation_terms: form.terms,
    }), async () => { setDirty(false); await fetchQuotes(); });
  };
  const fields = [['description', 'description', 'text'], ['amount', 'amount', 'number'], ['deposit', 'depositPercent', 'number'], ['depositDate', 'deadline', 'datetime-local'], ['finalDate', 'finalDeadline', 'datetime-local']];
  const quotes = quoteRead.scope === scope && quoteRead.phase === 'ready' ? quoteRead.rows : [];
  return <div className="lx-ops lx-operator-finance">
    <UnsavedChangesGuard when={dirty && !busy}/>
    <nav className="lx-operator-routes" aria-label={t('logistics.operations.routesLabel')}>
      <a className="lx-action-secondary" href="#quote-editor">{label('quoteEditor')}</a>
      <a className="lx-action-secondary" href="#placement">{label('placement')}</a>
      <a className="lx-action-secondary" href="#review-queues">{label('queues')}</a>
      {['admin', 'super_admin'].includes(user?.role) && <Link className="lx-action-secondary" to="/admin/logistics/refunds">{t('logistics.refunds.openReviewPage')}</Link>}
    </nav>
    {error && <div role="alert" className="lx-data-error-banner">{error}</div>}
    {notice && <p role="status" className="lx-operator-notice">{notice}</p>}
    <section className="lx-card" id="quote-editor">
      <h2 className="lx-section-title">{label('quoteEditor')}</h2>
      <form onSubmit={save} className="lx-ops-form">
        <fieldset disabled={busy} className="lx-operator-fields">
          <label>{label('subject')}<select value={form.type} onChange={e => update('type', e.target.value)}><option value="purchase_order">{label('order')}</option><option value="pooled_participant">{label('participant')}</option></select></label>
          <label>{label('id')}<input required type="number" min="1" step="1" value={form.id} onChange={e => update('id', e.target.value)}/></label>
          {fields.map(([key, name, type]) => <label key={key}>{label(name)}<input required type={type} min={key === 'deposit' ? 1 : key === 'amount' ? 0.01 : undefined} max={key === 'deposit' ? 100 : undefined} step={type === 'number' ? '.01' : undefined} value={form[key]} onChange={e => update(key, e.target.value)}/></label>)}
          <label className="lx-ops-wide">{t('logistics.checkout.sections.terms')}<textarea required value={form.terms} onChange={e => update('terms', e.target.value)}/></label>
          <div className="lx-btn-row lx-ops-wide">
            <button disabled={!validQuote || busy} className="lx-btn-primary">{label('save')}</button>
            <button type="button" disabled={busy || !validSubject || quoteRead.phase === 'loading'} className="lx-btn-secondary" onClick={fetchQuotes}>{label('refresh')}</button>
          </div>
        </fieldset>
      </form>
      {quoteRead.phase !== 'idle' && quoteRead.scope === scope && <div className="lx-operator-quote-history">
        <h3>{label('quoteHistory')}</h3>
        <ReadState result={quoteRead} label={label} retry={fetchQuotes} busy={busy}/>
        {quotes.map(q => <article className="lx-ops-row lx-operator-record" key={q.id}>
          <div><strong>{q.reference || `#${q.id}`}</strong><p>{t('logistics.checkout.quote.version', { version: q.version })}</p></div>
          <strong className="lx-operator-amount">{q.currency === 'USD' ? formatUsdMinor(q.total_cents, i18n.language) : '—'}</strong>
          <span className="lx-operator-status" data-status={q.status}>{t(`logistics.status.${q.status}`, { defaultValue: q.status || '—' })}</span>
          {q.status === 'draft' && positiveId(q.id) && <button type="button" disabled={busy} className="lx-btn-primary" onClick={() => action(() => publishQuote(q.id), fetchQuotes)}>{label('publish')}</button>}
        </article>)}
      </div>}
    </section>
    <section className="lx-card" id="placement">
      <h2 className="lx-section-title">{label('placement')}</h2>
      <form className="lx-ops-form" onSubmit={e => { e.preventDefault(); if (positiveId(campaign) && notes.trim()) action(() => recordPlacementApproval(campaign, notes)); }}>
        <fieldset disabled={busy} className="lx-operator-fields">
          <label>{label('campaign')}<input required min="1" step="1" type="number" value={campaign} onChange={e => {setCampaign(e.target.value); setNotes(''); setDeadline('');}}/></label>
          <label>{label('notes')}<input required value={notes} onChange={e => setNotes(e.target.value)}/></label>
          <label>{label('deadline')}<input type="datetime-local" value={deadline} onChange={e => setDeadline(e.target.value)}/></label>
          <div className="lx-btn-row lx-ops-wide">
            <button disabled={busy || !positiveId(campaign) || !notes.trim()} className="lx-btn-primary">{label('placement')}</button>
            <button type="button" disabled={busy || !positiveId(campaign) || !deadline} className="lx-btn-secondary" onClick={() => action(() => adminUpdateCampaignStatus(campaign, { status: 'deposit_phase', deposit_deadline: deadline, notes }))}>{label('openDeposit')}</button>
          </div>
        </fieldset>
      </form>
    </section>
    <section className="lx-card" id="review-queues">
      <h2 className="lx-section-title">{label('queues')}</h2>
      <p className="lx-t-muted">{label('reviewHint')}</p>
      <Queue result={reconciliation} name={label('reconciliation')} reload={loadReconciliation} busy={busy} label={label}
        onResolve={(item, note) => action(() => resolveLogisticsReconciliation(item.id, 'resolved', note), loadReconciliation)}
        actionable={item => ['pending', 'claimed'].includes(item.status)}/>
      <Queue result={exceptions} name={label('exceptions')} reload={loadExceptions} busy={busy} label={label}
        onResolve={(item,note) => action(() => resolveLogisticsException(item.id, note), loadExceptions)}
        actionable={item => item.status === 'open'}/>
    </section>
  </div>;
}

function ReadState({ result, label, retry, busy }) {
  const { t } = useTranslation();
  if (result.phase === 'idle' || result.phase === 'loading') return <p role="status">{t('logistics.orders.loading')}</p>;
  if (result.phase === 'error') return <div className="lx-data-error-banner" role="alert">
    <p>{t('logistics.workspace.dataError.body')}</p><button type="button" disabled={busy} className="lx-btn-secondary" onClick={retry}>{t('logistics.workspace.dataError.retry')}</button>
  </div>;
  return <p role="status">{t('logistics.staff.loadedRecords', {count: result.rows.length})}</p>;
}

function Queue({ result, name, reload, busy, label, onResolve, actionable }) {
  return <section className="lx-operator-queue" aria-label={name}>
    <div className="lx-section-header"><h3>{name}</h3><button type="button" disabled={busy || result.phase === 'loading'} className="lx-btn-secondary" onClick={reload}>{label('refresh')}</button></div>
    <ReadState result={result} label={label} retry={reload} busy={busy}/>
    {result.phase === 'ready' && result.rows.map(item => <ReviewItem key={item.id} item={item} busy={busy} label={label}
      actionable={actionable(item) && positiveId(item.id)} onResolve={note => onResolve(item,note)}/>)}
  </section>;
}

function ReviewItem({ item, busy, label, onResolve, actionable }) {
  const [note, setNote] = useState('');
  const { t } = useTranslation();
  return <article className="lx-operator-record lx-operator-review">
    <div className="lx-section-header"><h4>{item.reference || `#${item.id}`}</h4>
      <span className="lx-operator-status" data-status={item.status}>{t(`logistics.status.${item.status}`, {defaultValue:item.status || '—'})}</span></div>
    <p>{item.reason || item.exception_type} {item.title}</p>
    {actionable && <form className="lx-ops-review" onSubmit={e => { e.preventDefault(); if (note.trim()) onResolve(note); }}>
      <label>{label('notes')}<textarea required disabled={busy} value={note} onChange={e => setNote(e.target.value)}/></label>
      <button disabled={busy || !note.trim()} className="lx-btn-secondary">{label('resolve')}</button>
    </form>}
  </article>;
}
