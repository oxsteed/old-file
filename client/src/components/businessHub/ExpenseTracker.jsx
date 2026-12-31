import React, { useState, useEffect, useRef } from 'react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Plus, Trash2, Edit2, TrendingDown, DollarSign } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import QuickReceiptSnap from '../quick/QuickReceiptSnap';
import './ExpenseTracker.css';

const CATEGORIES = ['materials','labor','vehicle','software','marketing','equipment','utilities','other'];
const CAT_COLORS = { materials:'#f97316', labor:'#8b5cf6', vehicle:'#06b6d4', software:'#10b981', marketing:'#f59e0b', equipment:'#ef4444', utilities:'#6366f1', other:'#94a3b8' };

export function ExpenseTracker({ businessId }) {
  const { t } = useTranslation();
  const createKey=useRef(null);
  const [expenses, setExpenses] = useState([]);
  const [summary, setSummary] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [filter, setFilter] = useState({ category: '', from: '', to: '' });
  const [form, setForm] = useState({ category: 'materials', description: '', amount_cents: '', expense_date: new Date().toISOString().split('T')[0], notes: '' });

  useEffect(() => { load(); }, [businessId, filter]);
  // Groups 5-6 item 234: business-defined categories (server maps to a base category).
  const [customCats, setCustomCats] = useState([]);
  useEffect(() => {
    let live = true;
    api.get(`/businesses/${businessId}/owner/expense-categories`).then(r => { if (live) setCustomCats((r.data.categories || []).filter(c => !c.is_archived)); }).catch(() => { if (live) setCustomCats([]); });
    return () => { live = false; };
  }, [businessId]);

  const load = async () => {
    setLoading(true);
    try {
      const params = {};
      if (filter.category) params.category = filter.category;
      if (filter.from) params.from = filter.from;
      if (filter.to) params.to = filter.to;
      const res = await api.get(`/businesses/${businessId}/expenses`, { params });
      setExpenses(res.data.expenses || []);
      setSummary(res.data.summary || []);
      setTotal(res.data.total || 0);
    } catch { toast.error(t('businessHub.expenseTracker.loadFailed')); }
    finally { setLoading(false); }
  };

  const save = async () => {
    if (!form.amount_cents || !form.expense_date) return toast.error(t('businessHub.expenseTracker.requiredFields'));
    try {
      const payload = { ...form, amount_cents: Math.round(parseFloat(form.amount_cents) * 100) };
      // BO-B4: an edit (or create) above the approval threshold comes
      // back pending; say so instead of a plain saved toast.
      const res = editing
        ? await api.put(`/businesses/${businessId}/expenses/${editing.id}`, payload)
        : await api.post(`/businesses/${businessId}/expenses`, payload,{headers:{'Idempotency-Key':createKey.current ||= crypto.randomUUID()}});
      if (res.data?.approval_status === 'pending') {
        toast.success(t('businessHub.expenseTracker.savedPendingApproval'));
      } else {
        toast.success(t(editing ? 'businessHub.expenseTracker.updated' : 'businessHub.expenseTracker.added'));
      }
      createKey.current=null;setShowForm(false); setEditing(null);
      setForm({ category: 'materials', description: '', amount_cents: '', expense_date: new Date().toISOString().split('T')[0], notes: '' });
      load();
    } catch { toast.error(t('businessHub.expenseTracker.saveFailed')); }
  };

  const remove = async (id) => {
    if (!window.confirm(t('businessHub.expenseTracker.confirmDelete'))) return;
    try { await api.delete(`/businesses/${businessId}/expenses/${id}`); toast.success(t('businessHub.expenseTracker.deleted')); load(); }
    catch { toast.error(t('businessHub.expenseTracker.deleteFailed')); }
  };

  const startEdit = (exp) => {
    setEditing(exp);
    setForm({ category: exp.category, custom_category_id: exp.custom_category_id || null, description: exp.description || '', amount_cents: (exp.amount_cents / 100).toFixed(2), expense_date: exp.expense_date?.split('T')[0] || '', notes: exp.notes || '' });
    setShowForm(true);
  };

  // D-2159 (G5R-B6): the summary is approved-only server-side; the total
  // card sums that, not the listed rows of every approval status.
  const currencies = [...new Set(summary.map(s=>s.currency_code))];
  const fmt=(cents,code)=>code?new Intl.NumberFormat(undefined,{style:'currency',currency:code}).format(Number(cents)/100):'—';

  return (
    <div style={{ padding: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 600 }}>{t('businessHub.expenseTracker.title')}</h3>
          <p style={{ margin: '0.25rem 0 0', color: 'var(--muted-text)', fontSize: '0.875rem' }}>{t('businessHub.expenseTracker.description')}</p>
        </div>
        <button onClick={() => { createKey.current=null;setEditing(null); setShowForm(true); }} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', padding: '0.6rem 1.2rem', cursor: 'pointer', fontWeight: 600 }} data-track="ui.11e6afec73.1">
          <Plus size={16} /> {t('businessHub.expenseTracker.addExpense')}
        </button>
      </div>

      <p className="expense-approved-only-note">{t('businessHub.expenseTracker.approvedOnlyNote')}</p>
      {/* Summary cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--muted-text)', fontSize: '0.75rem', marginBottom: '0.25rem' }}><TrendingDown size={14} /> {t('businessHub.expenseTracker.total')}</div>
          <div style={{ fontSize: '1.5rem', fontWeight: 700, color: '#ef4444' }}>{currencies.map(code=>fmt(summary.filter(s=>s.currency_code===code).reduce((sum,s)=>sum+Number(s.total_cents),0),code)).join(' · ')||'—'}</div>
        </div>
        {summary.map(s => (
          <div key={s.category+String(s.currency_code)} style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1rem' }}>
            <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)', marginBottom: '0.25rem', textTransform: 'capitalize' }}>{t(`businessHub.expenseTracker.categories.${s.category}`, { defaultValue: s.category })}</div>
            <div style={{ fontSize: '1.1rem', fontWeight: 700, color: CAT_COLORS[s.category] || '#94a3b8' }}>{fmt(s.total_cents,s.currency_code)}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap' }}>
        <select value={filter.category} onChange={e => setFilter(f => ({ ...f, category: e.target.value }))} style={{ padding: '0.5rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)' }}>
          <option value="">{t('businessHub.expenseTracker.allCategories')}</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{t(`businessHub.expenseTracker.categories.${c}`, { defaultValue: c })}</option>)}
        </select>
        <input type="date" value={filter.from} onChange={e => setFilter(f => ({ ...f, from: e.target.value }))} style={{ padding: '0.5rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)' }} aria-label={t('businessHub.expenseTracker.from')} />
        <input type="date" value={filter.to} onChange={e => setFilter(f => ({ ...f, to: e.target.value }))} style={{ padding: '0.5rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)' }} aria-label={t('businessHub.expenseTracker.to')} />
      </div>

      {/* Form */}
      {showForm && (
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1.5rem', marginBottom: '1.5rem' }}>
          <h4 style={{ margin: '0 0 1rem' }}>{editing ? t('businessHub.expenseTracker.edit') : t('businessHub.expenseTracker.add')} {t('businessHub.expenseTracker.expense')}</h4>
          {!editing && (
            <QuickReceiptSnap onResult={({ vendor, amount, date }) => setForm((f) => ({
              ...f,
              description: f.description || vendor,
              amount_cents: amount != null ? String(amount) : f.amount_cents,
              expense_date: date || f.expense_date,
            }))} />
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.expenseTracker.categoryRequired')}</label>
              <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)' }}>
                {CATEGORIES.map(c => <option key={c} value={c}>{t(`businessHub.expenseTracker.categories.${c}`, { defaultValue: c })}</option>)}
              </select>
              {customCats.length > 0 && (
                <label className="expense-custom-category">{t('bizG56.finance.customCategory')}
                  <select value={form.custom_category_id || ''} onChange={e => { const c = customCats.find(x => String(x.id) === e.target.value); setForm(f => ({ ...f, custom_category_id: c ? c.id : null, category: c ? c.base_category : f.category })); }}>
                    <option value="">—</option>
                    {customCats.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.expenseTracker.amountRequired')}</label>
              <input type="number" step="0.01" value={form.amount_cents} onChange={e => setForm(f => ({ ...f, amount_cents: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} placeholder={t('businessHub.expenseTracker.amountPlaceholder')} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.expenseTracker.dateRequired')}</label>
              <input type="date" value={form.expense_date} onChange={e => setForm(f => ({ ...f, expense_date: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.expenseTracker.descriptionLabel')}</label>
              <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} placeholder={t('businessHub.expenseTracker.descriptionPlaceholder')} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.expenseTracker.notes')}</label>
              <textarea value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', resize: 'vertical', boxSizing: 'border-box' }} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
            <button onClick={() => { setShowForm(false); setEditing(null); }} style={{ padding: '0.6rem 1.2rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'transparent', color: 'var(--app-text)', cursor: 'pointer' }} data-track="ui.11e6afec73.2">{t('common.cancel')}</button>
            <button onClick={save} style={{ padding: '0.6rem 1.2rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: 600 }} data-track="ui.11e6afec73.3">{t('businessHub.expenseTracker.save')}</button>
          </div>
        </div>
      )}

      {/* List */}
      {loading ? <p style={{ color: 'var(--muted-text)' }}>{t('common.loading')}</p> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {expenses.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted-text)' }}>
              <DollarSign size={48} style={{ opacity: 0.3, marginBottom: '1rem' }} />
              <p>{t('businessHub.expenseTracker.empty')}</p>
            </div>
          ) : expenses.map(exp => (
            <div key={exp.id} style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.75rem 1rem' }}>
              <div style={{ width: '10px', height: '10px', borderRadius: '50%', background: CAT_COLORS[exp.category] || '#94a3b8', flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: '0.875rem' }}>{exp.description || exp.category}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)' }}>{t(`businessHub.expenseTracker.categories.${exp.category}`, { defaultValue: exp.category })} · {exp.expense_date?.split('T')[0]}{exp.approval_status === 'pending' ? ` · ${t('businessHub.expenseTracker.approvalPending')}` : exp.approval_status === 'rejected' ? ` · ${t('businessHub.expenseTracker.approvalRejected')}` : ''}</div>
              </div>
              <div style={{ fontWeight: 700, color: '#ef4444', whiteSpace: 'nowrap' }}>{fmt(exp.amount_cents,exp.currency_code)}</div>
              <button onClick={() => startEdit(exp)} style={{ padding: '0.4rem', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--muted-text)' }} data-track="ui.11e6afec73.4"><Edit2 size={14} /></button>
              <button onClick={() => remove(exp.id)} style={{ padding: '0.4rem', border: 'none', background: 'transparent', cursor: 'pointer', color: '#ef4444' }} data-track="ui.11e6afec73.5"><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
