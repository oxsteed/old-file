// client/src/components/registration/PasswordField.tsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock, Eye, EyeOff } from 'lucide-react';

interface Props {
  value: string;
  onChange: (val: string) => void;
  error?: string;
  signupPolicy?: boolean;
  inputClassName?: string;
  labelClassName?: string;
}

export function scorePassword(pw: string): number {
  let s = 0;
  if (pw.length >= 8) s++;
  if (/[A-Z]/.test(pw)) s++;
  if (/[0-9]/.test(pw)) s++;
  if (/[^A-Za-z0-9]/.test(pw)) s++;
  return s;
}

const LEVEL_COLORS = [
  'bg-red-500',     // Weak
  'bg-yellow-500',  // Fair
  'bg-blue-500',    // Good
  'bg-green-500',   // Strong
];

export default function PasswordField({ value, onChange, error, signupPolicy = false, inputClassName, labelClassName }: Props) {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const [focused, setFocused] = useState(false);
  const score = scorePassword(value);

  const LEVELS = [
    t('register.passwordWeak'),
    t('register.passwordFair'),
    t('register.passwordGood'),
    t('register.passwordStrong'),
  ];

  const REQS = [
    { id: 'len',     label: t('register.reqMinLength'), test: (p: string) => p.length >= 8 },
    { id: 'upper',   label: t('register.reqUppercase'), test: (p: string) => /[A-Z]/.test(p) },
    { id: 'num',     label: t('register.reqNumber'),    test: (p: string) => /[0-9]/.test(p) },
    { id: 'special', label: t('register.reqSpecial'),   test: (p: string) => /[^A-Za-z0-9]/.test(p) },
  ];

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="password" className={labelClassName || 'text-[11px] font-semibold tracking-wide uppercase text-fg-gray-muted'}>
        {t('register.passwordLabel')}
      </label>

      {/* Input with icon + toggle */}
      <div className="relative">
        <span className="absolute start-3 top-1/2 -translate-y-1/2 text-fg-gray-muted pointer-events-none">
          <Lock size={16} />
        </span>
        <input
          id="password"
          name="password"
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          placeholder={t('register.passwordPlaceholder')}
          autoComplete="new-password"
          required
          aria-invalid={!!error}
          maxLength={signupPolicy ? 128 : undefined}
          aria-describedby={[signupPolicy && 'signup-password-help', error && 'err-password'].filter(Boolean).join(' ') || undefined}
          className={inputClassName || `w-full py-3 ps-10 pe-12 bg-surf-gray-800/50 border rounded-lg text-fg-white text-sm placeholder:text-fg-gray-muted transition-all focus:outline-none focus:border-line-orange-500 focus:ring-2 focus:ring-line-orange-500/55 ${
            error ? 'border-line-red-500 bg-red-500/11' : 'border-line-gray-700 hover:border-line-gray-600'
          }`}
        />
        <button
          type="button"
          onClick={() => setShow(!show)}
          className="absolute end-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-fg-gray-muted hover:bg-surf-gray-700 hover:text-fg-gray transition-colors"
          aria-label={show ? t('register.hidePassword') : t('register.showPassword')} data-track-private
        >
          {show ? <EyeOff size={16} /> : <Eye size={16} />}
        </button>
      </div>

      {/* Strength meter - shows on focus */}
      {signupPolicy && <p id="signup-password-help" className="signup-help">{t('signupUpgrade.passwordHelp')}</p>}
      {!signupPolicy && (focused || value.length > 0) && (
        <div className="flex flex-col gap-1.5 mt-1">
          {/* Bars */}
          <div className="flex gap-1">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={`flex-1 h-[3px] rounded-full transition-colors duration-300 ${
                  i < score ? LEVEL_COLORS[score - 1] : 'bg-surf-gray-700'
                }`}
              />
            ))}
          </div>
          {value.length > 0 && (
            <span className="text-[11px] text-fg-gray-muted">{LEVELS[score - 1] || t('register.passwordTooShort')}</span>
          )}

          {/* Requirements */}
          <div className="flex flex-col gap-0.5">
            {REQS.map((req) => {
              const met = req.test(value);
              return (
                <div
                  key={req.id}
                  className={`flex items-center gap-2 text-[11px] transition-colors ${
                    met ? 'text-fg-green-muted' : 'text-fg-gray-muted'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
                      met ? 'bg-green-500' : 'bg-surf-gray-600'
                    }`}
                  />
                  {req.label}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Error */}
      {error && (
        <p id="err-password" className="text-[11px] text-fg-red-muted flex items-center gap-1 mt-0.5" role="alert">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          {error}
        </p>
      )}
    </div>
  );
}
