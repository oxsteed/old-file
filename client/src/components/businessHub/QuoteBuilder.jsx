import React, { useState, useCallback, useId, useRef, useLayoutEffect } from 'react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Plus, Trash2, Send, FileText, Copy, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import QuoteStandards from './QuoteStandards';
import { useAuth } from '../../hooks/useAuth';
import { currentAuthEpoch } from '../../api/authSessionEpoch';
import WorkspaceRoomState from './WorkspaceRoomState';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import '../../styles/BusinessQuoteBuilder.css';

const STATUS_COLORS = { draft:'#94a3b8', sent:'#3b82f6', approved:'#10b981', declined:'#ef4444', expired:'#f59e0b', converted:'#8b5cf6' };

const quoteDisplay = (amount, t,currency) => Number.isFinite(amount)&&currency ? `${currency} ${amount.toFixed(2)}` : t('businessHub.financialAmountUnavailable');

const emptyLine = () => ({ description: '', quantity: 1, unit_price_cents: '' });

export function QuoteBuilder({ businessId, scopeKey }) {
  const { user } = useAuth();
  return user?.id ? <QuoteBuilderContent key={scopeKey || `${user.id}:${currentAuthEpoch()}:${businessId}`} businessId={businessId} scopeKey={scopeKey}/> : null;
}

