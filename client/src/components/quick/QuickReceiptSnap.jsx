import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, Loader2 } from 'lucide-react';
import { parseReceiptQuick } from '../../api/quickCompose';
import './QuickCompose.css';

const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

/**
 * Quick create Q18: snap a receipt → vendor, total and date fill the open
 * expense form. Read by OxSteed's self-hosted vision model (the photo never
 * leaves OxSteed); the person checks the numbers and saves as usual.
 */
export default function QuickReceiptSnap({ onResult }) {
  const { t } = useTranslation();
  const fileRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ tone: '', text: '' });

  const read = async (file) => {
    if (!file) return;
    if (!String(file.type).startsWith('image/')) { setMessage({ tone: 'warn', text: t('quickCompose.photoType') }); return; }
    if (file.size > MAX_PHOTO_BYTES) { setMessage({ tone: 'warn', text: t('quickCompose.photoTooLarge', { name: file.name, mb: 8 }) }); return; }
    setBusy(true);
    setMessage({ tone: '', text: '' });
    try {
      const data = await parseReceiptQuick({ photo: file });
      if (!data?.amount && !data?.vendor && !data?.date) { setMessage({ tone: 'warn', text: t('quickReceipt.nothingFound') }); return; }
      onResult({ vendor: data.vendor || '', amount: data.amount ?? null, date: data.date || null });
      setMessage({ tone: 'ok', text: t('quickReceipt.filled') });
    } catch (err) {
      setMessage({ tone: 'warn', text: err?.response?.status === 503 ? t('quickReceipt.unavailable') : (err?.response?.data?.error || t('quickReceipt.failed')) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qc-receipt-snap">
      <button type="button" className="qc-btn qc-btn-ghost" disabled={busy} onClick={() => fileRef.current?.click()} data-track="ui.b6a19a91ff.1">
        {busy ? <Loader2 size={15} className="qc-spin" aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />} {t('quickReceipt.snap')}
      </button>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(event) => { read(event.target.files?.[0]); event.target.value = ''; }} />
      {message.text ? <p className={`qc-hint-line ${message.tone}`} role="status">{message.text}</p> : <p className="qc-hint-line">{t('quickReceipt.caveat')}</p>}
    </div>
  );
}
