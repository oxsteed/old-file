import { useRef, useState } from 'react';
import './CreditLicenceMoneySections.css';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { createStableIdempotencyKeyStore } from '../../../../../lib/idempotency';
import { exactAdminInteger } from '../../../../lib/creditAdminAmounts';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, inputClass, requestOversight, useLicenceAction, useLicenceGet,
} from './licenceShared';
import { isCaseId, isCountry, isCurrency, licenceMoney, sameRecord, safeMinor, validResponseFields } from './moneyScope';

const CASE_STATUSES = ['escheat_due', 'pending', 'notified', 'escheated', 'remitted', 'reclaimed', 'reactivated', 'closed_zero', ''];
const CASE_FIELDS = ['id', 'account_id', 'status', 'country_code', 'currency', 'balance_minor', 'escheated_minor', 'deadline_at'];
const validDormancy = body => validResponseFields(body, ['cases', 'policies']) && typeof body.summary?.enabled === 'boolean' && Array.isArray(body.summary.byStatus);
const eligibleRemit = row => row.status === 'escheated' && isCaseId(row.id) && isCountry(row.country_code) &&
  isCurrency(row.currency) && safeMinor(row.escheated_minor) && exactAdminInteger(row.escheated_minor) > 0n;

export default function DormancySection() {
  const { t, i18n } = useTranslation('credit');
  const [status, setStatus] = useState('escheat_due');
  const [selected, setSelected] = useState([]);
  const data = useLicenceGet('/dormancy', { status: status || undefined, limit: 200 }, validDormancy);
  const action = useLicenceAction();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const promptLock = useRef(false);
  const keys = useRef(createStableIdempotencyKeyStore());
  const cases = data.data?.cases || [];
  const summary = data.data?.summary;
  const current = data.ready && data.isCurrent();
  const canMutate = current && action.canWrite && !action.busy && !dialog;
  const selection = current ? selected.filter(snapshot => cases.some(row => eligibleRemit(row) && sameRecord(row, snapshot, CASE_FIELDS))) : [];
  const sameCorridor = row => !selection.length || (row.country_code === selection[0].country_code && row.currency === selection[0].currency);
  const remitEligible = selection.length > 0 && selection.length === selected.length && selection.every(sameCorridor);
  const total = selection.reduce((sum, row) => sum + exactAdminInteger(row.escheated_minor), 0n);
  const fmt = (minor, currency) => licenceMoney(minor, currency, i18n.language);
  const describe = (row, minor) => t('adminLicence.caseScope', { id: row.id, country: row.country_code, amount: fmt(minor, row.currency) });

  async function ask(config, run) {
    if (!canMutate || promptLock.current) return;
    promptLock.current = true;
    try {
      const response = await requestDialog(config);
      if (response === null || !action.guard() || !data.isCurrent()) return;
      await run(response);
    } finally {
      promptLock.current = false;
    }
  }

  async function submitOversight(type, payload, request) {
    const result = await action.run(() => request(payload, keys.current.get(type, payload)), null);
    if (result?.pendingAction?.status === 'pending') action.setNotice(t('adminLicence.requested'));
    else if (result?.terminalReplay || (result?.pendingAction?.status && result?.pendingAction?.id)) action.setNotice(t('adminLicence.existingRequest', { id: result.pendingAction.id, status: t(`adminLicence.status.${result.pendingAction.status}`, { defaultValue: result.pendingAction.status }) }));
    else if (result) action.setError(t('adminLicence.actionFailed'));
    if (result) data.reload();
    return result;
  }

  const sweep = () => ask({
    kind: 'confirm', title: t('adminLicence.runSweep'), description: t('adminLicence.sweepConfirm'),
  }, async () => {
    const result = await action.run(() => adminApi.post(`${LICENCE_API}/dormancy/sweep`), null);
    if (result?.data?.skipped === 'disabled') action.setNotice(t('adminLicence.sweepSkipped'));
    else if (result?.data?.opened !== undefined && result.data.escheatDue !== undefined) action.setNotice(t('adminLicence.done'));
    else if (result) action.setError(t('adminLicence.actionFailed'));
    setSelected([]); data.reload();
  });
  const escheat = row => ask({
    kind: 'confirm', title: t('adminLicence.escheat'), description: describe(row, row.balance_minor),
  }, async () => {
    if (row.status !== 'escheat_due' || !isCaseId(row.id)) return;
    await submitOversight('credit_escheat_execute', { caseIds: [row.id] }, (payload, key) => requestOversight('credit_escheat_execute', payload, key));
  });
  const reclaim = row => ask({
    kind: 'text', title: t('adminLicence.reclaim'), description: `${describe(row, row.escheated_minor)}. ${t('adminLicence.reclaimHelp')}`,
    label: t('adminLicence.col.reason'), maxLength: 1000,
  }, async verificationNote => {
    if (String(verificationNote).trim().length < 10) { action.setError(t('adminLicence.reclaimNoteShort')); return; }
    if (!eligibleRemit(row)) return;
    await submitOversight('credit_escheat_reclaim', { caseId: row.id, verificationNote: verificationNote.trim() }, (payload, key) => requestOversight('credit_escheat_reclaim', payload, key));
  });
  const remit = () => {
    if (!remitEligible) return;
    const countryCode = selection[0].country_code;
    const currencyCode = selection[0].currency;
    const caseIds = selection.map(row => row.id).sort();
    return ask({
      kind: 'text', title: t('adminLicence.remit'),
      description: `${t('adminLicence.remitHelp', { count: selection.length })} ${t('adminLicence.remitScope', { count: selection.length, country: countryCode, amount: fmt(total, currencyCode) })}\n#${caseIds.join(', #')}`,
      label: t('adminLicence.col.reference'), maxLength: 160,
    }, async authorityReference => {
      if (String(authorityReference).trim().length < 3) { action.setError(t('adminLicence.remitReferenceShort')); return; }
      const result = await submitOversight('credit_escheat_remit', { caseIds, countryCode, currencyCode, authorityReference: authorityReference.trim() }, (payload, key) => requestOversight('credit_escheat_remit', payload, key));
      if (result) setSelected([]);
    });
  };
  const toggle = row => {
    if (!canMutate || !eligibleRemit(row) || !sameCorridor(row)) return;
    setSelected(prev => {
      const valid = prev.filter(x => cases.some(current => eligibleRemit(current) && sameRecord(current, x, CASE_FIELDS)));
      if (valid.some(x => x.id === row.id)) return valid.filter(x => x.id !== row.id);
      if (valid.length && (valid[0].country_code !== row.country_code || valid[0].currency !== row.currency)) return valid;
      return [...valid, row];
    });
  };

  const statusText = current ? summary.enabled ? t('adminLicence.dormancyEnabled') : t('adminLicence.dormancyOff') : undefined;
  return (
    <div className="space-y-4 licence-money-workspace">
      <Notices notice={action.notice} error={action.error} />
      <Panel title={t('adminLicence.dormancyTitle')} detail={statusText}
        actions={action.canWrite && <ActionButton disabled={!canMutate || summary?.enabled !== true} onClick={sweep}>{t('adminLicence.runSweep')}</ActionButton>}>
        <LicenceTable loading={data.loading} error={data.error} onRetry={data.reload}
          rows={(summary?.byStatus || []).map(r => ({ ...r, id: `${r.status}-${r.currency}` }))}
          columns={[{ key: 'status', render: v => t(`adminLicence.status.${v}`, {defaultValue:v}) }, { key: 'currency' }, { key: 'count' }, { key: 'total_minor', label: 'amount', render: (v,row) => <span className="licence-money-amount">{fmt(v,row.currency)}</span> }]} />
      </Panel>
      <Panel title={t('adminLicence.policiesTitle')} detail={t('adminLicence.policiesDetail')}>
        <LicenceTable loading={data.loading} error={data.error} onRetry={data.reload}
          rows={(data.data?.policies || []).map(p => ({ ...p, id: p.country_code }))}
          columns={[
            { key: 'country_code', label: 'country' }, { key: 'enabled' }, { key: 'dormant_after_days', label: 'dormantAfterDays' },
            { key: 'notice_period_days', label: 'noticeDays' }, { key: 'authority_name', label: 'authority' }, { key: 'legal_reference', label: 'reference' },
            { key: 'updated_at', label: 'date', kind: 'date' },
          ]} />
      </Panel>
      <Panel title={t('adminLicence.casesTitle')} detail={t('adminLicence.remitSameScope')} actions={
        <Field label={t('adminLicence.col.status')}>
          <select value={status} disabled={action.busy || !!dialog} onChange={e => { setStatus(e.target.value); setSelected([]); }} className={inputClass}>
            {CASE_STATUSES.map(s => <option key={s || 'all'} value={s}>{t(`adminLicence.status.${s || 'all'}`)}</option>)}
          </select>
        </Field>}>
        {current && cases.length >= 200 && <p className="licence-money-note">{t('adminLicence.limitedRecords', { count: cases.length })}</p>}
        {action.canWrite && status !== 'escheat_due' && (
          <div className="licence-money-selection">
            <div>
              <p>{selection.length ? t('adminLicence.remitScope', { count: selection.length, country: selection[0].country_code, amount: fmt(total, selection[0].currency) }) : t('adminLicence.remitSameScope')}</p>
              {selected.length !== selection.length && current && <p role="status">{t('adminLicence.selectionChanged')}</p>}
            </div>
            <ActionButton disabled={!selection.length || !!dialog || action.busy} onClick={() => setSelected([])}>{t('adminLicence.clearSelection')}</ActionButton>
            <ActionButton tone="primary" disabled={!canMutate || !remitEligible} onClick={remit}>{t('adminLicence.remit')}</ActionButton>
          </div>
        )}
        <LicenceTable loading={data.loading} error={data.error} onRetry={data.reload}
          rows={data.data?.cases || []}
          columns={[
            { key: 'select', label: 'select', render: (v, row) => eligibleRemit(row) && action.canWrite && (
              <label className="licence-money-check"><input type="checkbox" aria-label={`${t('adminLicence.col.select')} #${row.id}`} checked={selection.some(x => x.id === row.id)} disabled={!canMutate || !sameCorridor(row)} onChange={() => toggle(row)} /></label>
            ) },
            { key: 'id' }, { key: 'status', render: v => t(`adminLicence.status.${v}`, {defaultValue:v}) }, { key: 'country_code', label: 'country' },
            { key: 'balance_minor', label: 'recordedBalance', render:(v,row) => <span className="licence-money-amount">{fmt(v,row.currency)}</span> },
            { key: 'escheated_minor', label: 'escheatedAmount', render:(v,row) => <span className="licence-money-amount">{fmt(v,row.currency)}</span> },
            { key: 'source' }, { key: 'last_activity_at', label: 'lastActivity', kind: 'date' }, { key: 'deadline_at', label: 'deadline', kind: 'date' },
          ]}
          actions={row => action.canWrite && (
            <>
              {row.status === 'escheat_due' && <ActionButton disabled={!canMutate || !isCaseId(row.id) || !safeMinor(row.balance_minor)} onClick={() => escheat(row)}>{t('adminLicence.escheat')}</ActionButton>}
              {eligibleRemit(row) && <ActionButton disabled={!canMutate} onClick={() => reclaim(row)}>{t('adminLicence.reclaim')}</ActionButton>}
            </>
          )} />
      </Panel>
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} redesigned />
    </div>
  );
}
