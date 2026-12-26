import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { submitLenderProof } from '../../api/lender';

export default function LenderProofUpload({ commitmentId, onSubmitted, onError }) {
  const { t } = useTranslation();
  const [file, setFile] = useState(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!file || !commitmentId || busy) return;
    setBusy(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      if (reference.trim()) formData.append('proofReference', reference.trim());
      const result = await submitLenderProof(commitmentId, formData);
      onSubmitted?.(result.commitment);
    } catch (e) {
      onError?.(e?.response?.data?.error || e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-4 space-y-3" onSubmit={submit}>
      <label className="block text-sm text-fg-gray-strong">
        {t('lender.proof.fileLabel')}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="mt-2 block w-full max-w-md text-sm text-fg-gray"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
          required
        />
      </label>
      <p className="text-xs text-fg-gray-muted">{t('lender.proof.fileHint')}</p>
      <label className="block text-sm text-fg-gray-strong">
        {t('lender.proof.referenceLabel')}
        <input
          type="text"
          maxLength={200}
          className="mt-2 w-full max-w-md rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder={t('lender.proof.referencePlaceholder')}
        />
      </label>
      <button
        type="submit"
        className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85"
        disabled={busy || !file}
      >
        {busy ? t('lender.common.loading') : t('lender.proof.submit')}
      </button>
    </form>
  );
}