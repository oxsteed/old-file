import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { applyFeatureBulk, applySectorBulk, previewFeatureBulk, previewSectorBulk } from '../../../api/accessControl';
import { bulkNumbers } from '../../lib/sectorModel';
import { validReason } from '../../lib/accessControlModel';
import {
  K, LEVEL_CHIP, Note, btnGhost, btnSolid, errorText, input, kicker, muted, panel,
} from './ui';

/**
 * Confirm a bulk level change. Loads the server preview first so the admin
 * sees exactly what applies now, what waits for a second admin and which
 * licensed items are held back. A reason is required.
 */
export default function BulkConfirmDialog({ t, kind, keys, level, fromLevel, name, onDone, onClose }) {
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const [reason, setReason] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const load = kind === 'sector' ? previewSectorBulk : previewFeatureBulk;
    load(keys, level).then((p) => { if (live) setPreview(p); }).catch((err) => { if (live) setError(errorText(t, err)); });
    return () => { live = false; };
  }, [kind, keys, level, t]);

  const n = bulkNumbers(preview);
  const needsAck = n.heldBack > 0 || n.pending > 0;
  const nothing = preview && n.apply + n.pending === 0;
  const itemName = (key) => name(key);
  const plural = kind === 'sector' ? 'sectors' : 'features';

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const apply = kind === 'sector' ? applySectorBulk : applyFeatureBulk;
      const result = await apply(keys, level, reason.trim());
      onDone?.(result);
      onClose();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center overflow-y-auto bg-surf-slate-900/45 p-4 pt-[8vh]" role="dialog" aria-modal="true" aria-labelledby="bulk-title" data-testid="bulk-confirm">
      <div className={`${panel} w-full max-w-[640px] p-6 shadow-[0_24px_60px_rgba(15,23,42,0.35)]`}>
        <p className={kicker}>{t(`${K}.bulk.confirmKicker`)}</p>
        <h2 id="bulk-title" className="mt-1 text-xl font-bold text-gray-900 dark:text-white">
          {t(`${K}.bulk.confirmTitle.${plural}`, { count: keys.length, level: t(`accessControl.level.${level}`) })}
        </h2>
        <p className={`mt-1 text-sm ${muted}`}>{t(`${K}.bulk.confirmLead.${plural}`, { count: keys.length, level: t(`accessControl.level.${level}`) })}</p>

        <div className="mt-3 flex items-center gap-2 text-xs font-bold">
          {fromLevel ? <span className={`rounded-md px-2 py-1 ${LEVEL_CHIP[fromLevel]}`}>{t(`accessControl.level.${fromLevel}`)}</span> : <span className={`rounded-md px-2 py-1 ${LEVEL_CHIP.locked}`}>{t(`${K}.bulk.mixed`)}</span>}
          <ArrowRight className="h-4 w-4 text-fg-gray-muted rtl:rotate-180" aria-hidden="true" />
          <span className={`rounded-md px-2 py-1 ${LEVEL_CHIP[level]}`}>{t(`accessControl.level.${level}`)}</span>
        </div>

        {!preview && !error ? <p className={`mt-4 text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
        {preview ? (
          <table className="mt-4 w-full text-[13px]">
            <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
              <Row label={t(`${K}.bulk.rows.apply.${plural}`)} value={n.apply} />
              {kind === 'sector' ? <Row label={t(`${K}.bulk.rows.featuresChanged`)} value={n.featuresChanged} /> : null}
              <Row label={t(`${K}.bulk.rows.skipped`)} value={n.skipped} hint={n.skipped ? t(`${K}.bulk.rows.skippedHint`) : null} />
              <Row label={t(`${K}.bulk.rows.heldBack`)} value={n.heldBack} strong={n.heldBack > 0} />
              <Row
                label={t(`${K}.bulk.rows.pending`)}
                value={n.pending ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">{t(`${K}.bulk.rows.pendingCount`, { count: n.pending })}</span> : 0}
              />
            </tbody>
          </table>
        ) : null}

        {n.heldBack > 0 ? (
          <Note tone="warn" className="mt-4">
            <p><b>{t(`${K}.bulk.heldBackTitle`, { count: n.heldBack })}</b> {t(`${K}.bulk.heldBackBody`)}</p>
            <ul className="mt-1 list-disc ps-5">
              {n.heldBackKeys.slice(0, 6).map((k) => <li key={k}>{t(`accessControl.features.${k}`, { defaultValue: k })}</li>)}
            </ul>
          </Note>
        ) : null}
        {n.pending > 0 ? (
          <Note tone="info" className="mt-3">
            <b>{n.pendingKeys.map(itemName).join(', ')}</b> {t(`${K}.bulk.pendingBody`)}
          </Note>
        ) : null}

        <label htmlFor="bulk-reason" className="mt-4 block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.bulk.reason`)}</label>
        <textarea id="bulk-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={`mt-1 ${input}`} placeholder={t(`${K}.bulk.reasonPlaceholder`)} />
        {needsAck ? (
          <label className="mt-3 flex items-start gap-2 text-[13px] text-gray-800 dark:text-gray-200">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5 h-4 w-4 accent-orange-700" />
            <span>{t(`${K}.bulk.ack`, { heldBack: n.heldBack, pending: n.pending })}</span>
          </label>
        ) : null}
        {error ? <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-2.5 text-sm text-red-700 dark:text-red-300">{error}</p> : null}

        <div className="mt-5 flex items-center justify-between gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>{t(`${K}.confirm.cancel`)}</button>
          <button
            type="button"
            className={btnSolid}
            disabled={!preview || nothing || busy || !validReason(reason) || (needsAck && !ack)}
            onClick={submit}
            data-testid="bulk-submit"
          >
            {n.pending ? t(`${K}.bulk.ctaPending`) : t(`${K}.bulk.ctaApply`, { count: n.apply })}
          </button>
        </div>
        {preview && n.pending ? <p className={`mt-2 text-[11.5px] ${muted}`}>{t(`${K}.bulk.footnote`, { count: n.apply, pending: n.pending })}</p> : null}
      </div>
    </div>
  );
}

function Row({ label, value, hint, strong = false }) {
  return (
    <tr>
      <td className="py-2 pe-3 text-gray-700 dark:text-gray-300">{label}{hint ? <span className="block text-[11px] text-fg-gray-muted">{hint}</span> : null}</td>
      <td className={`py-2 text-gray-900 dark:text-white ${strong ? 'font-extrabold' : 'font-bold'}`}>{value}</td>
    </tr>
  );
}
