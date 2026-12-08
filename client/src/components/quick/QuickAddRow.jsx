import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus } from 'lucide-react';
import './QuickCompose.css';

/**
 * Quick create Q14: inline "name + price (+ category)" row for Business Hub
 * services, products and packages. The full form stays one click away; the
 * caller fills the remaining fields with the same defaults the full form
 * starts from, and the server still validates every create.
 */
export default function QuickAddRow({ label, onAdd, withCategory = false, categoryPlaceholder = '', namePlaceholder = '' }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const priceNumber = Number(price);
  const valid = name.trim().length >= 2 && Number.isFinite(priceNumber) && priceNumber > 0;

  const submit = async (event) => {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      const ok = await onAdd({ name: name.trim(), price: Math.round(priceNumber * 100) / 100, category: category.trim() });
      if (ok !== false) { setName(''); setPrice(''); setCategory(''); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="qc-quick-add" onSubmit={submit} aria-label={label} data-track="ui.04f0278a4b.1">
      <span className="qc-quick-add-label">{label}</span>
      <input className="qc-input" value={name} maxLength={200} onChange={(event) => setName(event.target.value)} placeholder={namePlaceholder || t('quickAdd.name')} aria-label={t('quickAdd.name')} />
      <input className="qc-input qc-input-price" inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} placeholder={t('quickAdd.price')} aria-label={t('quickAdd.price')} />
      {withCategory && <input className="qc-input" value={category} maxLength={100} onChange={(event) => setCategory(event.target.value)} placeholder={categoryPlaceholder || t('quickAdd.category')} aria-label={t('quickAdd.category')} />}
      <button type="submit" className="qc-btn qc-btn-primary" disabled={!valid || busy} data-track="ui.04f0278a4b.2">
        {busy ? <Loader2 size={15} className="qc-spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} {t('quickAdd.add')}
      </button>
    </form>
  );
}

/** Auto SKU for quick-added products: NAME-SLUG-XXXX (server still checks uniqueness). */
export function autoSku(name) {
  const slug = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20) || 'ITEM';
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0');
  return `${slug}-${suffix}`;
}
