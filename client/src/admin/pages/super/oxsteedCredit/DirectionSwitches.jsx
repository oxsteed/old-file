import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../lib/creditErrors';
import { dateTime } from './shared';

// #76 (D-1474): partial kill switches. Pause only money coming in (card,
// bank and restaurant loads) or only money going out (cash-outs), without
// freezing the whole rail. Every change needs a reason and is audited;
// resuming asks for the admin step-up like the full rail unfreeze.
const ICONS = { money_in: ArrowDownToLine, cash_out: ArrowUpFromLine };

function DirectionCard({ row, busy, onToggle }) {
  const { t } = useTranslation('credit');
  const [reason, setReason] = useState('');
  const Icon = ICONS[row.direction] || ArrowDownToLine;
  const submit = async (event) => {
    event.preventDefault();
    if (!reason.trim()) return;
    const ok = await onToggle(row, reason.trim());
    if (ok) setReason('');
  };
  return (
    <form onSubmit={submit} className={`rounded-xl border p-4 ${row.frozen ? 'border-red-500/30 bg-red-950/15' : 'border-gray-200 dark:border-gray-800'}`} data-direction={row.direction}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-orange-500" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t(`creditPay.directions.${row.direction}.title`)}</h3>
          <p className="mt-1 text-xs leading-5 text-gray-600 dark:text-gray-400">{t(`creditPay.directions.${row.direction}.detail`)}</p>
          <p className={`mt-2 text-xs font-semibold ${row.frozen ? 'text-red-500 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300'}`} role="status">
            {row.frozen ? t('creditPay.directions.paused') : t('creditPay.directions.open')}
          </p>
          {row.frozen && row.freeze ? (
            <p className="mt-1 text-[11px] text-gray-600 dark:text-gray-400">
              {t('creditPay.directions.pausedBecause', { reason: row.freeze.reason || '—', date: dateTime(row.freeze.frozenAt) })}
            </p>
          ) : null}
        </div>
      </div>
      <label className="mt-3 block">
        <span className="mb-1 block text-xs font-semibold text-gray-500">{t('adminRequiredAuditReason')}</span>
        <input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1000} className="min-h-[44px] w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-2 text-sm text-gray-900 dark:text-white outline-none focus:border-amber-300" />
      </label>
      <button type="submit" disabled={busy || !reason.trim()} className={`mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-4 text-sm font-semibold text-[#fff] disabled:opacity-50 ${row.frozen ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-red-600 hover:bg-red-500'}`}>
        {row.frozen ? t('creditPay.directions.resume') : t('creditPay.directions.pause')}
      </button>
    </form>
  );
}

export default function DirectionSwitches() {
  const { t } = useTranslation('credit');
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      const response = await adminApi.get('/admin/super/oxsteed-credit/rail/directions');
      setRows(response.data?.directions || []);
    } catch (err) {
      setRows([]);
      setMessage({ tone: 'error', text: safeCreditErrorMessage(err, t('adminLoadFailed')) });
    }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const toggle = async (row, reason) => {
    setBusy(true);
    setMessage(null);
    try {
      await adminApi.post(`/admin/super/oxsteed-credit/rail/directions/${row.direction}/${row.frozen ? 'unfreeze' : 'freeze'}`, { reason });
      setMessage({ tone: 'ok', text: row.frozen ? t('creditPay.directions.resumed') : t('creditPay.directions.pausedNotice') });
      await load();
      return true;
    } catch (err) {
      setMessage({ tone: 'error', text: safeCreditErrorMessage(err, t('creditPay.directions.failed')) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-[#111318] p-4 sm:p-5" aria-labelledby="credit-direction-heading" data-testid="credit-direction-switches">
      <h2 id="credit-direction-heading" className="text-lg font-semibold text-gray-900 dark:text-white">{t('creditPay.directions.title')}</h2>
      <p className="mt-1 text-xs leading-5 text-gray-600 dark:text-gray-400">{t('creditPay.directions.intro')}</p>
      {message ? <p role={message.tone === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${message.tone === 'error' ? 'text-red-500 dark:text-red-300' : 'text-emerald-700 dark:text-emerald-300'}`}>{message.text}</p> : null}
      {!rows ? <p className="mt-3 text-sm text-gray-500">{t('creditPay.directions.loading')}</p> : (
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {rows.map((row) => <DirectionCard key={row.direction} row={row} busy={busy} onToggle={toggle} />)}
        </div>
      )}
    </section>
  );
}
