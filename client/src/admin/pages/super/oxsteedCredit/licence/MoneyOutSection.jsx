import { useRef, useState } from 'react';
import './CreditLicenceMoneySections.css';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { createStableIdempotencyKeyStore } from '../../../../../lib/idempotency';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, inputClass, requestOversight, useLicenceAction, useLicenceGet,
} from './licenceShared';
import { isCaseId, isCountry, isCurrency, licenceMoney, safeMinor, validResponseFields } from './moneyScope';

const STATUS_OPTIONS = ['pending_export', 'exported', 'paid', 'returned', 'canceled', ''];
const validInstructions = body => validResponseFields(body, ['instructions']);
const validHeld = body => validResponseFields(body, ['cashouts']);

export default function MoneyOutSection() {
  const { t, i18n } = useTranslation('credit');
  const [status, setStatus] = useState('pending_export');
  const [corridor, setCorridor] = useState({ countryCode: 'HT', currencyCode: 'HTG' });
  const [batch, setBatch] = useState(null);
  const instructions = useLicenceGet('/bank-payouts', { status: status || undefined, limit: 200 }, validInstructions);
  const held = useLicenceGet('/cashouts/held', { limit: 200 }, validHeld);
  const action = useLicenceAction();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const promptLock = useRef(false);
  const keys = useRef(createStableIdempotencyKeyStore());
  const canMutate = action.canWrite && action.guard() && !action.busy && !dialog;
  const corridorValid = isCountry(corridor.countryCode) && isCurrency(corridor.currencyCode);
  const fmt = (value, currency) => licenceMoney(value, currency, i18n.language);
  const heldValid = row => row.status === 'held_for_review' && isCaseId(row.id) && safeMinor(row.amount_minor) && isCurrency(row.currency);
  const bankValid = row => row.status === 'exported' && isCaseId(row.id) && safeMinor(row.amount_minor) && isCurrency(row.currency_code);
  const sameActor = row => !!row.first_confirmed_by && String(row.first_confirmed_by) === String(action.actorId);
  const statusText = value => value ? t(`adminLicence.status.${value}`, { defaultValue: value }) : '—';

  async function ask(read, config, run) {
    if (!canMutate || promptLock.current || (read && !read.isCurrent())) return;
    promptLock.current = true;
    try {
      const response = await requestDialog(config);
      if (response === null || !action.guard() || (read && !read.isCurrent())) return;
      await run(response);
    } finally { promptLock.current = false; }
  }

  const exportBatch = event => {
    event.preventDefault();
    if (!corridorValid) { action.setError(t('adminLicence.corridorInvalid')); return; }
    const scope = { ...corridor };
    return ask(null, {
      kind: 'confirm', title: t('adminLicence.exportBatch'),
      description: t('adminLicence.exportCorridorConfirm', { country: scope.countryCode, currency: scope.currencyCode }),
    }, async () => {
      const result = await action.run(() => adminApi.post(`${LICENCE_API}/bank-payouts/export`, scope), null);
      if (!action.guard()) return;
      if (!result) { instructions.reload(); return; }
      const body = result.data;
      const record = body?.batch;
      if (!isCaseId(record?.id) || !Number.isSafeInteger(record?.count) || record.count <= 0 || !safeMinor(record?.total_minor)) {
        action.setError(t('adminLicence.exportReviewRequired'));
      } else {
        setBatch({ ...record, ...scope, actorId: action.actorId });
        if (typeof body.csv !== 'string' || !body.csv.length) action.setError(t('adminLicence.exportReviewRequired'));
        else {
          try {
            const blob = new Blob([body.csv], { type: 'text/csv;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = body.filename || `oxsteed-payouts-${scope.countryCode}-${scope.currencyCode}-${record.id}.csv`;
            document.body.appendChild(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            action.setNotice(t('adminLicence.exported'));
          } catch {
            action.setError(t('adminLicence.exportReviewRequired'));
          }
        }
      }
      instructions.reload();
    });
  };

  const confirm = (row, outcome) => {
    if (!bankValid(row) || sameActor(row)) return;
    const scope = t('adminLicence.bankInstructionScope', { id: row.id, reference: row.payment_reference || '—', amount: fmt(row.amount_minor, row.currency_code), outcome: statusText(outcome) });
    const prior = row.first_confirmed_outcome ? t('adminLicence.bankPriorOutcome', { outcome: statusText(row.first_confirmed_outcome) }) : '';
    const conflict = row.first_confirmed_outcome && row.first_confirmed_outcome !== outcome ? t('adminLicence.bankConflictWarning') : '';
    return ask(instructions, {
      kind: 'text', title: outcome === 'paid' ? t('adminLicence.confirmPaid') : t('adminLicence.confirmReturned'),
      description: [scope, prior, conflict, t('adminLicence.confirmHelp')].filter(Boolean).join(' '),
      label: t('adminLicence.col.reference'), required: false, maxLength: 120,
    }, async bankReference => {
      const result = await action.run(() => adminApi.post(`${LICENCE_API}/bank-payouts/${encodeURIComponent(row.id)}/confirm`, { outcome, bankReference: bankReference || null }), null);
      const updated = result?.data;
      if (updated && String(updated.instruction?.id) === String(row.id)) {
        if (updated.conflict === true && updated.settled === false && updated.instruction.status === 'exported') action.setNotice(t('adminLicence.bankConflictRecorded'));
        else if (updated.settled === true && updated.instruction.status === outcome) action.setNotice(t('adminLicence.bankSettled', { outcome: statusText(outcome) }));
        else if (updated.settled === false && updated.instruction.status === 'exported' && updated.instruction.first_confirmed_outcome === outcome) action.setNotice(t('adminLicence.bankFirstRecorded'));
        else action.setError(t('adminLicence.actionFailed'));
      } else if (result) action.setError(t('adminLicence.actionFailed'));
      instructions.reload();
    });
  };

  const release = row => {
    if (!heldValid(row)) return;
    const scope = t('adminLicence.cashoutScope', { id: row.id, amount: fmt(row.amount_minor, row.currency) });
    const help = row.review_reason === 'partner_outcome_unknown' ? t('adminLicence.cashoutUnknownRelease') : t('adminLicence.heldDetail');
    return ask(held, {
      kind: 'confirm', title: t('adminLicence.requestRelease'), description: `${scope}. ${help}`,
    }, async () => {
      const payload = { cashoutId: row.id };
      const type = 'credit_cashout_release';
      const result = await action.run(() => requestOversight('credit_cashout_release', payload, keys.current.get(type, payload)), null);
      if (result?.pendingAction?.status === 'pending') action.setNotice(t('adminLicence.requested'));
      else if (result?.pendingAction?.status && result?.pendingAction?.id) action.setNotice(t('adminLicence.existingRequest', { id: result.pendingAction.id, status: statusText(result.pendingAction.status) }));
      else if (result) action.setError(t('adminLicence.actionFailed'));
      held.reload();
    });
  };
  const reject = row => {
    if (!heldValid(row) || row.review_reason === 'partner_outcome_unknown') return;
    return ask(held, {
      kind: 'text', title: t('adminLicence.rejectCashout'),
      description: `${t('adminLicence.cashoutScope', { id: row.id, amount: fmt(row.amount_minor, row.currency) })}. ${t('adminLicence.rejectDescription')}`,
      label: t('adminLicence.col.reason'), maxLength: 1000,
    }, async reason => {
      if (!reason?.trim()) return;
      const result = await action.run(() => adminApi.post(`${LICENCE_API}/cashouts/${encodeURIComponent(row.id)}/reject`, { reason: reason.trim() }), null);
      if (String(result?.data?.id) === String(row.id) && result?.data?.status === 'rejected') action.setNotice(t('adminLicence.done'));
      else if (result) action.setError(t('adminLicence.actionFailed'));
      held.reload();
    });
  };

  return (
    <div className="space-y-4 licence-money-workspace">
      <Notices notice={action.notice} error={action.error} />
      {action.canWrite && <Panel title={t('adminLicence.exportBatch')} detail={t('adminLicence.exportCorridorHelp')}>
        <form onSubmit={exportBatch} className="licence-money-form licence-money-corridor">
          <Field label={t('adminLicence.col.country')}>
            <input required maxLength={2} dir="ltr" pattern="[A-Z]{2}" disabled={!canMutate} value={corridor.countryCode} onChange={e => setCorridor(c => ({ ...c, countryCode: e.target.value.toUpperCase() }))} className={inputClass} />
          </Field>
          <Field label={t('adminLicence.col.currency')}>
            <input required maxLength={3} dir="ltr" pattern="[A-Z]{3}" disabled={!canMutate} value={corridor.currencyCode} onChange={e => setCorridor(c => ({ ...c, currencyCode: e.target.value.toUpperCase() }))} className={inputClass} />
          </Field>
          <div className="licence-money-form-actions"><ActionButton type="submit" tone="primary" disabled={!canMutate || !corridorValid}>{t('adminLicence.exportBatch')}</ActionButton></div>
        </form>
        {batch && String(batch.actorId) === String(action.actorId) && <div className="licence-money-selection">
          <p>{t('adminLicence.exportBatchScope', { id: batch.id, count: batch.count, country: batch.countryCode, amount: fmt(batch.total_minor, batch.currencyCode) })}</p>
        </div>}
      </Panel>}
      <Panel title={t('adminLicence.bankTitle')} detail={t('adminLicence.bankDetail')} actions={
        <Field label={t('adminLicence.col.status')}>
          <select value={status} disabled={action.busy || !!dialog} onChange={e => setStatus(e.target.value)} className={inputClass}>
            {STATUS_OPTIONS.map(s => <option key={s || 'all'} value={s}>{t(`adminLicence.status.${s || 'all'}`)}</option>)}
          </select>
        </Field>}>
        {instructions.ready && (instructions.data?.instructions?.length || 0) >= 200 && <p className="licence-money-note">{t('adminLicence.limitedRecords', { count: instructions.data.instructions.length })}</p>}
        <LicenceTable loading={instructions.loading} error={instructions.error} onRetry={instructions.reload}
          rows={instructions.data?.instructions || []}
          columns={[
            { key: 'id' }, { key: 'purpose', label: 'type' }, { key: 'status', render: statusText }, { key: 'country_code', label: 'country' },
            { key: 'amount_minor', label: 'amount', render: (v,row) => <span className="licence-money-amount">{fmt(v,row.currency_code)}</span> }, { key: 'payment_reference', label: 'reference' },
            { key: 'first_confirmed_outcome', label: 'firstConfirmation', render: statusText },
            { key: 'bank_reference', label: 'bankReference' }, { key: 'created_at', label: 'created', kind: 'date' },
          ]}
          actions={row => action.canWrite && row.status === 'exported' && (
            sameActor(row) ? <span className="licence-money-note">{t('adminLicence.bankFirstRecorded')}</span> : <>
              <ActionButton disabled={!canMutate || !instructions.ready || !bankValid(row)} onClick={() => confirm(row, 'paid')}>{t('adminLicence.confirmPaid')}</ActionButton>
              <ActionButton tone="danger" disabled={!canMutate || !instructions.ready || !bankValid(row)} onClick={() => confirm(row, 'returned')}>{t('adminLicence.confirmReturned')}</ActionButton>
            </>
          )} />
      </Panel>
      <Panel title={t('adminLicence.heldTitle')} detail={t('adminLicence.heldDetail')}>
        {held.ready && (held.data?.cashouts?.length || 0) >= 200 && <p className="licence-money-note">{t('adminLicence.limitedRecords', { count: held.data.cashouts.length })}</p>}
        <LicenceTable loading={held.loading} error={held.error} onRetry={held.reload}
          rows={held.data?.cashouts || []}
          columns={[
            { key: 'id' }, { key: 'email', label: 'user' }, { key: 'amount_minor', label: 'amount', render: (v,row) => <span className="licence-money-amount">{fmt(v,row.currency)}</span> },
            { key: 'review_reason', label: 'reason' }, { key: 'created_at', label: 'created', kind: 'date' },
          ]}
          actions={row => action.canWrite && (
            <>
              <ActionButton disabled={!canMutate || !held.ready || !heldValid(row)} onClick={() => release(row)}>{t('adminLicence.requestRelease')}</ActionButton>
              {row.review_reason === 'partner_outcome_unknown' ? <span className="licence-money-note">{t('adminLicence.cashoutUnknownRelease')}</span> :
                <ActionButton tone="danger" disabled={!canMutate || !held.ready || !heldValid(row)} onClick={() => reject(row)}>{t('adminLicence.rejectCashout')}</ActionButton>}
            </>
          )} />
      </Panel>
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} redesigned />
    </div>
  );
}
