import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import './QuickCompose.css';

/**
 * One-line "type it" entry (Quick create Q17/Q18): the caller parses the
 * text and opens its normal form prefilled, so the person still reviews and
 * saves. Nothing is saved from here.
 */
export default function QuickTextLine({ id, label, placeholder, onSubmit, minLength = 3, maxLength = 300, actionLabel }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <form className="qc-quick-add qc-quick-line" onSubmit={(event) => { event.preventDefault(); if (text.trim().length >= minLength) { onSubmit(text.trim()); setText(''); } }} data-track="ui.b79cec6963.1">
      <label htmlFor={id} className="qc-quick-add-label">{label}</label>
      <input id={id} className="qc-input qc-grow" value={text} maxLength={maxLength} placeholder={placeholder} onChange={(event) => setText(event.target.value)} />
      <button type="submit" className="qc-btn qc-btn-primary" disabled={text.trim().length < minLength} data-track="ui.b79cec6963.2">
        <Sparkles size={15} aria-hidden="true" /> {actionLabel || t('quickCompose.continue')}
      </button>
    </form>
  );
}
