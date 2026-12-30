import React, { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, CheckCircle2, Clock3, Users } from 'lucide-react';
import { requestRestaurantReservation } from '../../api/food';
import { apiErrorMessage } from './foodShared';
import { venueWallTime, venueWallToInstant } from '../../utils/reservationVenueTime';
import { AuthContext } from '../../context/AuthContext';
import '../../styles/FoodExperience.css';
import './PublicReservationRequest.css';

function localInputDate(offsetMinutes, timezone) {
  return venueWallTime(Date.now() + offsetMinutes * 60000, timezone);
}

function newKey() {
  return globalThis.crypto?.randomUUID?.() || `reservation:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}

export default function PublicReservationRequest({ t, restaurantId, locationId, locations = [], timezone = null, accent = '#f97316' }) {
  const id = useId();
  // Quick create Q19: a signed-in diner whose name and phone or email are
  // known books on ONE screen (visit + "booking as" line); the contact
  // fields are one tap away. Guests keep the two-step flow.
  const user = useContext(AuthContext)?.user || null; // public page: tolerate no provider
  const knownName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim();
  const knownContact = Boolean(knownName && (user?.phone || user?.email));
  const zoneFor = (storeId) => locations.find(store => String(store.id) === String(storeId))?.timezone || timezone;
  const initialZone = zoneFor(locationId);
  const initial = useMemo(() => ({
    locationId: locationId ? String(locationId) : '', guestName: knownName, guestPhone: user?.phone || '', guestEmail: user?.email || '', partySize: 2,
    startsAt: localInputDate(60, initialZone), endsAt: localInputDate(120, initialZone), notes: '',
  }), [locationId, knownName, user?.phone, user?.email, initialZone]);
  const [contactOpen, setContactOpen] = useState(false);
  const [form, setForm] = useState(initial);
  useEffect(() => { if (knownContact) setForm((current) => (current.guestName ? current : { ...current, guestName: initial.guestName, guestPhone: initial.guestPhone, guestEmail: initial.guestEmail })); }, [knownContact, initial]);
  const venueZone = zoneFor(form.locationId || locationId);
  const startInstant = venueWallToInstant(form.startsAt, venueZone);
  const endInstant = venueWallToInstant(form.endsAt, venueZone);
  const [step, setStep] = useState('visit');
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [error, setError] = useState('');
  const active = useRef(false);
  // Keep the exact same request key on a retry after an ambiguous response.
  // A changed reservation is a separate intent.
  const intent = useRef(null);
  const heading = useRef(null);
  const previousStep = useRef(step);
  const msg = (key) => t(`food.restaurant.reservation.${key}`);
  const copy = (key) => t(`reservationRequest.${key}`);
  useEffect(() => {
    if (previousStep.current !== step || confirmation) heading.current?.focus();
    previousStep.current = step;
  }, [step, confirmation]);
  const set = (field) => (event) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setError('');
  };
  const submit = async (event) => {
    event.preventDefault();
    if (active.current) return;
    if (!startInstant || !endInstant) { setError(copy('invalidClock')); return; }
    if (endInstant <= startInstant) { setError(copy('invalidWindow')); return; }
    if (step === 'visit' && !knownContact) { setError(''); setStep('contact'); return; }
    if (!form.guestName.trim()) { setContactOpen(true); setError(copy('contactRequired')); return; }
    if (!form.guestPhone.trim() && !form.guestEmail.trim()) { setError(copy('contactRequired')); return; }
    active.current = true; setBusy(true); setError('');
    try {
      const payload = {
        ...form,
        locationId: form.locationId || locationId || undefined,
        partySize: Number(form.partySize),
        startsAt: startInstant.toISOString(),
        endsAt: endInstant.toISOString(),
        startsAtLocal: form.startsAt,
        endsAtLocal: form.endsAt,
        timezone: venueZone,
      };
      const fingerprint = JSON.stringify([restaurantId,user?.id||null,payload]);
      if(intent.current?.fingerprint!==fingerprint)intent.current={fingerprint,key:newKey()};
      const result=await requestRestaurantReservation(restaurantId,payload,intent.current.key);
      if (!result?.reservation) { setError(msg('error')); return; }
      setConfirmation({ ...result.reservation, timezone: result.reservation.timezone || venueZone });
    } catch (failure) {
      setError(apiErrorMessage(failure, msg('error')));
    } finally { active.current = false; setBusy(false); }
  };
  const field = (name, label, type = 'text', props = {}) => <div className="reservation-request__field">
    <label htmlFor={`${id}-${name}`}>{label}</label>
    <input id={`${id}-${name}`} type={type} value={form[name]} onChange={set(name)} {...props} />
  </div>;
  const editVisit = () => { setError(''); setStep('visit'); };
  const formatTime = (value, zone = venueZone) => new Intl.DateTimeFormat(
    typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined,
    { dateStyle: 'medium', timeStyle: 'short', timeZone: zone || 'UTC' },
  ).format(new Date(value));

  return <section className="reservation-request food-experience" style={{ '--reservation-accent': accent }} aria-labelledby={`${id}-title`}>
    <header className="reservation-request__header">
      <span className="reservation-request__icon" aria-hidden="true">{confirmation ? <CheckCircle2 size={23} /> : <CalendarDays size={23} />}</span>
      <div><p className="reservation-request__eyebrow">{copy('eyebrow')}</p>
        <h3 id={`${id}-title`} ref={heading} tabIndex={-1}>{confirmation ? msg('received') : msg('title')}</h3>
      </div>
    </header>
    {confirmation ? <div className="reservation-request__success" role="status">
      <p>{msg('pendingHint')}</p>
      {confirmation.startsAt && confirmation.endsAt && <p>{formatTime(confirmation.startsAt, confirmation.timezone)} – {formatTime(confirmation.endsAt, confirmation.timezone)} ({confirmation.timezone || venueZone})</p>}
      <button type="button" className="reservation-request__button reservation-request__button--secondary" onClick={() => {
        intent.current=null; setConfirmation(null); setForm({ ...initial, startsAt: localInputDate(60, initialZone), endsAt: localInputDate(120, initialZone) }); editVisit();
      }} data-track="ui.a612ceb6f0.55">{msg('requestAnother')}</button>
    </div> : <>
      {!knownContact && <ol className="reservation-request__steps" aria-label={copy('steps')}>
        {['visit', 'contact'].map((part, index) => <li key={part} aria-current={step === part ? 'step' : undefined}>
          <span aria-hidden="true">{part === 'visit' && step === 'contact' ? <Check size={13} /> : index + 1}</span>{copy(part)}
        </li>)}
      </ol>}
      <form onSubmit={submit} aria-busy={busy} data-track="ui.a612ceb6f0.54" data-track-private>
        {step === 'visit' ? <fieldset className="reservation-request__fields">
          <legend className="reservation-request__sr-only">{copy('visit')}</legend>
          {locations.length > 1 && <div className="reservation-request__field">
            <label htmlFor={`${id}-store`}>{msg('store')}</label>
            <select id={`${id}-store`} value={form.locationId || String(locationId || '')} onChange={set('locationId')} required>
              <option value="">{msg('chooseStore')}</option>
              {locations.map((store) => <option key={store.id} value={store.id} disabled={store.status === 'archived'}>{store.name}</option>)}
            </select>
          </div>}
          {field('partySize', msg('partySize'), 'number', { min: 1, max: 20, required: true })}
          {venueZone && <p className="reservation-request__help">{venueZone}</p>}
          {field('startsAt', copy('arrival'), 'datetime-local', { required: true })}
          {field('endsAt', copy('departure'), 'datetime-local', { required: true })}
          {knownContact && !contactOpen && <p className="reservation-request__help">
            {t('reservationRequest.bookingAs', { name: form.guestName, contact: form.guestPhone || form.guestEmail })}{' '}
            <button type="button" className="reservation-request__link" onClick={() => setContactOpen(true)} data-track="ui.quick.reservation.change">{copy('changeContact')}</button>
          </p>}
          {knownContact && contactOpen && <>
            {field('guestName', msg('name'), 'text', { autoComplete: 'name', maxLength: 160, required: true })}
            {field('guestPhone', msg('phone'), 'tel', { autoComplete: 'tel', maxLength: 40 })}
            {field('guestEmail', msg('email'), 'email', { autoComplete: 'email', maxLength: 320 })}
          </>}
          {knownContact && <details className="reservation-request__notes">
            <summary>{copy('addNote')}</summary>
            <label htmlFor={`${id}-notes`} className="reservation-request__sr-only">{msg('notes')}</label>
            <textarea id={`${id}-notes`} placeholder={copy('notePlaceholder')} value={form.notes} onChange={set('notes')} maxLength={500} rows={3} />
          </details>}
        </fieldset> : <>
          <div className="reservation-request__summary">
            <div><Users size={16} aria-hidden="true" /><span>{msg('partySize')}: <strong>{form.partySize}</strong></span></div>
            {locations.length > 1 && <p className="reservation-request__summary-store">{locations.find((store) => String(store.id) === String(form.locationId || locationId))?.name}</p>}
            <dl className="reservation-request__times">
              <div><dt>{copy('arrival')}</dt><dd><time dateTime={startInstant?.toISOString()}>{startInstant && formatTime(startInstant)} ({venueZone})</time></dd></div>
              <div><dt>{copy('departure')}</dt><dd><time dateTime={endInstant?.toISOString()}>{endInstant && formatTime(endInstant)} ({venueZone})</time></dd></div>
            </dl>
            <button type="button" onClick={editVisit} disabled={busy}><ArrowLeft size={14} aria-hidden="true" />{copy('editVisit')}</button>
          </div>
          <fieldset className="reservation-request__fields" disabled={busy} aria-describedby={`${id}-contact-hint`}>
            <legend className="reservation-request__sr-only">{copy('contact')}</legend>
            {field('guestName', msg('name'), 'text', { autoComplete: 'name', maxLength: 160, required: true })}
            <p id={`${id}-contact-hint`} className="reservation-request__help">{copy('contactHint')}</p>
            {field('guestPhone', msg('phone'), 'tel', { autoComplete: 'tel', maxLength: 40 })}
            {field('guestEmail', msg('email'), 'email', { autoComplete: 'email', maxLength: 320 })}
            <details className="reservation-request__notes">
              <summary>{copy('addNote')}</summary>
              <label htmlFor={`${id}-notes`} className="reservation-request__sr-only">{msg('notes')}</label>
              <textarea id={`${id}-notes`} placeholder={copy('notePlaceholder')} value={form.notes} onChange={set('notes')} maxLength={500} rows={3} />
            </details>
          </fieldset>
        </>}
        {error && <p className="reservation-request__error" role="alert">{error}</p>}
        <button type="submit" className="reservation-request__button" disabled={busy} data-track="ui.a612ceb6f0.56">
          {busy ? msg('sending') : step === 'visit' && !knownContact ? copy('continue') : msg('submit')}<ArrowRight size={17} aria-hidden="true" />
        </button>
      </form>
      <p className="reservation-request__notice"><Clock3 size={15} aria-hidden="true" /><span>{msg('pendingHint')}</span></p>
    </>}
  </section>;
}
