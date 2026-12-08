import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import './QuickCompose.css';

/**
 * Quick create Q15: optional "Express interest" with the four fields the
 * server requires (first, last, email, ISO-2 country), all prefilled from the
 * profile. It is recorded with lead_source "express_interest"; the full
 * application (territory, background, capital, timeline) stays below and the
 * franchise team qualifies interest leads before anything else happens.
 */
export default function QuickFranchiseInterest({ initial, onSubmit }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    first_name: initial.first_name || '',
    last_name: initial.last_name || '',
    email: initial.email || '',
    desired_country: initial.desired_country || '',
  });
  const [busy, setBusy] = useState(false);
  const valid = form.first_name.trim() && form.last_name.trim() && /.+@.+\..+/.test(form.email.trim()) && /^[A-Za-z]{2}$/.test(form.desired_country.trim());
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  if (!open) {
    return (
      <div className="qc-card qc-franchise-interest">
        <div>
          <strong>{t('quickFranchise.title')}</strong>
          <p className="qc-hint-line">{t('quickFranchise.lead')}</p>
        </div>
        <button type="button" className="qc-btn qc-btn-ghost" onClick={() => setOpen(true)} data-track="ui.1abee7b893.1">{t('quickFranchise.open')}</button>
      </div>
    );
  }
  return (
    <form
      className="qc-card qc-franchise-interest qc-franchise-interest--open"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid) return;
        setBusy(true);
        try {
          await onSubmit({ ...form, desired_country: form.desired_country.trim().toUpperCase(), lead_source: 'express_interest' });
        } finally {
          setBusy(false);
        }
      }} data-track="ui.1abee7b893.2"
    >
      <strong>{t('quickFranchise.title')}</strong>
      <div className="qc-location-grid">
        <label className="qc-inline-field qc-stack"><span>{t('quickFranchise.firstName')}</span><input className="qc-input" autoComplete="given-name" value={form.first_name} onChange={set('first_name')} required /></label>
        <label className="qc-inline-field qc-stack"><span>{t('quickFranchise.lastName')}</span><input className="qc-input" autoComplete="family-name" value={form.last_name} onChange={set('last_name')} required /></label>
        <label className="qc-inline-field qc-stack"><span>{t('quickFranchise.email')}</span><input className="qc-input" type="email" autoComplete="email" value={form.email} onChange={set('email')} required /></label>
        <label className="qc-inline-field qc-stack"><span>{t('quickFranchise.country')}</span><input className="qc-input" autoComplete="country" maxLength={2} value={form.desired_country} onChange={set('desired_country')} placeholder="US" required /></label>
      </div>
      <p className="qc-note">{t('quickFranchise.note')}</p>
      <div className="qc-compose-actions">
        <button type="button" className="qc-linkish" onClick={() => setOpen(false)} data-track="ui.1abee7b893.3">{t('quickCompose.back')}</button>
        <button type="submit" className="qc-btn qc-btn-primary" disabled={!valid || busy} data-track="ui.1abee7b893.4">
          {busy && <Loader2 size={15} className="qc-spin" aria-hidden="true" />} {t('quickFranchise.send')}
        </button>
      </div>
    </form>
  );
}