function QuoteBuilderContent({ businessId, scopeKey }) {
  const { t } = useTranslation();
  const id = useId();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [view, setView] = useState('list'); // list | form
  const roomHeading = useRef(null);
  const previousView = useRef(view);
  useLayoutEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    // This is an inline page region, not a modal. Announce the changed
    // heading and bring it into view without opening a mobile keyboard.
    roomHeading.current?.focus({ preventScroll: true });
    roomHeading.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [view]);

  const [editing, setEditing] = useState(null);
  const [copied, setCopied] = useState(null);
  const [form, setForm] = useState({ client_name: '', client_email: '', title: '', line_items: [emptyLine()], tax_rate: 0, valid_until: '' });

  const readQuotes = useCallback(async () => {
    const res = await api.get(`/businesses/${businessId}/quotes`);
    if (!Array.isArray(res.data?.quotes) || res.data.quotes.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid quote list');
    return {quotes:res.data.quotes,newQuoteCurrency:res.data.newQuoteCurrency||null};
  }, [businessId]);
  const resource = useWorkspaceResource({ scopeKey: scopeKey || businessId, enabled: Boolean(businessId), read: readQuotes });
  const quotes = resource.data?.quotes || [];
  const formCurrency=editing?editing.currency_code:resource.data?.newQuoteCurrency;
  const load = resource.reload;

  const save = async () => {
    if (saving) return;
    if(!formCurrency)return setFormError(t('businessHub.financialAmountUnavailable'));
    if (!form.client_name) return setFormError(t('businessQuotes.toastClientNameRequired'));
    if (!form.title) return setFormError(t('businessHub.errTitleRequired'));
    setSaving(true); setFormError('');
    const items = form.line_items.map(l => ({ ...l, unit_price_cents: Math.round(parseFloat(l.unit_price_cents || 0) * 100) }));
    try {
      if (editing) {
        await api.put(`/businesses/${businessId}/quotes/${editing.id}`, { ...form, line_items: items });
        toast.success(t('businessQuotes.toastUpdated'));
      } else {
        await api.post(`/businesses/${businessId}/quotes`, { ...form, line_items: items,expected_currency_code:formCurrency });
        toast.success(t('businessQuotes.toastCreated'));
      }
      setView('list'); setEditing(null); resetForm(); load();
    } catch { setFormError(t('businessQuotes.toastSaveFailed')); }
    finally { setSaving(false); }
  };

  const sendQuote = async (id) => {
    try {
      const res = await api.post(`/businesses/${businessId}/quotes/${id}/send`);
      // Shown once (D-2822): copy the minted link now; it cannot be
      // read back later, only replaced through the copy-link rotation.
      if (res.data?.token) copyLink(res.data.token);
      toast.success(t('businessQuotes.toastSentLinkCopied'));
      load();
    }
    catch { toast.error(t('businessQuotes.toastSendFailed')); }
  };

  const copyFreshLink = async (id) => {
    try {
      const res = await api.post(`/businesses/${businessId}/quotes/${id}/link`);
      if (res.data?.token) {
        copyLink(res.data.token);
        setCopied(id);
        setTimeout(() => setCopied(null), 2000);
        toast.success(t('businessQuotes.toastLinkRotated'));
      }
    } catch { toast.error(t('businessQuotes.toastSendFailed')); }
  };

  const deleteQuote = async (id) => {
    if (!window.confirm(t('businessQuotes.deleteConfirm'))) return;
    try { await api.delete(`/businesses/${businessId}/quotes/${id}`); toast.success(t('businessQuotes.toastDeleted')); load(); }
    catch { toast.error(t('businessQuotes.toastDeleteFailed')); }
  };

  const copyLink = (token) => {
    const url = `${window.location.origin}/quote/${token}`;
    navigator.clipboard.writeText(url);
    setCopied(token);
    setTimeout(() => setCopied(null), 2000);
  };

  const resetForm = () => setForm({ client_name: '', client_email: '', title: '', line_items: [emptyLine()], tax_rate: 0, valid_until: '' });

  const addLine = () => setForm(f => ({ ...f, line_items: [...f.line_items, emptyLine()] }));
  const removeLine = (i) => setForm(f => ({ ...f, line_items: f.line_items.filter((_, idx) => idx !== i) }));
  const updateLine = (i, field, val) => setForm(f => {
    const items = [...f.line_items];
    items[i] = { ...items[i], [field]: val };
    return { ...f, line_items: items };
  });

  const subtotal = form.line_items.reduce((s, l) => s + ((parseFloat(l.unit_price_cents || 0)) * (l.quantity || 1)), 0);
  const tax = subtotal * (form.tax_rate || 0) / 100;
  const total = subtotal + tax;

  const closeForm = () => { setView('list'); setEditing(null); resetForm(); setFormError(''); };
  const beginEdit = q => {
    setEditing(q);
    const items = (q.line_items || []).map(l => ({ ...l, unit_price_cents: (l.unit_price_cents / 100).toFixed(2) }));
    setForm({ client_name: q.client_name, client_email: q.client_email || '', title: q.title, line_items: items.length ? items : [emptyLine()], tax_rate: q.tax_rate || 0, valid_until: q.valid_until?.split('T')[0] || '', standard_terms: q.standard_terms || '' });
    setFormError(''); setView('form');
  };

  if (view === 'form') return (
    <section className="bh-card bq-workspace" aria-labelledby={id+'-form-title'}>
      <header className="bq-heading">
        <button className="bh-btn" type="button" onClick={closeForm} disabled={saving} aria-label={t('businessQuotes.form.cancel')} data-track="ui.2ef93d209d.1">↩</button>
        <h2 id={id+'-form-title'} ref={roomHeading} tabIndex={-1}>{editing ? t('businessQuotes.form.edit') : t('businessQuotes.form.new')}</h2>
      </header>
      <fieldset className="bq-fields" disabled={saving}>
        <div className="bh-responsive-grid-2">
          {[['client_name', t('businessQuotes.form.clientName') + ' *'], ['client_email', t('businessQuotes.form.clientEmail')], ['title', t('businessQuotes.form.quoteTitle') + ' *'], ['valid_until', t('businessQuotes.form.validUntil')]].map(([k, l]) => (
            <label className="bh-field" key={k} htmlFor={id+'-'+k}>
              <span>{l}</span>
              <input id={id+'-'+k} type={k === 'valid_until' ? 'date' : k === 'client_email' ? 'email' : 'text'} value={form[k]} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
            </label>
          ))}
        </div>
        <QuoteStandards businessId={businessId} form={form} setForm={setForm}/>
        <h3>{t('businessQuotes.form.lineItems')}</h3>
        <div className="bq-lines">
          {form.line_items.map((line, i) => (
            <div key={i} className="bq-line">
              <label className="bh-field"><span>{t('businessQuotes.form.lineItemDesc')}</span><input value={line.description} onChange={e => updateLine(i, 'description', e.target.value)} placeholder={t('businessQuotes.form.lineItemDesc')} /></label>
              <label className="bh-field"><span>{t('businessQuotes.form.lineItemQty')}</span><input type="number" min="1" value={line.quantity} onChange={e => updateLine(i, 'quantity', parseInt(e.target.value) || 1)} /></label>
              <label className="bh-field"><span>{t('businessQuotes.form.lineItemUnitPrice').replace(/\s*\$$/,'')}{formCurrency? ` [${formCurrency}]`:''}</span><input type="number" step="0.01" value={line.unit_price_cents} onChange={e => updateLine(i, 'unit_price_cents', e.target.value)} /></label>
              <button type="button" className="bh-btn danger" onClick={() => removeLine(i)} disabled={form.line_items.length === 1} aria-label={t('common.delete')+' '+(i+1)} data-track="ui.2ef93d209d.2"><Trash2 size={16} /></button>
            </div>
          ))}
        </div>
        <button type="button" className="bh-btn" onClick={addLine} data-track="ui.2ef93d209d.3"><Plus size={16} /> {t('businessQuotes.form.addLine')}</button>
        <div className="bq-totals">
          <div>{t('businessQuotes.subtotal')}: {quoteDisplay(subtotal, t,formCurrency)}</div>
          <label className="bh-field bq-tax"><span>{t('businessQuotes.form.taxRate')}</span><input type="number" min="0" max="50" step="0.5" value={form.tax_rate} onChange={e => setForm(f => ({ ...f, tax_rate: parseFloat(e.target.value) || 0 }))} /></label>
          <strong>{t('businessQuotes.total')}: {quoteDisplay(total, t,formCurrency)}</strong>
        </div>
        {formError && <p role="alert" className="bh-error">{formError}</p>}
        <div className="bh-modal-actions">
          <button type="button" className="bh-btn" onClick={closeForm} data-track="ui.2ef93d209d.4">{t('businessQuotes.form.cancel')}</button>
          <button type="button" className="bh-btn primary" onClick={save} disabled={saving||!formCurrency} data-track="ui.2ef93d209d.5">{editing ? t('businessQuotes.form.saveChanges') : t('businessQuotes.form.createQuote')}</button>
        </div>
      </fieldset>
    </section>
  );

  return (
    <section className="bh-card bq-workspace">
      <header className="bq-heading">
        <div><h2 ref={roomHeading} tabIndex={-1}>{t('businessQuotes.title')}</h2><p>{t('businessQuotes.emptyBody')}</p></div>
        <button type="button" className="bh-btn primary" onClick={() => { setFormError(''); setView('form'); }} data-track="ui.2ef93d209d.6"><Plus size={16} /> {t('businessQuotes.form.new')}</button>
      </header>
      <WorkspaceRoomState resource={resource} loadingLabel={t('businessQuotes.loading')}>
        {quotes.length === 0 ? <div className="bh-empty"><FileText size={32} aria-hidden="true" /><p>{t('businessQuotes.emptyTitle')}</p><p>{t('businessQuotes.emptyBody')}</p></div> :
          <div className="bq-list">
            {quotes.map(q => <article key={q.id} className="bq-row">
              <div className="bq-row-details">
                <div className="bq-row-heading"><strong>{q.title}</strong><span className="bq-status" data-status={q.status}>{t(`businessQuotes.status.${q.status}`, { defaultValue: q.status })}</span></div>
                <p>{q.client_name} {q.client_email && `· ${q.client_email}`}</p>
              </div>
              <strong className="bq-amount">{quoteDisplay(q.total_cents == null || q.total_cents === '' ? NaN : q.total_cents / 100, t,q.currency_code)}</strong>
              <div className="bq-actions">
                {q.status === 'draft' && <button type="button" className="bh-btn" onClick={() => sendQuote(q.id)} aria-label={t('businessQuotes.actions.send')} title={t('businessQuotes.actions.send')} data-track="ui.2ef93d209d.7"><Send size={16} /></button>}
                {q.status !== 'draft' && q.tokenOnFile && <button type="button" className="bh-btn" onClick={() => copyFreshLink(q.id)} title={t('businessQuotes.actions.copyLink')} aria-label={t('businessQuotes.actions.copyLink')} data-track="ui.2ef93d209d.8">{copied === q.id ? <Check size={16} /> : <Copy size={16} />}</button>}
                {q.status === 'draft' && <button type="button" className="bh-btn" onClick={() => beginEdit(q)} aria-label={t('businessQuotes.form.edit')} title={t('businessQuotes.form.edit')} data-track="ui.2ef93d209d.9"><FileText size={16} /></button>}
                <button type="button" className="bh-btn danger" onClick={() => deleteQuote(q.id)} aria-label={t('common.delete')} data-track="ui.2ef93d209d.10"><Trash2 size={16} /></button>
              </div>
            </article>)}
          </div>}
      </WorkspaceRoomState>
    </section>
  );
}
