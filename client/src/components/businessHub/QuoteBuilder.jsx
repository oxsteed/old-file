import { copyOrSelect } from '../../utils/copyOrSelect.mjs';
import React, { useState, useCallback, useId, useRef, useLayoutEffect, useEffect } from 'react';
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

export function QuoteBuilder({ businessId, scopeKey, canWrite = true, canSend = true, canReadInvoice = true }) {
  const { user } = useAuth();
  return user?.id ? <QuoteBuilderContent key={scopeKey || `${user.id}:${currentAuthEpoch()}:${businessId}`} businessId={businessId} scopeKey={scopeKey} canWrite={canWrite} canSend={canSend} canReadInvoice={canReadInvoice}/> : null;
}

function QuoteBuilderContent({ businessId, scopeKey, canWrite, canSend, canReadInvoice }) {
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
  const [offset, setOffset] = useState(0);
  const [searchInput,setSearchInput] = useState('');
  const [search,setSearch] = useState('');
  const [openingInvoice,setOpeningInvoice] = useState(null);
  const [invoice,setInvoice] = useState(null);
  const invoiceGeneration = useRef(0);
  const [converting,setConverting] = useState(null);
  const convertingRef = useRef(false);
  useEffect(() => () => { invoiceGeneration.current += 1; }, []);
  const PAGE_SIZE = 20;
  const [copied, setCopied] = useState(null);
  const [form, setForm] = useState({ client_name: '', client_email: '', title: '', line_items: [emptyLine()], tax_rate: 0, valid_until: '' });

  const readQuotes = useCallback(async () => {
    const res = await api.get(`/businesses/${businessId}/quotes`, {params:{limit:PAGE_SIZE,offset,search:search||undefined}});
    if (!Array.isArray(res.data?.quotes) || res.data.quotes.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid quote list');
    const total = Number(res.data.total);
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid quote count');
    return {quotes:res.data.quotes,total,newQuoteCurrency:res.data.newQuoteCurrency||null};
  }, [businessId, offset, search]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey || businessId,offset,search]), enabled: Boolean(businessId), read: readQuotes });
  const quotes = resource.data?.quotes || [];
  const totalQuotes = resource.data?.total ?? 0;
  useEffect(() => {
    if (resource.status === 'ready' && offset > 0 && quotes.length === 0) setOffset(Math.max(0, Math.floor((totalQuotes-1)/PAGE_SIZE)*PAGE_SIZE));
  }, [resource.status,offset,quotes.length,totalQuotes]);

  const formCurrency=editing?editing.currency_code:resource.data?.newQuoteCurrency;
  const load = resource.reload;

  const save = async () => {
    if (!canWrite || saving) return;
    if(!formCurrency)return setFormError(t('businessHub.financialAmountUnavailable'));
    if (!form.client_name) return setFormError(t('businessQuotes.toastClientNameRequired'));
    if (!form.title) return setFormError(t('businessHub.errTitleRequired'));
    setSaving(true); setFormError('');
    const items = form.line_items.map(l => ({ ...l, unit_price_cents: Math.round(parseFloat(l.unit_price_cents || 0) * 100) }));
    try {
      if (editing) {
        await api.put(`/businesses/${businessId}/quotes/${editing.id}`, { ...form, valid_until:form.valid_until||null,line_items: items, expected_updated_at:editing.updated_at });
        toast.success(t('businessQuotes.toastUpdated'));
      } else {
        await api.post(`/businesses/${businessId}/quotes`, { ...form, valid_until:form.valid_until||null,line_items: items,expected_currency_code:formCurrency });
        toast.success(t('businessQuotes.toastCreated'));
      }
      setView('list'); setEditing(null); resetForm(); load();
    } catch { setFormError(t('businessQuotes.toastSaveFailed')); }
    finally { setSaving(false); }
  };

  const sendQuote = async (id) => {
    if (!canSend) return;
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
    if (!canSend) return;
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
    if (!canWrite || !window.confirm(t('businessQuotes.deleteConfirm'))) return;
    try { await api.delete(`/businesses/${businessId}/quotes/${id}`); toast.success(t('businessQuotes.toastDeleted')); load(); }
    catch { toast.error(t('businessQuotes.toastDeleteFailed')); }
  };

  const openInvoice = async (invoiceId) => {
    if (!canReadInvoice || !invoiceId) return;
    const generation = ++invoiceGeneration.current;
    setOpeningInvoice(invoiceId);
    setInvoice(null);
    try {
      const {data} = await api.get(`/businesses/${businessId}/invoices/${invoiceId}`);
      const inv = data?.invoice;
      if (!inv || String(inv.id)!==String(invoiceId) || String(inv.business_id)!==String(businessId)) throw Error('Unexpected invoice');
      if (generation===invoiceGeneration.current) setInvoice(inv);
    } catch {
      if (generation===invoiceGeneration.current) toast.error(t('publicInvoice.loadUnavailable'));
    } finally {
      if (generation===invoiceGeneration.current) setOpeningInvoice(null);
    }
  };
  const convertQuote = async (q) => {
    if (!canWrite || convertingRef.current) return;
    convertingRef.current=true; setConverting(q.id);
    try {
      const {data} = await api.post(`/businesses/${businessId}/quotes/${q.id}/convert`);
      if (!data?.id) throw Error('Missing invoice');
      toast.success(t('businessQuotes.status.converted'));
      load();
      if (canReadInvoice) await openInvoice(data.id);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('businessQuotes.toastConvertFailed'));
    } finally { convertingRef.current=false; setConverting(null); }
  };
  const copyLink = async (token) => {
    const url = `${window.location.origin}/quote/${token}`;
    if (!await copyOrSelect(url,{fallback:value=>window.prompt(t("delivery.tracking.customer.copyFailed"),value)})) return;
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

  if (view === 'form' && canWrite) return (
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
        {canWrite && <button type="button" className="bh-btn primary" onClick={() => { setFormError(''); setView('form'); }} data-track="ui.2ef93d209d.6"><Plus size={16} /> {t('businessQuotes.form.new')}</button>}
      </header>
      <form onSubmit={e=>{e.preventDefault();setOffset(0);setSearch(searchInput.trim());}} className="bh-field" data-track-private>
        <label htmlFor={id+'-search'}>{t('common.search')}</label>
        <input id={id+'-search'} type="search" value={searchInput} onChange={e=>setSearchInput(e.target.value)} maxLength={200}/>
        <button type="submit" className="bh-btn" data-track-private>{t('common.search')}</button>
      </form>
      {invoice && canReadInvoice && <section className="bh-card" aria-label={t('publicInvoice.invoiceDetails')}>
        <header className="bq-heading"><h3>{t('publicInvoice.invoice')} {invoice.invoice_number}</h3>
          <button type="button" className="bh-btn" onClick={()=>{invoiceGeneration.current++;setInvoice(null);}} data-track-private>{t('common.close')}</button></header>
        <p>{invoice.client_name}</p><p>{t('businessQuotes.total')}: {quoteDisplay(invoice.total==null||invoice.total===''?NaN:Number(invoice.total),t,invoice.currency_code)}</p>
        <p>{invoice.status}</p>
        <ul>{(invoice.line_items||[]).map((line,index)=><li key={index}>{line.description} × {line.quantity}</li>)}</ul>
        <a href={`/business/${businessId}/workspace/invoices`} data-track-private>{t('businessHub.invoicesSection')}</a>
      </section>}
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
                {canSend && q.status === 'draft' && <button type="button" className="bh-btn" onClick={() => sendQuote(q.id)} aria-label={t('businessQuotes.actions.send')} title={t('businessQuotes.actions.send')} data-track="ui.2ef93d209d.7"><Send size={16} /></button>}
                {canSend && q.status !== 'draft' && q.tokenOnFile && <button type="button" className="bh-btn" onClick={() => copyFreshLink(q.id)} title={t('businessQuotes.actions.copyLink')} aria-label={t('businessQuotes.actions.copyLink')} data-track="ui.2ef93d209d.8">{copied === q.id ? <Check size={16} /> : <Copy size={16} />}</button>}
                {canWrite && q.status === 'draft' && <button type="button" className="bh-btn" onClick={() => beginEdit(q)} aria-label={t('businessQuotes.form.edit')} title={t('businessQuotes.form.edit')} data-track="ui.2ef93d209d.9"><FileText size={16} /></button>}
                {canWrite && q.status === 'draft' && <button type="button" className="bh-btn danger" onClick={() => deleteQuote(q.id)} aria-label={t('common.delete')} data-track="ui.2ef93d209d.10"><Trash2 size={16} /></button>}
                {canWrite && q.status === 'approved' && <button type="button" className="bh-btn" disabled={converting!=null} onClick={()=>convertQuote(q)} data-track-private>{t('businessQuotes.actions.convertToInvoice')}</button>}
                {canReadInvoice && q.status === 'converted' && q.invoice_id && <button type="button" className="bh-btn" disabled={openingInvoice!=null} onClick={()=>openInvoice(q.invoice_id)} data-track-private>{t('publicInvoice.invoiceDetails')}</button>}
              </div>
            </article>)}
          </div>}
        <p role="status">{t('businessQuotes.totalQuotes',{count:totalQuotes})}</p>
        {offset>0 && <button type="button" className="bh-btn" onClick={()=>setOffset(v=>Math.max(0,v-PAGE_SIZE))} data-track="ui.2ef93d209d.17">{t('reviewW11Learn.previousPage')}</button>}
        {offset+PAGE_SIZE<totalQuotes && <button type="button" className="bh-btn" onClick={()=>setOffset(v=>v+PAGE_SIZE)} data-track="ui.2ef93d209d.18">{t('common.next')}</button>}
      </WorkspaceRoomState>
    </section>
  );
}
