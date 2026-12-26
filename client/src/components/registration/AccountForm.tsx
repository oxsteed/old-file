// client/src/components/registration/AccountForm.tsx
// Unified Step 1 form for both customer & helper registration.
// Handles: avatar, name, business name, email + inline OTP, phone, structured US address, password, terms.
// Orchestrates backend calls: register/start → accept-terms → verify-otp

import { useState, useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Link } from 'react-router-dom';
import { Mail, Phone, MapPin, Briefcase, ChevronRight, AlertCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { persistSessionPayload } from '../../api/auth';
import { useAuth } from '../../context/AuthContext';
import TurnstileWidget from '../TurnstileWidget';
import useCaptcha, { isCaptchaError } from '../../hooks/useCaptcha';
import AvatarUpload from './AvatarUpload';
import OTPInput from './OTPInput';
import PasswordField, { scorePassword } from './PasswordField';
import CountrySelect from '../CountrySelect';
import RegionInput from '../RegionInput';
import PostalCodeInput from '../PostalCodeInput';
import AddressAutocomplete from '../AddressAutocomplete';
import { detectCountryFromLocale, hasPostalCode, hasRegions, getRegionLabel } from '../../lib/countries';

// ── Types ────────────────────────────────────────────────
interface Props {
  role: 'customer' | 'helper';
  onSuccess: () => void;
}

type FormState = {
  firstName: string;
  lastName: string;
  businessName: string;
  email: string;
  phone: string;
  country: string;
  addressLine1: string;
  city: string;
  state: string;
  zipCode: string;
  password: string;
  termsAccepted: boolean;
};

type FormErrors = Partial<Record<keyof FormState | 'general', string>>;

// ── Helpers ──────────────────────────────────────────────
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function FieldError({ id, msg }: { id?: string; msg?: string }) {
  if (!msg) return null;
  return (
    <p id={id} className="text-[11px] text-fg-red-muted flex items-center gap-1 mt-0.5" role="alert">
      <AlertCircle size={12} />
      {msg}
    </p>
  );
}

// ── Component ────────────────────────────────────────────
export default function AccountForm({ role, onSuccess }: Props) {
  const [searchParams] = useSearchParams();
  const referralRef = searchParams.get('ref') || undefined;
  const { setUser } = useAuth();
  const { t } = useTranslation();

  // Form data
  const [form, setForm] = useState<FormState>({
    firstName: '',
    lastName: '',
    businessName: '',
    email: '',
    phone: '',
    country: detectCountryFromLocale(),
    addressLine1: '',
    city: '',
    state: '',
    zipCode: '',
    password: '',
    termsAccepted: false,
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [avatarFile, setAvatarFile] = useState<File | null>(null);

  // OTP state
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [registrationToken, setRegistrationToken] = useState('');

  // Email availability
  const [emailAvailable, setEmailAvailable] = useState<boolean | null>(null);

  // Loading states
  const [submitting, setSubmitting] = useState(false);

  // ── Field setter ───────────────────────────────────────
  const set = useCallback((field: keyof FormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: '' }));
  }, []);

  // ── Check email availability on blur ───────────────────
  // /auth/check-email is behind verifyCaptcha. When the server enables the
  // check, the widget shows under the email field; the lookup waits for a
  // token (single-use, consumed after each lookup). The lookup is advisory:
  // registration itself still rejects a taken email.
  const captcha = useCaptcha();
  const [captchaHint, setCaptchaHint] = useState('');
  const pendingEmailCheck = useRef(false);
  const checkEmail = useCallback(async () => {
    if (!form.email || !EMAIL_RE.test(form.email)) return;
    setCaptchaHint('');
    if (captcha.enabled) {
      if (captcha.unavailable) { setCaptchaHint(t('register.captcha.unavailable')); return; }
      if (!captcha.token) {
        pendingEmailCheck.current = true;
        setCaptchaHint(t('register.captcha.required'));
        return;
      }
    }
    pendingEmailCheck.current = false;
    try {
      const { data } = await api.post('/auth/check-email', { email: form.email.trim().toLowerCase(), ...captcha.payload });
      setEmailAvailable(data.available);
      if (!data.available) {
        setErrors((prev) => ({ ...prev, email: t('register.emailTaken') }));
      }
    } catch (err: any) {
      if (err?.response?.status === 409) {
        setEmailAvailable(false);
        setErrors((prev) => ({ ...prev, email: t('register.emailTaken') }));
      } else if (isCaptchaError(err)) {
        setEmailAvailable(null);
        setCaptchaHint(t(captcha.enabled ? 'register.captcha.failed' : 'register.captcha.required'));
        pendingEmailCheck.current = true;
        // The server now requires a check this page did not know about.
        if (!captcha.enabled) captcha.reload();
      } else {
        setEmailAvailable(null);
      }
    } finally {
      if (captcha.enabled) captcha.consume();
    }
  }, [form.email, t, captcha]);

  // A lookup that was waiting for the bot check runs once a token arrives.
  useEffect(() => {
    if (captcha.token && pendingEmailCheck.current) void checkEmail();
  }, [captcha.token, checkEmail]);

  // ── Send OTP with real form values ─────────────────────
  const sendOtp = useCallback(async (formData: FormState): Promise<string | null> => {
    const endpoint = role === 'helper' ? '/helper-registration/start' : '/auth/register/start';
    // For countries whose region is a free-text input we keep the raw casing;
    // for known region-list countries (US, CA, AU, IN, GB, DE, FR) we normalize to uppercase.
    const stateValue = hasRegions(formData.country)
      ? formData.state.trim().toUpperCase()
      : formData.state.trim();
    const res = await api.post(endpoint, {
      email: formData.email.trim().toLowerCase(),
      password: formData.password,
      firstName: formData.firstName.trim(),
      lastName: formData.lastName.trim(),
      phone: formData.phone.trim(),
      country: formData.country,
      addressLine1: formData.addressLine1.trim(),
      city: formData.city.trim(),
      state: stateValue,
      zip: formData.zipCode.trim(),
      ageConfirmed: true,
      ...(referralRef ? { ref: referralRef } : {}),
    });
    const token: string = res.data.token;

    if (role === 'customer') {
      await api.post('/auth/register/accept-terms', {
        token,
        termsAccepted: true,
        privacyAccepted: true,
        brokerAccepted: true,
        electronicSignature: {
          firstName: formData.firstName.trim(),
          lastName: formData.lastName.trim(),
          date: new Date().toISOString(),
        },
      });
    } else {
      // Review P2-477: helpers record terms consent on the pending
      // registration before the OTP step; the account is created with it.
      await api.post('/helper-registration/registration-terms', { token, accepted: true });
    }

    return token;
  }, [role, referralRef]);

  // ── OTP complete ──────────────────────────────────────
  const handleOtpComplete = useCallback(async (code: string) => {
    try {
      const endpoint = role === 'helper' ? '/helper-registration/verify-otp' : '/auth/register/verify-otp';
      const { data } = await api.post(endpoint, { token: registrationToken, otp: code });
      persistSessionPayload(data);
      if (data.user) {
        setUser(data.user);
      }
      setOtpVerified(true);
      toast.success(t('register.verifiedToast'));
      setTimeout(() => onSuccess(), 1200);
    } catch (err: any) {
      toast.error(err.response?.data?.error || t('errors.invalidCode'));
      setOtpDigits(['', '', '', '', '', '']);
    }
  }, [registrationToken, role, setUser, onSuccess, t]);

  // ── Resend OTP ────────────────────────────────────────
  const handleResendOtp = useCallback(async () => {
    try {
      const endpoint = role === 'helper' ? '/helper-registration/send-otp' : '/auth/register/resend-otp';
      const payload = role === 'helper'
        ? { email: form.email.trim().toLowerCase() }
        : { token: registrationToken };
      await api.post(endpoint, payload);
      setOtpDigits(['', '', '', '', '', '']);
      toast.success(t('register.newCodeSent'));
    } catch {
      toast.error(t('register.resendFailed'));
    }
  }, [role, form.email, registrationToken, t]);

  // ── Validation ────────────────────────────────────────
  const validate = (): boolean => {
    const e: FormErrors = {};
    if (!form.firstName.trim()) e.firstName = t('register.errorFirstName');
    if (!form.lastName.trim()) e.lastName = t('register.errorLastName');
    if (!form.email.trim() || !EMAIL_RE.test(form.email)) e.email = t('register.errorEmail');
    if (emailAvailable === false) e.email = t('register.emailTaken');
    const phoneDigits = form.phone.replace(/\D/g, '');
    if (phoneDigits.length < 7) e.phone = t('register.errorPhone');
    if (!form.country) e.country = t('register.errorCountry');
    if (!form.addressLine1.trim()) e.addressLine1 = t('register.errorStreet');
    if (!form.city.trim()) e.city = t('register.errorCity');
    if (!form.state.trim()) e.state = t('register.errorState');
    const z = form.zipCode.trim();
    if (hasPostalCode(form.country)) {
      if (!z) e.zipCode = t('register.errorZip');
      else if (!PostalCodeInput.isValid(form.country, z)) e.zipCode = t('register.errorZipInvalid');
    }
    if (scorePassword(form.password) < 3) e.password = t('register.errorPassword');
    if (!form.termsAccepted) e.termsAccepted = t('register.errorTerms');
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  // ── Submit ────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;

    setSubmitting(true);
    try {
      if (!otpSent) {
        const token = await sendOtp(form);
        if (token) {
          setRegistrationToken(token);
          setOtpSent(true);
          toast.success(t('register.codeSentToast'));
        }
        setSubmitting(false);
        return;
      }

      if (!otpVerified) {
        toast.error(t('register.errorOtp'));
        setSubmitting(false);
        return;
      }

      onSuccess();
    } catch (err: any) {
      const msg = err.response?.data?.error || err.response?.data?.message || t('register.registrationFailed');
      setErrors({ general: msg });
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  // ── Shared input classes ──────────────────────────────
  const inputBase =
    'w-full py-3 bg-surf-gray-800/50 border border-line-gray-700 rounded-lg text-fg-white text-sm placeholder:text-fg-gray-muted transition-all hover:border-line-gray-600 focus:outline-none focus:border-line-orange-500 focus:ring-2 focus:ring-line-orange-500/55';
  const inputWithIcon = `${inputBase} ps-10 pe-3`;

  return (
    <form onSubmit={handleSubmit} noValidate>
      {/* Heading */}
      <div className="pt-5 px-6">
        <h1
          className="text-2xl md:text-3xl font-bold text-fg-white"
          style={{ fontFamily: "'Instrument Serif', Georgia, serif", letterSpacing: '-0.02em' }}
        >
          {t('register.createAccount')}
        </h1>
        <p className="text-xs text-fg-gray-muted mt-1 mb-6 leading-relaxed">
          {t('register.tagline')}
        </p>
      </div>

      <div className="px-6 pb-6">
        {/* General error */}
        {errors.general && (
          <div className="mb-4 p-3 bg-red-500/12 border border-line-red-700/90 rounded-lg text-fg-red text-sm" role="alert">
            {errors.general}
          </div>
        )}

        {/* Avatar */}
        <AvatarUpload onFileSelect={setAvatarFile} />

        <div className="flex flex-col gap-4">
          {/* ── Name row ─────────────────────────────── */}
          <div className="grid grid-cols-2 gap-3 max-[400px]:grid-cols-1">
            <div className="flex flex-col gap-1">
              <label htmlFor="firstName" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                {t('register.firstName')}
              </label>
              <input
                id="firstName"
                type="text"
                value={form.firstName}
                onChange={(e) => set('firstName', e.target.value)}
                className={`${inputBase} px-3 ${errors.firstName ? 'border-line-red-500 bg-red-500/11' : ''}`}
                placeholder={t('register.firstNamePlaceholder')}
                autoComplete="given-name"
                required
                aria-invalid={!!errors.firstName}
                aria-describedby={errors.firstName ? 'err-firstName' : undefined}
              />
              <FieldError id="err-firstName" msg={errors.firstName} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="lastName" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                {t('register.lastName')}
              </label>
              <input
                id="lastName"
                type="text"
                value={form.lastName}
                onChange={(e) => set('lastName', e.target.value)}
                className={`${inputBase} px-3 ${errors.lastName ? 'border-line-red-500 bg-red-500/11' : ''}`}
                placeholder={t('register.lastNamePlaceholder')}
                autoComplete="family-name"
                required
                aria-invalid={!!errors.lastName}
                aria-describedby={errors.lastName ? 'err-lastName' : undefined}
              />
              <FieldError id="err-lastName" msg={errors.lastName} />
            </div>
          </div>

          {/* ── Business name (optional) ─────────────── */}
          <div className="flex flex-col gap-1">
            <label htmlFor="bizName" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
              {t('register.businessName')} <span className="font-normal text-fg-gray-muted normal-case tracking-normal ms-1">{t('register.optional')}</span>
            </label>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-gray-muted pointer-events-none">
                <Briefcase size={16} />
              </span>
              <input
                id="bizName"
                type="text"
                value={form.businessName}
                onChange={(e) => set('businessName', e.target.value)}
                className={inputWithIcon}
                placeholder={t('register.businessNamePlaceholder')}
                autoComplete="organization"
              />
            </div>
          </div>

          {/* ── Email ────────────────────────────────── */}
          <div className="flex flex-col gap-1">
            <label htmlFor="email" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
              {t('register.emailAddress')}
            </label>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-gray-muted pointer-events-none">
                <Mail size={16} />
              </span>
              <input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => set('email', e.target.value)}
                onBlur={checkEmail}
                className={`${inputWithIcon} ${errors.email ? 'border-line-red-500 bg-red-500/11' : ''}`}
                placeholder="you@example.com"
                autoComplete="email"
                required
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? 'err-email' : undefined}
              />
            </div>
            {emailAvailable === true && !errors.email && (
              <p className="text-[11px] text-fg-green-muted mt-0.5">{t('register.emailAvailable')}</p>
            )}
            <FieldError id="err-email" msg={errors.email} />
            {captcha.siteKey && (
              <div className="mt-1 flex flex-col gap-1">
                <span className="text-[11px] text-fg-gray-muted">{t('register.captcha.label')}</span>
                <TurnstileWidget {...captcha.widgetProps} />
              </div>
            )}
            {captchaHint && <p className="text-[11px] text-fg-amber-muted mt-0.5" role="status">{captchaHint}</p>}
          </div>

          {/* ── Email verification ────────────────────── */}
          {otpSent && !otpVerified && (
            <div className="px-3 py-3 rounded-lg bg-surf-gray-800/40 border border-line-gray-700/80 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-fg-green-muted font-medium flex items-center gap-1.5">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                  {t('register.codeSent')}
                </span>
                <button type="button" onClick={handleResendOtp} className="text-[11px] text-fg-orange-muted hover:opacity-80 transition-opacity">
                  {t('register.resend')}
                </button>
              </div>
              <OTPInput value={otpDigits} onChange={setOtpDigits} onComplete={handleOtpComplete} />
            </div>
          )}

          {otpVerified && (
            <div className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-green-500/11 border border-line-green-700/65 text-xs text-fg-green-muted font-medium">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
              {t('register.emailVerified')}
            </div>
          )}

          {/* ── Phone ───────────────────────────────── */}
          <div className="flex flex-col gap-1">
            <label htmlFor="phone" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
              {t('register.phone')}
            </label>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-gray-muted pointer-events-none">
                <Phone size={16} />
              </span>
              <input
                id="phone"
                type="tel"
                value={form.phone}
                onChange={(e) => set('phone', e.target.value)}
                className={`${inputWithIcon} ${errors.phone ? 'border-line-red-500 bg-red-500/11' : ''}`}
                placeholder="+1 (555) 000-0000"
                autoComplete="tel"
                required
                aria-invalid={!!errors.phone}
                aria-describedby={errors.phone ? 'err-phone' : undefined}
              />
            </div>
            <FieldError id="err-phone" msg={errors.phone} />
          </div>

          {/* ── Address (structured, country-aware) ───────────────── */}
          <div className="flex flex-col gap-3">
            <span className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
              {t('register.addressSection')}
            </span>
            {/* Country selector first so downstream region/postal can adapt */}
            <div className="flex flex-col gap-1">
              <label htmlFor="country" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                {t('register.country', 'Country')}
              </label>
              <CountrySelect
                id="country"
                value={form.country}
                onChange={(c) => {
                  // Reset state/zip when country changes to avoid stale cross-country values
                  setForm((prev) => ({ ...prev, country: c, state: '', zipCode: '' }));
                  setErrors((prev) => ({ ...prev, country: '', state: '', zipCode: '' }));
                }}
                className={`${inputBase} px-3 ${errors.country ? 'border-line-red-500 bg-red-500/11' : ''}`}
                aria-invalid={!!errors.country}
              />
              <FieldError id="err-country" msg={errors.country} />
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="addressLine1" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                {t('register.streetAddress')}
              </label>
              <AddressAutocomplete
                id="addressLine1"
                value={form.addressLine1}
                onChange={(value) => set('addressLine1', value)}
                onSelect={(place) => {
                  setForm((prev) => ({
                    ...prev,
                    addressLine1: place.addressLine1 || place.display,
                    city: place.city || prev.city,
                    state: place.state || prev.state,
                    zipCode: place.zip || prev.zipCode,
                    country: place.country || prev.country,
                  }));
                  setErrors((prev) => ({ ...prev, addressLine1: '', city: '', state: '', zipCode: '', country: '' }));
                }}
                inputClassName={`${inputWithIcon} ${errors.addressLine1 ? 'border-line-red-500 bg-red-500/11' : ''}`}
                placeholder={t('register.streetPlaceholder')}
                autoComplete="address-line1"
                required
                ariaLabel={t('register.streetAddress')}
                leading={<MapPin size={16} />}
              />
              <FieldError id="err-addressLine1" msg={errors.addressLine1} />
            </div>
            <div className="grid grid-cols-2 gap-3 max-[400px]:grid-cols-1">
              <div className="flex flex-col gap-1">
                <label htmlFor="city" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                  {t('register.city')}
                </label>
                <input
                  id="city"
                  type="text"
                  value={form.city}
                  onChange={(e) => set('city', e.target.value)}
                  className={`${inputBase} px-3 ${errors.city ? 'border-line-red-500 bg-red-500/11' : ''}`}
                  placeholder={t('register.cityPlaceholder')}
                  autoComplete="address-level2"
                  required
                  aria-invalid={!!errors.city}
                  aria-describedby={errors.city ? 'err-city' : undefined}
                />
                <FieldError id="err-city" msg={errors.city} />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="state" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                  {getRegionLabel(form.country)}
                </label>
                <RegionInput
                  id="state"
                  country={form.country}
                  value={form.state}
                  onChange={(v) => set('state', v)}
                  className={`${inputBase} px-3 ${errors.state ? 'border-line-red-500 bg-red-500/11' : ''}`}
                  required
                  aria-invalid={!!errors.state}
                  aria-describedby={errors.state ? 'err-state' : undefined}
                />
                <FieldError id="err-state" msg={errors.state} />
              </div>
            </div>
            {hasPostalCode(form.country) && (
              <div className="flex flex-col gap-1 max-w-[240px]">
                <label htmlFor="zipCode" className="text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted">
                  {t('register.zipCode')}
                </label>
                <PostalCodeInput
                  id="zipCode"
                  country={form.country}
                  value={form.zipCode}
                  onChange={(v) => set('zipCode', v)}
                  className={`${inputBase} px-3 ${errors.zipCode ? 'border-line-red-500 bg-red-500/11' : ''}`}
                  required
                  aria-invalid={!!errors.zipCode}
                  aria-describedby={errors.zipCode ? 'err-zipCode' : undefined}
                />
                <FieldError id="err-zipCode" msg={errors.zipCode} />
              </div>
            )}
          </div>

          {/* ── Password ────────────────────────────── */}
          <PasswordField
            value={form.password}
            onChange={(val) => set('password', val)}
            error={errors.password}
          />

          {/* ── Terms ───────────────────────────────── */}
          <div className="flex gap-3 items-start pt-3">
            <button
              type="button"
              role="checkbox"
              aria-checked={form.termsAccepted}
              onClick={() => set('termsAccepted', !form.termsAccepted)}
              className={`w-[18px] h-[18px] rounded border-[1.5px] shrink-0 mt-0.5 flex items-center justify-center transition-all ${
                form.termsAccepted
                  ? 'bg-orange-500 border-line-orange-500'
                  : 'bg-surf-gray-800 border-line-gray-600 hover:border-gray-500'
              }`}
            >
              {form.termsAccepted && (
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="2 6 5 9 10 3" />
                </svg>
              )}
            </button>
            <p className="text-xs text-fg-gray-muted leading-relaxed">
              {t('register.termsText')}{' '}
              <Link to="/terms" target="_blank" className="text-fg-orange-muted hover:underline">{t('register.termsLink')}</Link>
              {' '}{t('common.and')}{' '}
              <Link to="/privacy" target="_blank" className="text-fg-orange-muted hover:underline">{t('register.privacyLink')}</Link>.
              {' '}{t('register.termsConsent')}
            </p>
          </div>
          <FieldError msg={errors.termsAccepted} />
        </div>

        {/* ── Submit ──────────────────────────────────── */}
        <button
          type="submit"
          disabled={submitting}
          className="w-full flex items-center justify-center gap-2 py-3 mt-5 bg-solid-orange hover:bg-solid-orange-hover active:bg-solid-orange-hover text-on-solid font-semibold rounded-lg shadow-lg shadow-orange-500/20 transition-all disabled:opacity-85 disabled:cursor-not-allowed"
        >
          {submitting ? (
            <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
          ) : (
            <>
              {otpVerified ? t('register.proceedButton') : otpSent ? t('register.verifyButton') : t('register.createButton')}
              <ChevronRight size={16} />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
