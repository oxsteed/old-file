import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { readLocalStorage, writeLocalStorage } from '../../utils/localStorage.js';
import './QuickCompose.css';

const MAX_SNIPPETS = 5;
const keyFor = (userId) => `oxsteed.quick.bidSnippets.${userId || 'guest'}`;

function readSnippets(userId) {
  try {
    const parsed = JSON.parse(readLocalStorage(keyFor(userId)) || '[]');
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === 'string' && s.trim()).slice(0, MAX_SNIPPETS) : [];
  } catch {
    return [];
  }
}

/**
 * Quick create Q12: saved bid messages on this device (per helper). Tapping
 * a snippet fills the message; nothing is sent until the helper submits.
 * No Credit hold happens at bid time (holds stay at bid acceptance).
 */
export function BidSnippets({ userId, message, onUse }) {
  const { t } = useTranslation();
  const [snippets, setSnippets] = useState(() => readSnippets(userId));
  const persist = (next) => { setSnippets(next); try { writeLocalStorage(keyFor(userId), JSON.stringify(next)); } catch { /* storage blocked */ } };
  const canSave = message.trim().length >= 10 && !snippets.includes(message.trim());
  return (
    <div className="qc-snippets">
      {snippets.map((snippet, index) => (
        <span key={index} className="qc-snippet">
          <button type="button" className="qc-chip qc-tap" onClick={() => onUse(snippet)} title={snippet} data-track="ui.2b790950aa.1">{snippet.length > 42 ? `${snippet.slice(0, 40)}…` : snippet}</button>
          <button type="button" className="qc-icon-btn qc-tap" onClick={() => persist(snippets.filter((_, i) => i !== index))} aria-label={t('quickBid.removeSnippet', { n: index + 1 })} data-track="ui.2b790950aa.2"><X size={12} aria-hidden="true" /></button>
        </span>
      ))}
      {canSave && (
        <button type="button" className="qc-linkish qc-tap" onClick={() => persist([message.trim().slice(0, 500), ...snippets].slice(0, MAX_SNIPPETS))} data-track="ui.2b790950aa.3">
          {t('quickBid.saveSnippet')}
        </button>
      )}
    </div>
  );
}

/** The posted fixed budget, or null when the job is open/hourly. */
export function postedBudget(job) {
  if (!job || job.budget_type !== 'fixed') return null;
  const value = Number(job.budget_max ?? job.budget_min);
  return Number.isFinite(value) && value >= 1 ? value : null;
}
