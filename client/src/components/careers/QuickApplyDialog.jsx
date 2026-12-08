import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { quickApplyToCareerOpening } from '../../api/careers';
import { useCareerErrors } from './ui';

/**
 * One-step application. The worker still answers the two work-authorization
 * questions and confirms they are 18 or older; nothing is assumed for them.
 * Roles that need more (required screener questions) answer 409 and the page
 * sends the worker to the full application instead.
 */
export default function QuickApplyDialog({ opening, onClose, onApplied, onNeedsFull }) {
  const { t } = useTranslation();
  const errorText = useCareerErrors();
  const ref = useRef(null);
  const uid = useId();
  const [authorized, setAuthorized] = useState('');
  const [sponsorship, setSponsorship] = useState('');
  const [adult, setAdult] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal?.();
    return () => { if (el?.open) el.close?.(); };
  }, []);

  const ready = authorized && sponsorship && adult && !busy;
  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    try {
      const { application } = await quickApplyToCareerOpening(opening.id, {
        authorized_to_work: authorized === 'yes',
        needs_sponsorship: sponsorship === 'yes',
        confirm_age: true,
      });
      onApplied(opening, application);
    } catch (err) {
      const code = err?.response?.data?.code;
      if (code === 'quick_apply_unavailable') onNeedsFull(opening);
      else if (code === 'already_applied') onApplied(opening, null);
      else setError(errorText(err, 'careers.apply.error'));
      setBusy(false);
    }
  };

  const yesNo = (name, value, set, label) => (
    <fieldset className="ox-quick-field">
      <legend>{label}</legend>
      {['yes', 'no'].map((v) => (
        <label key={v} className="ox-careers-check">
          <input type="radio" name={`${uid}-${name}`} value={v} checked={value === v} onChange={() => set(v)} data-track="ui.3c1fe09c70.1" />
          <span>{t(`careers.hub.${v}`)}</span>
        </label>
      ))}
    </fieldset>
  );

  return (
    <dialog ref={ref} className="ox-careers-dialog" onClose={onClose} aria-labelledby={`${uid}-title`}>
      <form onSubmit={submit} data-track="ui.3c1fe09c70.2">
        <h2 id={`${uid}-title`}>{t('careers.hub.quickApply')}</h2>
        <p className="ox-careers-subtle">{opening.title} · {opening.employer_name}</p>
        {yesNo('auth', authorized, setAuthorized, t('careers.apply.authorized', { country: opening.country_code || '' }))}
        {yesNo('sponsor', sponsorship, setSponsorship, t('careers.apply.sponsorship'))}
        <label className="ox-careers-check">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} data-track="ui.3c1fe09c70.3" />
          <span>{t('careers.hub.confirmAge')}</span>
        </label>
        {opening.background_check_required ? <p className="ox-careers-subtle">{t('careers.opening.backgroundCheck')}</p> : null}
        {error ? <p className="ox-careers-error" role="alert">{error}</p> : null}
        <div className="ox-careers-actions">
          <button type="button" className="ox-careers-btn" onClick={() => ref.current?.close()} data-track="ui.3c1fe09c70.4">{t('careers.hub.cancel')}</button>
          <button type="submit" className="ox-careers-btn primary" disabled={!ready} data-track="ui.3c1fe09c70.5">
            {busy ? t('careers.apply.sending') : t('careers.apply.submit')}
          </button>
        </div>
      </form>
    </dialog>
  );
}
