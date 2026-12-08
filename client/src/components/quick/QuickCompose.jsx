import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Mic, Square, Pencil, X, MapPin, Loader2 } from 'lucide-react';
import { getQuickComposeConfig, suggestQuickFields, transcribeQuickAudio } from '../../api/quickCompose';
import './QuickCompose.css';

const DEFAULT_PHOTO_BYTES = 10 * 1024 * 1024;

/** Quick | Detailed switch shown above any form that has a quick version. */
export function QuickModeToggle({ mode, onChange, quickLabel, detailedLabel, className = '' }) {
  const { t } = useTranslation();
  return (
    <div className={`qc-mode-toggle ${className}`} role="group" aria-label={t('quickCompose.modeLabel')}>
      <button type="button" className={mode === 'quick' ? 'on' : ''} aria-pressed={mode === 'quick'} onClick={() => onChange('quick')} data-track="ui.dfb704d34f.1">
        {quickLabel || t('quickCompose.quick')}
      </button>
      <button type="button" className={mode === 'detailed' ? 'on' : ''} aria-pressed={mode === 'detailed'} onClick={() => onChange('detailed')} data-track="ui.dfb704d34f.2">
        {detailedLabel || t('quickCompose.detailed')}
      </button>
    </div>
  );
}

/** Mic button wired to OxSteed's own /chat/transcribe. Renders nothing while voice is off. */
export function QuickMicButton({ onTranscript, disabled }) {
  const { t, i18n } = useTranslation();
  const [voice, setVoice] = useState(false);
  const [state, setState] = useState('idle'); // idle | recording | working
  const [error, setError] = useState('');
  const recorder = useRef(null);
  const chunks = useRef([]);
  const timer = useRef(null);

  useEffect(() => {
    let active = true;
    getQuickComposeConfig().then((cfg) => { if (active) setVoice(Boolean(cfg.voice)); });
    return () => { active = false; clearTimeout(timer.current); recorder.current?.stream?.getTracks().forEach((track) => track.stop()); };
  }, []);

  if (!voice || typeof window === 'undefined' || !window.MediaRecorder || !navigator.mediaDevices?.getUserMedia) return null;

  const stop = () => { clearTimeout(timer.current); if (recorder.current?.state === 'recording') recorder.current.stop(); };
  const start = async () => {
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new window.MediaRecorder(stream);
      chunks.current = [];
      rec.ondataavailable = (event) => { if (event.data?.size) chunks.current.push(event.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setState('working');
        try {
          const text = await transcribeQuickAudio(new Blob(chunks.current, { type: rec.mimeType || 'audio/webm' }), (i18n.resolvedLanguage || 'en').slice(0, 2));
          if (text) onTranscript(text);
        } catch {
          setError(t('quickCompose.voiceFailed'));
        } finally {
          setState('idle');
        }
      };
      recorder.current = rec;
      rec.start();
      setState('recording');
      timer.current = setTimeout(stop, 60000);
    } catch {
      setError(t('quickCompose.voiceDenied'));
      setState('idle');
    }
  };
  return (
    <>
      <button type="button" className={`qc-tool-btn${state === 'recording' ? ' on' : ''}`} disabled={disabled || state === 'working'}
        onClick={state === 'recording' ? stop : start}
        aria-label={state === 'recording' ? t('quickCompose.listening') : t('quickCompose.dictate')}
        title={state === 'recording' ? t('quickCompose.listening') : t('quickCompose.dictate')} data-track="ui.dfb704d34f.3">
        {state === 'working' ? <Loader2 size={16} className="qc-spin" aria-hidden="true" /> : state === 'recording' ? <Square size={14} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
      </button>
      {error && <span className="qc-sr-live" role="status">{error}</span>}
    </>
  );
}

/** The big "describe it" box: counter, optional photos, optional mic. */
export function QuickTextBox({ id, label, value, onChange, placeholder, minLength = 0, maxLength = 4000, photos, onPhotosChange, photoConfig, disabled, autoFocus }) {
  const { t } = useTranslation();
  const fileRef = useRef(null);
  const [photoError, setPhotoError] = useState('');
  const previews = useMemo(() => (photos || []).map((file) => ({ file, url: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(file) : '' })), [photos]);
  useEffect(() => () => previews.forEach((p) => p.url && URL.revokeObjectURL(p.url)), [previews]);
  const length = value.trim().length;
  const remaining = Math.max(0, minLength - length);

  const addFiles = (list) => {
    setPhotoError('');
    const max = photoConfig?.max || 5;
    const maxBytes = photoConfig?.maxBytes || DEFAULT_PHOTO_BYTES;
    const next = [...(photos || [])];
    for (const file of Array.from(list || [])) {
      if (!String(file.type || '').startsWith('image/')) { setPhotoError(t('quickCompose.photoType')); continue; }
      if (file.size > maxBytes) { setPhotoError(t('quickCompose.photoTooLarge', { name: file.name, mb: Math.round(maxBytes / 1048576) })); continue; }
      if (next.length >= max) { setPhotoError(t('quickCompose.photoLimit', { max })); break; }
      next.push(file);
    }
    onPhotosChange?.(next);
  };

  return (
    <div className="qc-field">
      {label && <label htmlFor={id} className="qc-label">{label}</label>}
      <div className="qc-big-area">
        <textarea id={id} className="qc-textarea" value={value} maxLength={maxLength} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus}
          aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
        <div className="qc-area-tools">
          {photoConfig && (
            <>
              <button type="button" className="qc-tool-btn" onClick={() => fileRef.current?.click()} disabled={disabled} aria-label={t('quickCompose.addPhoto')} title={t('quickCompose.addPhoto')} data-track="ui.dfb704d34f.4">
                <Camera size={16} aria-hidden="true" />
              </button>
              <input ref={fileRef} type="file" accept={photoConfig.accept || 'image/jpeg,image/png,image/webp'} multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} />
            </>
          )}
          <QuickMicButton disabled={disabled} onTranscript={(text) => onChange(value ? `${value.trimEnd()} ${text}` : text)} />
        </div>
      </div>
      {previews.length > 0 && (
        <ul className="qc-thumbs">
          {previews.map((p, index) => (
            <li key={`${p.file.name}-${index}`} className="qc-thumb">
              {p.url && <img src={p.url} alt="" />}
              <button type="button" onClick={() => onPhotosChange((photos || []).filter((_, i) => i !== index))} aria-label={t('quickCompose.removePhoto', { n: index + 1 })} data-track="ui.dfb704d34f.5"><X size={12} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      {photoError && <p className="qc-hint-line warn" role="alert">{photoError}</p>}
      <p id={`${id}-hint`} className={`qc-hint-line ${minLength && remaining === 0 ? 'ok' : ''}`} aria-live="polite">
        {minLength && remaining > 0 ? t('quickCompose.countdown', { count: remaining }) : t('quickCompose.looksGood', { count: length })}
      </p>
    </div>
  );
}

function formatChoice(field, value, t, values) {
  if (field.format) return field.format(value, values);
  if (value === '' || value === null || value === undefined) return t('quickCompose.notSet');
  const opt = (field.options || []).find((o) => String(o.value) === String(value));
  return opt ? opt.label : String(value);
}

function FieldEditor({ field, value, onChange, idBase }) {
  const id = `${idBase}-${field.name}`;
  if (field.type === 'select') {
    return (
      <select id={id} className="qc-input" value={value ?? ''} onChange={(event) => onChange(event.target.value)} aria-label={field.label}>
        {field.allowEmpty && <option value="">{field.emptyLabel || ''}</option>}
        {(field.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  }
  if (field.type === 'textarea') {
    return <textarea id={id} className="qc-input qc-textarea-sm" rows={3} value={value ?? ''} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} aria-label={field.label} />;
  }
  return (
    <input id={id} className="qc-input" type={field.type || 'text'} value={value ?? ''} min={field.min} max={field.max} step={field.step}
      maxLength={field.maxLength} inputMode={field.inputMode} autoComplete={field.autoComplete} placeholder={field.placeholder}
      onChange={(event) => onChange(event.target.value)} aria-label={field.label} />
  );
}

/**
 * Config-driven quick composer: one text box (plus optional photos, chips,
 * location and inline fields) → a review card with editable, auto-filled
 * fields → onSubmit(values, photos). See docs in persona-roadmap-decisions.md
 * (Quick create). Pages keep their own submit, gates and validation.
 */
export default function QuickCompose({
  config,
  initialText = '',
  initialValues = {},
  initialPhotos = [],
  startOnReview = false,
  onSubmit,
  onSwitchDetailed,
  className = '',
}) {
  const { t } = useTranslation();
  const idBase = useId().replace(/:/g, '');
  const [text, setText] = useState(initialText);
  const [photos, setPhotos] = useState(initialPhotos);
  const [values, setValues] = useState(() => ({ ...(config.defaults || {}), ...initialValues }));
  const [step, setStep] = useState(startOnReview ? 'review' : 'compose');
  const [suggesting, setSuggesting] = useState(false);
  const [suggestedKeys, setSuggestedKeys] = useState(() => new Set());
  const [confidence, setConfidence] = useState(startOnReview ? 1 : 0);
  const [editing, setEditing] = useState(null);
  const [locationOpen, setLocationOpen] = useState(false);
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const headingRef = useRef(null);

  useEffect(() => { if (step === 'review') headingRef.current?.focus(); }, [step]);

  const set = (name, value) => { setValues((current) => ({ ...current, [name]: value })); setErrors((current) => ({ ...current, [name]: undefined })); };
  const minLength = config.minLength ?? 0;
  const location = config.location;
  const locationText = location ? [values[location.city], values[location.state], values[location.country]].filter(Boolean).join(', ') : '';
  const locationMissing = location && location.required !== false && (!String(values[location.city] || '').trim() || !String(values[location.country] || '').trim());

  const continueToReview = async () => {
    if (text.trim().length < minLength) return;
    if (locationMissing) { setLocationOpen(true); setErrors({ location: t('quickCompose.locationMissing') }); return; }
    setSuggesting(true);
    try {
      const suggestion = config.domain
        ? await suggestQuickFields(config.domain, text, typeof config.suggestOptions === 'function' ? config.suggestOptions(values) : config.suggestOptions)
        : { fields: {}, source: 'none' };
      const derived = config.derive ? config.derive(suggestion.fields || {}, { text, values }) : {};
      const keys = new Set(Object.keys(derived).filter((k) => derived[k] !== undefined && derived[k] !== null && derived[k] !== ''));
      setValues((current) => {
        const next = { ...current };
        // Never overwrite what the user already set on the compose screen.
        for (const [k, v] of Object.entries(derived)) {
          if (v === undefined || v === null) continue;
          if (config.keepUserValues?.includes(k) && current[k] !== undefined && current[k] !== '' && current[k] !== null) { keys.delete(k); continue; }
          next[k] = v;
        }
        return next;
      });
      setSuggestedKeys(keys);
      setConfidence(Number(suggestion.fields?.categoryConfidence ?? 1));
      setStep('review');
    } finally {
      setSuggesting(false);
    }
  };

  const validateReview = () => {
    const next = {};
    for (const field of [...(config.review?.chips || []), ...(config.review?.fields || [])]) {
      const v = values[field.name];
      if (field.required && (v === undefined || v === null || String(v).trim() === '')) next[field.name] = t('quickCompose.required');
      if (field.validate) { const msg = field.validate(v, values); if (msg) next[field.name] = msg; }
    }
    const titleField = config.review?.title;
    if (titleField) {
      const v = String(values[titleField.name] || '').trim();
      if (v.length < (titleField.minLength || 1)) next[titleField.name] = titleField.minMessage || t('quickCompose.required');
    }
    for (const ack of config.review?.acknowledgements || []) {
      if (ack.required !== false && !values[ack.name]) next[ack.name] = t('quickCompose.required');
    }
    if (config.validate) Object.assign(next, config.validate(values, text) || {});
    setErrors(next);
    return Object.keys(next).filter((k) => next[k]).length === 0;
  };

  const submit = async (event) => {
    event?.preventDefault();
    setSubmitError('');
    if (!validateReview()) return;
    setSubmitting(true);
    try {
      await onSubmit({ ...values, text: text.trim() }, photos);
    } catch (err) {
      setSubmitError(err?.message || t('quickCompose.submitFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const switchDetailed = () => onSwitchDetailed?.({ ...values, text: text.trim() }, photos);
  const review = config.review || {};
  const titleField = review.title;
  const ackNeeded = (review.acknowledgements || []).some((a) => a.required !== false && !values[a.name]);

  if (step === 'compose') {
    return (
      <form className={`qc-composer ${className}`} onSubmit={(event) => { event.preventDefault(); continueToReview(); }} noValidate data-track="ui.dfb704d34f.6">
        <QuickTextBox id={`${idBase}-text`} label={config.label} value={text} onChange={setText} placeholder={config.placeholder}
          minLength={minLength} maxLength={config.maxLength || 4000} photos={photos} onPhotosChange={setPhotos} photoConfig={config.photos} autoFocus={config.autoFocus} />
        {(location || config.composeFields?.length) && (
          <div className="qc-compose-row">
            {location && (
              <span className="qc-loc-chip">
                <MapPin size={14} aria-hidden="true" />
                <span>{locationText || t('quickCompose.locationNotSet')}</span>
                <button type="button" onClick={() => setLocationOpen((open) => !open)} aria-expanded={locationOpen} data-track="ui.dfb704d34f.7">{t('quickCompose.change')}</button>
              </span>
            )}
            {location && values.__fromProfile && <span className="qc-info-chip">{t('quickCompose.fromProfile')}</span>}
            {(config.composeFields || []).map((field) => (
              <label key={field.name} className="qc-inline-field">
                <span>{field.label}</span>
                <FieldEditor field={field} value={values[field.name]} onChange={(v) => set(field.name, v)} idBase={idBase} />
              </label>
            ))}
          </div>
        )}
        {location && locationOpen && (
          <div className="qc-location-grid">
            {[['city', location.city], ['state', location.state], ['zip', location.zip], ['country', location.country]].filter(([, name]) => name).map(([kind, name]) => (
              <label key={name} className="qc-inline-field qc-stack">
                <span>{t(`quickCompose.${kind}`)}</span>
                <input className="qc-input" value={values[name] || ''} onChange={(event) => set(name, event.target.value)} autoComplete={{ city: 'address-level2', state: 'address-level1', zip: 'postal-code', country: 'country' }[kind]} />
              </label>
            ))}
          </div>
        )}
        {errors.location && <p className="qc-hint-line warn" role="alert">{errors.location}</p>}
        {(config.chips?.length || config.inline?.length) && (
          <div className="qc-compose-row">
            {(config.chips || []).map((chip) => (
              <div key={chip.name} className="qc-when" role="radiogroup" aria-label={chip.label}>
                <span className="qc-when-lab">{chip.label}</span>
                {chip.options.map((o) => (
                  <button key={o.value} type="button" role="radio" aria-checked={values[chip.name] === o.value}
                    className={`qc-chip${values[chip.name] === o.value ? ' on' : ''}`} onClick={() => set(chip.name, o.value)} data-track="ui.dfb704d34f.8">{o.label}</button>
                ))}
                {chip.extra && chip.extra(values, set)}
              </div>
            ))}
            {(config.inline || []).map((field) => (
              <label key={field.name} className="qc-budget-inline">
                <span>{field.label}</span>
                <FieldEditor field={field} value={values[field.name]} onChange={(v) => set(field.name, v)} idBase={idBase} />
              </label>
            ))}
          </div>
        )}
        {config.composeExtra && config.composeExtra(values, set)}
        <div className="qc-compose-actions">
          {onSwitchDetailed && <button type="button" className="qc-linkish" onClick={switchDetailed} data-track="ui.dfb704d34f.9">{config.switchLabel || t('quickCompose.switchDetailed')}</button>}
          <button type="submit" className="qc-btn qc-btn-primary" disabled={suggesting || text.trim().length < minLength} data-track="ui.dfb704d34f.10">
            {suggesting ? <><Loader2 size={15} className="qc-spin" aria-hidden="true" /> {t('quickCompose.reviewing')}</> : (config.continueLabel || t('quickCompose.continue'))}
          </button>
        </div>
      </form>
    );
  }

  return (
    <form className={`qc-card qc-review-card ${className}`} onSubmit={submit} noValidate data-track="ui.dfb704d34f.11">
      <h2 ref={headingRef} tabIndex={-1} className="qc-sr-only">{review.heading || t('quickCompose.reviewHeading')}</h2>
      {titleField && (
        <>
          <label htmlFor={`${idBase}-title`} className="qc-sr-only">{titleField.label}</label>
          <textarea id={`${idBase}-title`} className="qc-review-title" rows={2} value={values[titleField.name] || ''} maxLength={titleField.maxLength || 255}
            onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }}
            onChange={(event) => set(titleField.name, event.target.value.replace(/\s*\n\s*/g, ' '))} aria-invalid={Boolean(errors[titleField.name])} />
          {errors[titleField.name] && <p className="qc-hint-line warn" role="alert">{errors[titleField.name]}</p>}
        </>
      )}
      {review.chips?.length > 0 && (
        <div className="qc-chips">
          {review.chips.map((field) => (
            <button key={field.name} type="button" className={`qc-edit-chip${errors[field.name] ? ' invalid' : ''}`} aria-expanded={editing === field.name}
              onClick={() => setEditing(editing === field.name ? null : field.name)} data-track="ui.dfb704d34f.12">
              <b>{field.label}</b> {formatChoice(field, values[field.name], t, values)} <Pencil size={11} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      {editing && (() => {
        const field = review.chips.find((f) => f.name === editing);
        if (!field) return null;
        return (
          <div className="qc-chip-editor">
            <label htmlFor={`${idBase}-${field.name}`}>{field.label}</label>
            {field.render ? field.render(values, set) : <FieldEditor field={field} value={values[field.name]} onChange={(v) => set(field.name, v)} idBase={idBase} />}
            <button type="button" className="qc-btn qc-btn-ghost" onClick={() => setEditing(null)} data-track="ui.dfb704d34f.13">{t('quickCompose.done')}</button>
          </div>
        );
      })()}
      {review.chips?.some((f) => errors[f.name]) && <p className="qc-hint-line warn" role="alert">{review.chips.filter((f) => errors[f.name]).map((f) => `${f.label}: ${errors[f.name]}`).join(' · ')}</p>}
      <label htmlFor={`${idBase}-details`} className="qc-sr-only">{review.detailsLabel || config.label}</label>
      <textarea id={`${idBase}-details`} className="qc-details-box" value={text} rows={Math.min(8, Math.max(3, Math.ceil(text.length / 90)))}
        maxLength={config.maxLength || 4000} onChange={(event) => setText(event.target.value)} />
      {text.trim().length < minLength && <p className="qc-hint-line warn">{t('quickCompose.countdown', { count: minLength - text.trim().length })}</p>}
      {suggestedKeys.size > 0 && (
        <p className={`qc-hint-line ${confidence < 0.34 ? 'warn' : 'ok'}`}>{confidence < 0.34 ? (review.lowConfidenceHint || t('quickCompose.checkSuggestion')) : (review.suggestedHint || t('quickCompose.suggested'))}</p>
      )}
      {(review.fields || []).map((field) => (
        <div key={field.name} className="qc-field">
          <label htmlFor={`${idBase}-${field.name}`} className="qc-label">{field.label}{field.required && <span className="qc-req" aria-hidden="true"> *</span>}</label>
          {field.render ? field.render(values, set) : <FieldEditor field={field} value={values[field.name]} onChange={(v) => set(field.name, v)} idBase={idBase} />}
          {errors[field.name] && <p className="qc-hint-line warn" role="alert">{errors[field.name]}</p>}
        </div>
      ))}
      {review.extra && review.extra(values, set)}
      {(review.acknowledgements || []).map((ack) => (
        <label key={ack.name} className="qc-terms">
          <input type="checkbox" checked={Boolean(values[ack.name])} onChange={(event) => set(ack.name, event.target.checked)} required={ack.required !== false} data-track="ui.dfb704d34f.14" />
          <span>{ack.label}</span>
        </label>
      ))}
      {review.note && <p className="qc-note">{review.note}</p>}
      {submitError && <p className="qc-hint-line warn" role="alert">{submitError}</p>}
      <button type="submit" className="qc-btn qc-btn-primary qc-btn-full" disabled={submitting || ackNeeded || text.trim().length < minLength} data-track="ui.dfb704d34f.15">
        {submitting ? t('quickCompose.sending') : (review.submitLabel || t('quickCompose.send'))}
      </button>
      <div className="qc-review-links">
        <button type="button" className="qc-linkish" onClick={() => setStep('compose')} data-track="ui.dfb704d34f.16">{t('quickCompose.back')}</button>
        {onSwitchDetailed && <button type="button" className="qc-linkish" onClick={switchDetailed} data-track="ui.dfb704d34f.17">{config.switchLabel || t('quickCompose.switchDetailed')}</button>}
      </div>
    </form>
  );
}
