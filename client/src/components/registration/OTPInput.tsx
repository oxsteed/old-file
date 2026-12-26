// client/src/components/registration/OTPInput.tsx
// Compact single-field OTP input with wide tracking.
// Replaces the 6-box layout that was eating too much vertical space.

import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

interface Props {
  value: string[];            // ['', '', '', '', '', '']
  onChange: (val: string[]) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  className?: string;
  describedBy?: string;
  invalid?: boolean;
  normalizeDigits?: (value: string) => string;
}

export default function OTPInput({ value, onChange, onComplete, disabled, className, describedBy, invalid, normalizeDigits }: Props) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const displayValue = value.join('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = normalizeDigits ? normalizeDigits(e.target.value) : e.target.value.replace(/\D/g, '').slice(0, 6);
    const digits = raw.split('');
    const next = Array(6).fill('');
    digits.forEach((d, i) => { next[i] = d; });
    onChange(next);

    if (digits.length === 6) {
      onComplete?.(raw);
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const text=e.clipboardData.getData('text');
    const pasted = normalizeDigits ? normalizeDigits(text) : text.replace(/\D/g, '').slice(0, 6);
    if (!pasted.length) return;
    const next = Array(6).fill('');
    pasted.split('').forEach((d, i) => { next[i] = d; });
    onChange(next);
    if (pasted.length === 6) onComplete?.(pasted);
  };

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      autoComplete="one-time-code"
      dir="ltr"
      maxLength={6}
      value={displayValue}
      disabled={disabled}
      onChange={handleChange}
      onPaste={handlePaste}
      placeholder="000000"
      autoFocus
      className={className || 'w-full h-11 text-center text-xl font-semibold tracking-[0.4em] border border-line-gray-700 rounded-lg bg-surf-gray-800/50 text-fg-white placeholder:text-fg-gray-muted caret-orange-500 transition-all focus:outline-none focus:border-line-orange-500 focus:ring-2 focus:ring-line-orange-500/55 disabled:opacity-85'}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      aria-label={t('register.otpInputAria')}
    />
  );
}
