import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { formatAdminMinor } from '../../../../lib/creditAdminAmounts';
import {
  ActionButton, Field, inputClass, LICENCE_API, LicenceTable, Notices, Panel, useOversightRequest, useLicenceAction, useLicenceGet,
} from './licenceShared';

const RESOLUTIONS = ['resolved_paid_confirmed', 'resolved_reissued', 'rejected'];

/**
 * Consumer protection (§7): dispute clocks (10 business days to
 * provisional credit, 45/90 days to a final answer), cash-out "not
 * received" reports, disclosure versions and wage-consent counts.
 */
export default function ConsumerSection() {
  const { t, i18n } = useTranslation('credit');
  const clocks = useLicenceGet('/disputes/clocks', { limit: 200 }, data => Array.isArray(data.disputes));
  const cashoutDisputes = useLicenceGet('/cashout-disputes', { limit: 200 }, data => Array.isArray(data.disputes));
  const disclosures = useLicenceGet('/disclosures', { lang: 'en' }, data => Array.isArray(data.versions));
  const wage = useLicenceGet('/wage-consent/summary', undefined, data => typeof data.required === 'boolean' && data.counts && typeof data.counts === 'object' && !Array.isArray(data.counts));
  const holidays = useLicenceGet('/business-holidays', undefined, data => Array.isArray(data.holidays));
  const action = useLicenceAction();
  const requestOversight = useOversightRequest();
  const [resolutionDraft, setResolutionDraft] = useState(null);

  const sweep = () => action.run(async () => {
    if (!clocks.isCurrent() || !action.guard()) return null;
    const result = await adminApi.post(`${LICENCE_API}/disputes/sweep`);
    clocks.reload(); return result;
  }, 'adminLicence.done');

  const startResolution = row => setResolutionDraft({ row, outcome: '', resolution: '', isCurrent: cashoutDisputes.isCurrent });
  const resolve = async (event) => {
    event.preventDefault();
    const draft = resolutionDraft;
    if (!draft?.isCurrent() || !action.guard() || !RESOLUTIONS.includes(draft.outcome) || draft.resolution.trim().length < 10) return;
    const done = await action.run(async () => {
      if (!draft.isCurrent() || !action.guard()) return null;
      return requestOversight('credit_cashout_dispute_resolve', {
        disputeId: draft.row.id, outcome: draft.outcome, resolution: draft.resolution.trim(),
        ...(draft.outcome === 'resolved_reissued' && draft.row.destination_id ? { destinationId: draft.row.destination_id } : {}),
      });
    }, 'adminLicence.requested');
    if (done) setResolutionDraft(null);
  };

  const counts = wage.data?.counts || {};
  return (
    <div className="space-y-4">
      <Notices notice={action.notice} error={action.error || clocks.error || cashoutDisputes.error} />
      <Panel
        title={t('adminLicence.clocksTitle')}
        detail={t('adminLicence.clocksDetail')}
        actions={<ActionButton disabled={action.busy || !action.canWrite || !clocks.ready} onClick={sweep}>{t('adminLicence.runSweep')}</ActionButton>}
      >
        <LicenceTable
          loading={clocks.loading}
          error={clocks.error}
          onRetry={clocks.reload}
          rows={clocks.data?.disputes || []}
          columns={[
            { key: 'dispute_type', label: 'type' },
            { key: 'status' },
            { key: 'amount_minor', label: 'amount', kind: 'money' },
            { key: 'notified_at', label: 'created', kind: 'date' },
            { key: 'provisional_due_at', label: 'provisionalDue', kind: 'date' },
            { key: 'provisional_credit_minor', label: 'provisionalCredit', kind: 'money' },
            { key: 'resolution_due_at', label: 'due', kind: 'date' },
            { key: 'provisional_overdue', label: 'overdue', render: (v, row) => (v || row.final_overdue ? t('adminLicence.overdue') : '—') },
          ]}
        />
      </Panel>
      <Panel title={t('adminLicence.cashoutDisputesTitle')} detail={t('adminLicence.cashoutDisputesDetail')}>
        <LicenceTable
          loading={cashoutDisputes.loading}
          error={cashoutDisputes.error}
          onRetry={cashoutDisputes.reload}
          rows={cashoutDisputes.data?.disputes || []}
          columns={[
            { key: 'cashout_id', label: 'reference' },
            { key: 'status' },
            { key: 'amount_minor', label: 'amount', kind: 'money' },
            { key: 'description', label: 'reason' },
            { key: 'acknowledge_due_at', label: 'acknowledgeDue', kind: 'date' },
            { key: 'resolution_due_at', label: 'due', kind: 'date' },
            { key: 'resolution', label: 'result' },
          ]}
          actions={(row) => ['open', 'investigating'].includes(row.status) && (
            <ActionButton disabled={action.busy || !action.canWrite || !cashoutDisputes.ready} onClick={() => startResolution(row)}>{t('adminLicence.resolveDispute')}</ActionButton>
          )}
        />
        {resolutionDraft?.isCurrent() && cashoutDisputes.ready && (
          <form onSubmit={resolve} className="ca-card grid gap-3">
            <h3 className="ca-section-heading">{t('adminLicence.resolveDispute')}</h3>
            <dl className="grid gap-2">
              <div><dt className="ca-muted">{t('adminLicence.col.reference')}</dt><dd><bdi>{resolutionDraft.row.cashout_id}</bdi></dd></div>
              <div><dt className="ca-muted">{t('adminLicence.col.amount')}</dt><dd className="ca-amount"><bdi>{formatAdminMinor(resolutionDraft.row.amount_minor, resolutionDraft.row.currency, i18n.language)}</bdi></dd></div>
            </dl>
            <Field label={t('adminLicence.col.result')}>
              <select className={inputClass} required value={resolutionDraft.outcome} disabled={action.busy} onChange={event => setResolutionDraft(draft => ({ ...draft, outcome: event.target.value }))}>
                <option value="">{t('adminLicence.chooseType')}</option>
                {RESOLUTIONS.map(outcome => <option key={outcome} value={outcome}>{t(`adminLicence.outcome.${outcome}`)}</option>)}
              </select>
            </Field>
            {resolutionDraft.outcome === 'resolved_reissued' && resolutionDraft.row.destination_id && <p className="ca-muted">{t('adminLicence.col.destination')}: <bdi>{resolutionDraft.row.destination_id}</bdi></p>}
            <Field label={t('adminLicence.resolutionHelp')}>
              <textarea required minLength={10} maxLength={2000} rows={4} className={inputClass} disabled={action.busy} value={resolutionDraft.resolution} onChange={event => setResolutionDraft(draft => ({ ...draft, resolution: event.target.value }))} />
            </Field>
            <div className="ca-actions">
              <ActionButton type="submit" tone="primary" disabled={action.busy || !action.canWrite || !RESOLUTIONS.includes(resolutionDraft.outcome) || resolutionDraft.resolution.trim().length < 10}>{t('adminLicence.submitRequest')}</ActionButton>
              <ActionButton disabled={action.busy} onClick={() => setResolutionDraft(null)}>{t('cancel')}</ActionButton>
            </div>
          </form>
        )}
      </Panel>
      <Panel title={t('adminLicence.disclosuresTitle')} detail={t('adminLicence.disclosuresDetail')}>
        <LicenceTable
          loading={disclosures.loading}
          error={disclosures.error}
          onRetry={disclosures.reload}
          rows={disclosures.data?.versions || []}
          columns={[
            { key: 'disclosure_kind', label: 'type' },
            { key: 'language' },
            { key: 'version' },
            { key: 'status' },
            { key: 'approved_reference', label: 'reference' },
            { key: 'published_at', label: 'date', kind: 'date' },
          ]}
          empty={t('adminLicence.placeholderDisclosures')}
        />
      </Panel>
      <Panel title={t('adminLicence.wageTitle')} detail={wage.ready ? wage.data.required ? t('adminLicence.wageRequired') : t('adminLicence.wageOptional') : undefined}>
        <LicenceTable
          loading={wage.loading}
          error={wage.error}
          onRetry={wage.reload}
          rows={Object.entries(counts).map(([status, count]) => ({ id: status, status, count }))}
          columns={[{ key: 'status' }, { key: 'count' }]}
        />
      </Panel>
      <Panel title={t('adminLicence.holidaysTitle')} detail={t('adminLicence.holidaysDetail')}>
        <LicenceTable
          loading={holidays.loading}
          error={holidays.error}
          onRetry={holidays.reload}
          rows={(holidays.data?.holidays || []).map((h) => ({ ...h, id: `${h.country_code}-${h.date}` }))}
          columns={[{ key: 'country_code', label: 'country' }, { key: 'date', kind: 'calendar' }, { key: 'name' }]}
        />
      </Panel>
    </div>
  );
}
