import { useRef, useState } from 'react';
import './CreditLicenceMoneySections.css';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { createStableIdempotencyKeyStore } from '../../../../../lib/idempotency';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, inputClass, requestOversight, useLicenceAction, useLicenceGet,
} from './licenceShared';
import { manualRateProblem } from './oversightTemplates';
import { dateOnly, validResponseFields } from './moneyScope';

const EMPTY_MANUAL = { quoteCurrency: 'HTG', unitsPerUsd: '', rateDate: '', note: '' };
const validRates = body => validResponseFields(body, ['rates']);
const validLimits = body => validResponseFields(body, ['rules', 'keys', 'referenceRates']) && !!body.codeDefaultsUsdMinor && typeof body.codeDefaultsUsdMinor === 'object';
const dateValid = value => {
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

export default function FxLimitsSection() {
  const { t } = useTranslation('credit');
  const rates = useLicenceGet('/fx/reference-rates', undefined, validRates);
  const limits = useLicenceGet('/limits', undefined, validLimits);
  const action = useLicenceAction();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const promptLock = useRef(false);
  const keys = useRef(createStableIdempotencyKeyStore());
  const [manual, setManual] = useState(EMPTY_MANUAL);
  const [touched, setTouched] = useState(false);
  const canMutate = action.canWrite && !action.busy && !dialog;
  const defaults = limits.data?.codeDefaultsUsdMinor || {};
  const setM = patch => { setTouched(true); setManual(m => ({ ...m, ...patch })); };
  const invalid = manualRateProblem(manual) || (!dateValid(manual.rateDate) ? 'fxManualBadDate' : null);

  const refresh = async () => {
    if (!canMutate || !action.guard()) return;
    const result = await action.run(() => adminApi.post(`${LICENCE_API}/fx/refresh`), null);
    if (result?.data?.rate?.id && result.data.rate.source === 'brh') action.setNotice(t('adminLicence.done'));
    else if (result) action.setError(t('adminLicence.actionFailed'));
    rates.reload();
  };

  const submitManual = async event => {
    event.preventDefault();
    if (!canMutate || promptLock.current || !action.guard()) return;
    if (invalid) { action.setError(t(`adminLicence.${invalid}`)); return; }
    const payload = {
      quoteCurrency: manual.quoteCurrency.trim().toUpperCase(), unitsPerUsd: manual.unitsPerUsd.trim(),
      rateDate: manual.rateDate, note: manual.note.trim(),
    };
    promptLock.current = true;
    try {
      const confirmed = await requestDialog({
        kind: 'confirm', title: t('adminLicence.fxManualSubmit'),
        description: t('adminLicence.fxReview', { rate: payload.unitsPerUsd, currency: payload.quoteCurrency, date: payload.rateDate, note: payload.note }),
      });
      if (!confirmed || !action.guard()) return;
      const type = 'credit_fx_reference_rate_entry';
      const done = await action.run(() => requestOversight('credit_fx_reference_rate_entry', payload, keys.current.get(type, payload)), null);
      if (done?.pendingAction?.status === 'pending') {
        action.setNotice(t('adminLicence.requested'));
        setManual(EMPTY_MANUAL);
        setTouched(false);
      } else if (done?.pendingAction?.id && done?.pendingAction?.status) {
        action.setNotice(t('adminLicence.existingRequest', { id: done.pendingAction.id, status: t(`adminLicence.status.${done.pendingAction.status}`, { defaultValue: done.pendingAction.status }) }));
        setManual(EMPTY_MANUAL);
        setTouched(false);
      } else if (done) action.setError(t('adminLicence.actionFailed'));
    } finally { promptLock.current = false; }
  };
  return (
    <div className="space-y-4 licence-money-workspace">
      <Notices notice={action.notice} error={action.error} />
      <Panel title={t('adminLicence.fxTitle')} detail={t('adminLicence.fxDetail')}
        actions={action.canWrite && <ActionButton disabled={!canMutate} onClick={refresh}>{t('adminLicence.refresh')}</ActionButton>}>
        {rates.ready && <p className="licence-money-note">{t('adminLicence.fxHistoryNote')}</p>}
        <LicenceTable loading={rates.loading} error={rates.error} onRetry={rates.reload}
          rows={rates.data?.rates || []}
          columns={[
            { key: 'source' }, { key: 'base_currency', label: 'baseCurrency' }, { key: 'quote_currency', label: 'quoteCurrency' },
            { key: 'units_per_base', label: 'rate' }, { key: 'rate_date', label: 'date', render: dateOnly }, { key: 'fetched_at', label: 'checked', kind: 'date' },
            { key: 'note', label: 'reason' },
          ]} />
      </Panel>
      {action.canWrite && (
        <Panel title={t('adminLicence.fxManualTitle')} detail={t('adminLicence.fxManualDetail')}>
          <form onSubmit={submitManual} className="licence-money-form" data-form="fx-manual">
            <Field label={t('adminLicence.col.quoteCurrency')}>
              <input required dir="ltr" maxLength={3} disabled={!canMutate} value={manual.quoteCurrency} onChange={e => setM({ quoteCurrency: e.target.value.toUpperCase() })} className={inputClass} />
            </Field>
            <Field label={t('adminLicence.fxManualUnits')}>
              <input required dir="ltr" inputMode="decimal" disabled={!canMutate} value={manual.unitsPerUsd} onChange={e => setM({ unitsPerUsd: e.target.value })} className={inputClass} />
            </Field>
            <Field label={t('adminLicence.fxManualDate')}>
              <input required type="date" dir="ltr" disabled={!canMutate} value={manual.rateDate} onChange={e => setM({ rateDate: e.target.value })} className={inputClass} />
            </Field>
            <Field label={t('adminLicence.fxManualNote')}>
              <textarea required rows={2} maxLength={1000} disabled={!canMutate} value={manual.note} onChange={e => setM({ note: e.target.value })} className={inputClass} />
            </Field>
            <div className="licence-money-form-actions">{touched && invalid && <p className="licence-money-note" role="status">{t(`adminLicence.${invalid}`)}</p>}<ActionButton type="submit" tone="primary" disabled={!canMutate || !!invalid}>{t('adminLicence.fxManualSubmit')}</ActionButton></div>
          </form>
        </Panel>
      )}
      <Panel title={t('adminLicence.limitsTitle')} detail={t('adminLicence.limitsDetail')}>
        <LicenceTable loading={limits.loading} error={limits.error} onRetry={limits.reload}
          rows={limits.data?.rules || []}
          columns={[
            { key: 'limitKey', label: 'name' }, { key: 'scope', label: 'type' }, { key: 'scopeCode', label: 'reference' },
            { key: 'kycTier', label: 'tier' }, { key: 'amountMinor', label: 'amount', kind: 'money', currencyKey: 'currencyCode' },
            { key: 'active' }, { key: 'updatedAt', label: 'date', kind: 'date' },
          ]} />
      </Panel>
      <Panel title={t('adminLicence.limitDefaultsTitle')} detail={t('adminLicence.limitDefaultsDetail')}>
        <LicenceTable loading={limits.loading} error={limits.error} onRetry={limits.reload}
          rows={(limits.data?.keys || []).map(key => ({ id: key, name: key, usd: defaults[key], currency: 'USD' }))}
          columns={[{ key: 'name' }, { key: 'usd', label: 'defaultUsd', kind: 'money' }]} />
      </Panel>
      <Panel title={t('adminLicence.limitRatesTitle')} detail={t('adminLicence.limitRatesDetail')}>
        <LicenceTable loading={limits.loading} error={limits.error} onRetry={limits.reload}
          rows={(limits.data?.referenceRates || []).map(r => ({ ...r, id: r.currencyCode }))}
          columns={[{ key: 'currencyCode', label: 'currency' }, { key: 'unitsPerUsd', label: 'rate' }, { key: 'source' }, { key: 'asOf', label: 'date', render: dateOnly }]} />
      </Panel>
      <AdminActionDialog dialog={dialog} onResolve={resolveDialog} redesigned />
    </div>
  );
}
