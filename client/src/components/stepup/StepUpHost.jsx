import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { registerStepUpHost, settleStepUpRequest } from './stepUpPrompt';

// StepUpHost — the single in-app step-up modal for both app shells.
// Mounted once in the consumer App and once in admin AdminProviders;
// requestStepUpCode() (stepUpPrompt.js) drives it imperatively so
// non-component helpers like collectAdminActionStepup can collect a code
// without each page hand-rolling dialog state.
//
// Accessibility: role=dialog + aria-modal, labelled by title and
// described by body, initial focus on the code input, Tab focus trap,
// Escape and backdrop cancel, focus returns to the invoking control,
// body scroll locked while open. Light/dark via dark: variants and a
// bottom-sheet layout on small screens.
export default function StepUpHost() {
  const { t } = useTranslation();
  const [request, setRequest] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [verifying, setVerifying] = useState(false);
  const inputRef = useRef(null);
  const dialogRef = useRef(null);
  const returnFocusRef = useRef(null);

  useEffect(() => registerStepUpHost((next) => {
    returnFocusRef.current = document.activeElement;
    setCode('');
    setError('');
    setVerifying(false);
    setRequest(next);
  }), []);

  const settle = useCallback((value) => {
    if (!request) return;
    setRequest(null);
    settleStepUpRequest(request, value);
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target && typeof target.focus === 'function') {
      // Restore focus after the dialog unmounts.
      setTimeout(() => target.focus(), 0);
    }
  }, [request]);

  useEffect(() => {
    if (!request) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const id = setTimeout(() => inputRef.current?.focus(), 50);
    return () => {
      document.body.style.overflow = previousOverflow;
      clearTimeout(id);
    };
  }, [request]);

  useEffect(() => {
    if (!request) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape' && !verifying) {
        event.preventDefault();
        settle(null);
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusables = dialogRef.current.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, verifying, settle]);

  if (!request) return null;

  const submit = async (event) => {
    event.preventDefault();
    const trimmed = code.trim();
    if (!trimmed || verifying) return;
    if (typeof request.onVerify === 'function') {
      setVerifying(true);
      setError('');
      try {
        await request.onVerify(trimmed);
      } catch (err) {
        setError(err?.response?.data?.error || err?.message || t('stepUp.failed'));
        setVerifying(false);
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }
      setVerifying(false);
    }
    settle(trimmed);
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center p-0 sm:items-center sm:p-4">
      <div
        className="absolute inset-0 bg-black/60"
        aria-hidden="true"
        onClick={() => { if (!verifying) settle(null); }}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ox-stepup-title"
        aria-describedby="ox-stepup-body"
        className="relative w-full max-w-md rounded-t-2xl bg-white shadow-xl dark:bg-gray-900 sm:rounded-2xl"
      >
        <form onSubmit={submit} noValidate>
          <div className="px-6 py-5">
            <h2 id="ox-stepup-title" className="text-lg font-semibold text-gray-900 dark:text-white">
              {request.title || t('stepUp.title')}
            </h2>
            <p id="ox-stepup-body" className="mt-2 text-sm text-fg-gray dark:text-gray-300">
              {request.body || t('stepUp.body')}
            </p>
            <label className="mt-4 block text-start">
              <span className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-200">
                {request.codeLabel || t('stepUp.codeLabel')}
              </span>
              <input
                ref={inputRef}
                value={code}
                onChange={(event) => { setCode(event.target.value); setError(''); }}
                inputMode="numeric"
                autoComplete="one-time-code"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                maxLength={16}
                disabled={verifying}
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? 'ox-stepup-error' : undefined}
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-3 text-center font-mono text-lg tracking-widest text-gray-900 outline-none focus:border-line-orange-500 focus:ring-2 focus:ring-line-orange-500/75 disabled:opacity-85 dark:border-gray-700 dark:bg-gray-950 dark:text-white"
              />
            </label>
            {error && (
              <p id="ox-stepup-error" role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
          </div>
          <div className="flex flex-col-reverse gap-3 bg-gray-50 px-6 py-4 dark:bg-gray-950/60 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => settle(null)}
              disabled={verifying}
              className="min-h-11 rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-85 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              {request.cancelLabel || t('stepUp.cancel')}
            </button>
            <button
              type="submit"
              disabled={verifying || !code.trim()}
              className="min-h-11 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"
            >
              {verifying ? t('stepUp.verifying') : (request.submitLabel || t('stepUp.verify'))}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
