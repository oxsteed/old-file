import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, Field, LICENCE_API, LicenceTable, Notices, Panel, downloadLicenceFile, inputClass, useOversightRequest, useLicenceAction, useLicenceGet,
} from './licenceShared';

function isoDay(offsetDays = 0) {
  return new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
}

/**
 * Sanctions lists, safeguarding reconciliation, KYC requirements and the
 * suspicious-activity report workflow (§1–§4). Custom-list changes, KYC
 * waivers, safeguarding accounts and SAR approval are oversight actions.
 */
export default function ComplianceSection() {
  const { t } = useTranslation('credit');
  const sources = useLicenceGet('/sanctions/sources', undefined, data => Array.isArray(data.sources) && Array.isArray(data.staleRequired));
  const custom = useLicenceGet('/sanctions/custom', undefined, data => Array.isArray(data.entries));
  const safeguarding = useLicenceGet('/safeguarding', undefined, data => Array.isArray(data.accounts) && Array.isArray(data.latest));
  const kyc = useLicenceGet('/kyc/requirements', { limit: 200 }, data => Array.isArray(data.requirements));
  const sar = useLicenceGet('/sar', { limit: 200 }, data => Array.isArray(data.reports));
  const action = useLicenceAction();
  const requestOversight = useOversightRequest();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState(null);
  const [searchState, setSearchState] = useState({ loading: false, error: false });
  const queryRef = useRef('');
  const queryGeneration = useRef(0);
  const editingRef = useRef(null);
  const [range, setRange] = useState({ from: isoDay(-30), to: isoDay(0) });
  const [editing, setEditing] = useState(null);
  editingRef.current = editing;

  const refreshSource = (row) => action.run(async () => {
    if (!sources.isCurrent() || !action.guard()) return null;
    const result = await adminApi.post(`${LICENCE_API}/sanctions/sources/${encodeURIComponent(row.id)}/refresh`);
    sources.reload();
    if (result.data?.rejected === true) { action.setError(t('adminLicence.sourceRefreshRejected')); return null; }
    return result;
  }, 'adminLicence.done');
  const changeQuery = (value) => { queryGeneration.current++; queryRef.current = value; setQuery(value); setMatches(null); setSearchState({ loading: false, error: false }); };
  const search = async (event) => {
    event.preventDefault();
    if (action.busy || !action.canRead || query.trim().length < 2) return;
    const searchQuery = query;
    const mine = ++queryGeneration.current;
    setMatches(null); setSearchState({ loading: true, error: false });
    const result = await action.runRead(async () => {
      const response = await adminApi.get(`${LICENCE_API}/sanctions/search`, { params: { q: searchQuery } });
      if (!Array.isArray(response.data?.matches)) throw new Error('Invalid sanctions search response');
      return response;
    });
    if (mine !== queryGeneration.current || queryRef.current !== searchQuery || !action.readGuard()) return;
    if (result) setMatches(result.data.matches);
    setSearchState({ loading: false, error: !result });
  };
  const removeEntry = (row) => action.run(async () => {
    const reason = await requestDialog({ kind: 'text', title: t('adminLicence.removeEntry'), description: t('adminLicence.rejectDescription'), label: t('adminLicence.col.reason'), maxLength: 1000 });
    if (!reason || !custom.isCurrent() || !action.guard()) return null;
    return requestOversight('credit_sanctions_custom_entry_remove', { entryId: row.id, reason });
  }, 'adminLicence.requested');
  const reconcile = () => action.run(async () => {
    if (!safeguarding.isCurrent() || !action.guard()) return null;
    const result = await adminApi.post(`${LICENCE_API}/safeguarding/reconcile`, {});
    safeguarding.reload(); return result;
  }, 'adminLicence.done');
  const validRange = range.from && range.to && range.from <= range.to;
  const exportSafeguarding = () => {
    if (!validRange) return action.setError(t('adminLicence.sarBadRange'));
    return action.runRead(() => downloadLicenceFile('/safeguarding/export', `safeguarding-${range.from}-${range.to}.csv`, range, action.readGuard));
  };
  const waive = (row) => action.run(async () => {
    const reason = await requestDialog({ kind: 'text', title: t('adminLicence.waive'), description: t('adminLicence.waiveHelp'), label: t('adminLicence.col.reason'), maxLength: 1000 });
    if (!reason || !kyc.isCurrent() || !action.guard()) return null;
    return requestOversight('credit_kyc_requirement_waive', { requirementId: row.id, reason });
  }, 'adminLicence.requested');

  const newSar = () => action.run(async () => {
    const caseIds = await requestDialog({ kind: 'text', title: t('adminLicence.newSar'), description: t('adminLicence.caseIdsHelp'), label: t('adminLicence.caseIds'), maxLength: 2000 });
    if (!caseIds || !action.guard() || !sar.isCurrent()) return null;
    const narrative = await requestDialog({ kind: 'text', title: t('adminLicence.newSar'), description: t('adminLicence.narrativeHelp'), label: t('adminLicence.narrative'), maxLength: 4000 });
    if (!narrative || !action.guard() || !sar.isCurrent()) return null;
    const result = await adminApi.post(`${LICENCE_API}/sar`, { caseIds: caseIds.split(/[\s,]+/).filter(Boolean), narrative });
    sar.reload(); return result;
  }, 'adminLicence.done');

  const draftValues = row => ({
    narrative: row.narrative || '', activityFrom: String(row.activity_from || '').slice(0, 10), activityTo: String(row.activity_to || '').slice(0, 10),
    amountMinor: row.amount_minor == null ? '' : String(row.amount_minor), currencyCode: row.currency_code || '',
  });
  const startEdit = (row) => {
    const original = draftValues(row);
    setEditing({ id: row.id, ...original, original, isCurrent: sar.isCurrent });
  };
  const saveDraft = async (event) => {
    event.preventDefault();
    const e = editing;
    if (!e || !e.isCurrent() || !action.guard()) return;
    const optional = ['activityFrom','activityTo','amountMinor','currencyCode'];
    if (optional.some(key => e.original[key] !== '' && e[key] === '')) { action.setError(t('adminLicence.sarCannotClear')); return; }
    if (e.amountMinor !== e.original.amountMinor && e.amountMinor !== '' && (!/^\d+$/.test(e.amountMinor) || !Number.isSafeInteger(Number(e.amountMinor)))) { action.setError(t('adminLicence.sarBadAmount')); return; }
    if (e.currencyCode && !/^[A-Z]{3}$/.test(e.currencyCode)) { action.setError(t('adminLicence.sarBadCurrency')); return; }
    if (e.activityFrom && e.activityTo && e.activityFrom > e.activityTo) { action.setError(t('adminLicence.sarBadRange')); return; }
    const payload = {};
    if (e.narrative !== e.original.narrative) payload.narrative = e.narrative;
    for (const key of optional) if (e[key] !== e.original[key] && e[key] !== '') payload[key] = key === 'amountMinor' ? Number(e[key]) : e[key];
    if (Object.keys(payload).length === 0) { setEditing(null); return; }
    const done = await action.run(async () => {
      if (!e.isCurrent() || !action.guard() || editingRef.current?.id !== e.id) return null;
      const result = await adminApi.patch(`${LICENCE_API}/sar/${encodeURIComponent(e.id)}`, payload);
      if (!result.data?.report || String(result.data.report.id) !== String(e.id)) throw new Error('Invalid SAR update response');
      return result;
    }, 'adminLicence.draftSaved');
    if (done) { setEditing(null); sar.reload(); }
  };
  const setE = (patch) => setEditing((x) => ({ ...x, ...patch }));
  const sarStep = (row, step) => action.run(async () => {
    if (!sar.isCurrent() || !action.guard()) return null;
    let body = {};
    if (step === 'submit' && String(row.narrative || '').trim().length < 50) { action.setError(t('adminLicence.sarNarrativeMinimum')); return null; }
    if (step === 'file') {
      const filingReference = await requestDialog({ kind: 'text', title: t('adminLicence.markFiled'), description: t('adminLicence.filingHelp'), label: t('adminLicence.col.reference'), maxLength: 200 });
      if (!filingReference) return null;
      body = { filingReference };
    }
    if (step === 'withdraw') {
      const reason = await requestDialog({ kind: 'text', title: t('adminLicence.withdraw'), description: t('adminLicence.rejectDescription'), label: t('adminLicence.col.reason'), maxLength: 1000 });
      if (!reason) return null;
      body = { reason };
    }
    if (!sar.isCurrent() || !action.guard()) return null;
    const result = await adminApi.post(`${LICENCE_API}/sar/${encodeURIComponent(row.id)}/${step}`, body);
    sar.reload(); return result;
  }, 'adminLicence.done');

  return (
    <div className="space-y-4">
      <Notices notice={action.notice} error={action.error || sources.error || custom.error || safeguarding.error || kyc.error || sar.error} />
      <Panel title={t('adminLicence.sourcesTitle')} detail={!sources.ready ? undefined : sources.data.staleRequired.length ? t('adminLicence.sourcesStale', { count: sources.data.staleRequired.length }) : sources.data.sources.some(row => row.required === true && row.enabled === true) ? t('adminLicence.sourcesFresh') : undefined}>
        <LicenceTable
          loading={sources.loading}
          error={sources.error}
          onRetry={sources.reload}
          rows={sources.data?.sources || []}
          columns={[
            { key: 'display_name', label: 'name' },
            { key: 'authority' },
            { key: 'fresh' },
            { key: 'entry_count', label: 'count' },
            { key: 'last_success_at', label: 'date', kind: 'date' },
            { key: 'last_error', label: 'result' },
          ]}
          actions={(row) => <ActionButton disabled={!action.canWrite || action.busy || !sources.ready} onClick={() => refreshSource(row)}>{t('adminLicence.refresh')}</ActionButton>}
        />
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <Field label={t('adminLicence.searchName')}><input required minLength={2} maxLength={200} value={query} onChange={(e) => changeQuery(e.target.value)} className={inputClass} /></Field>
          <ActionButton type="submit" disabled={action.busy || !action.canRead || query.trim().length < 2}>{t('adminLicence.search')}</ActionButton>
        </form>
        {searchState.loading && <p role="status" className="ca-loading">{t('adminLicence.loading')}</p>}
        {searchState.error && <p role="alert" className="ca-error">{t('adminLicence.loadFailed')}</p>}
        {matches && (
          <LicenceTable
            rows={matches.map((m, i) => ({ ...m, id: m.id || `${i}` }))}
            columns={[{ key: 'matched_name', label: 'name' }, { key: 'source_id', label: 'source' }, { key: 'score' }]}
          />
        )}
      </Panel>
      <Panel title={t('adminLicence.customTitle')} detail={t('adminLicence.customDetail')}>
        <LicenceTable
          loading={custom.loading}
          error={custom.error}
          onRetry={custom.reload}
          rows={(custom.data?.entries || []).filter((e) => !e.removed_at)}
          columns={[
            { key: 'primary_name', label: 'name' }, { key: 'entry_type', label: 'type' }, { key: 'countries', label: 'country' },
            { key: 'legal_basis', label: 'reference' }, { key: 'created_at', label: 'created', kind: 'date' },
          ]}
          actions={(row) => <ActionButton tone="danger" disabled={action.busy || !action.canWrite || !custom.ready} onClick={() => removeEntry(row)}>{t('adminLicence.removeEntry')}</ActionButton>}
        />
      </Panel>
      <Panel
        title={t('adminLicence.safeguardingTitle')}
        detail={t('adminLicence.safeguardingDetail')}
        actions={<ActionButton disabled={action.busy || !action.canWrite || !safeguarding.ready} onClick={reconcile}>{t('adminLicence.reconcile')}</ActionButton>}
      >
        <LicenceTable
          loading={safeguarding.loading}
          error={safeguarding.error}
          onRetry={safeguarding.reload}
          rows={safeguarding.data?.accounts || []}
          columns={[
            { key: 'label', label: 'name' }, { key: 'institution_name', label: 'authority' }, { key: 'account_reference_masked', label: 'reference' },
            { key: 'currency_code', label: 'currency' }, { key: 'status' },
          ]}
          empty={t('adminLicence.noSafeguardingAccounts')}
        />
        <LicenceTable
          loading={safeguarding.loading}
          error={safeguarding.error}
          onRetry={safeguarding.reload}
          rows={safeguarding.data?.latest || []}
          columns={[
            { key: 'run_date', label: 'date', kind: 'calendar' }, { key: 'currency_code', label: 'currency' }, { key: 'status' },
            { key: 'liabilities_minor', label: 'liabilities', kind: 'money', currencyKey: 'currency_code' },
            { key: 'safeguarded_minor', label: 'safeguarded', kind: 'money', currencyKey: 'currency_code' },
            { key: 'difference_minor', label: 'difference', kind: 'money', currencyKey: 'currency_code' },
          ]}
        />
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('adminLicence.from')}><input type="date" value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} className={inputClass} /></Field>
          <Field label={t('adminLicence.to')}><input type="date" value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} className={inputClass} /></Field>
          <ActionButton disabled={action.busy || !action.canRead || !validRange} onClick={exportSafeguarding}>{t('adminLicence.exportCsv')}</ActionButton>
        </div>
      </Panel>
      <Panel title={t('adminLicence.kycTitle')} detail={t('adminLicence.kycDetail')}>
        <LicenceTable
          loading={kyc.loading}
          error={kyc.error}
          onRetry={kyc.reload}
          rows={kyc.data?.requirements || []}
          columns={[
            { key: 'email', label: 'user' }, { key: 'trigger', label: 'type' }, { key: 'required_tier', label: 'tier' },
            { key: 'status' }, { key: 'created_at', label: 'created', kind: 'date' },
          ]}
          actions={(row) => row.status === 'open' && <ActionButton disabled={action.busy || !action.canWrite || !kyc.ready} onClick={() => waive(row)}>{t('adminLicence.waive')}</ActionButton>}
        />
      </Panel>
      <Panel title={t('adminLicence.sarTitle')} detail={t('adminLicence.sarDetail')} actions={<ActionButton disabled={action.busy || !action.canWrite || !sar.ready} onClick={newSar}>{t('adminLicence.newSar')}</ActionButton>}>
        <LicenceTable
          loading={sar.loading}
          error={sar.error}
          onRetry={sar.reload}
          rows={sar.data?.reports || []}
          columns={[
            { key: 'status' }, { key: 'regulator', label: 'authority' }, { key: 'narrative', label: 'reason' },
            { key: 'due_at', label: 'due', kind: 'date' }, { key: 'filed_at', label: 'date', kind: 'date' },
          ]}
          actions={(row) => (
            <>
              {row.status === 'draft' && <ActionButton disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => startEdit(row)}>{t('adminLicence.editDraft')}</ActionButton>}
              {row.status === 'draft' && <ActionButton disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => sarStep(row, 'submit')}>{t('adminLicence.submitForApproval')}</ActionButton>}
              {row.status === 'pending_approval' && (
                <>
                  <ActionButton tone="primary" disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => action.run(() => sar.isCurrent() && action.guard() ? requestOversight('credit_sar_approve', { sarId: row.id }) : null, 'adminLicence.requested')}>{t('adminLicence.requestApproval')}</ActionButton>
                  <ActionButton disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => sarStep(row, 'return')}>{t('adminLicence.returnToDraft')}</ActionButton>
                </>
              )}
              {row.status === 'approved' && <ActionButton disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => sarStep(row, 'file')}>{t('adminLicence.markFiled')}</ActionButton>}
              {['draft', 'pending_approval'].includes(row.status) && <ActionButton tone="danger" disabled={action.busy || !action.canWrite || !sar.ready} onClick={() => sarStep(row, 'withdraw')}>{t('adminLicence.withdraw')}</ActionButton>}
              {['approved', 'filed'].includes(row.status) && <ActionButton disabled={action.busy || !action.canRead || !sar.ready} onClick={() => action.runRead(() => sar.isCurrent() ? downloadLicenceFile(`/sar/${encodeURIComponent(row.id)}/pack`, `sar-${row.id}.json`, undefined, () => sar.isCurrent() && action.readGuard()) : null)}>{t('adminLicence.downloadPack')}</ActionButton>}
            </>
          )}
        />
        {editing && editing.isCurrent() && sar.ready && (
          <form onSubmit={saveDraft} className="grid gap-3 sm:grid-cols-2" data-form="sar-edit">
            <h3 className="sm:col-span-2 text-sm font-semibold text-gray-900 dark:text-white">{t('adminLicence.editDraftTitle')}</h3>
            <div className="sm:col-span-2">
              <Field label={t('adminLicence.narrative')}>
                <textarea required rows={6} maxLength={20000} value={editing.narrative} onChange={(ev) => setE({ narrative: ev.target.value })} className={inputClass} />
              </Field>
              <p className="mt-1 text-xs text-fg-gray-muted">{t('adminLicence.narrativeHelp')}</p>
            </div>
            <Field label={t('adminLicence.sarActivityFrom')}><input type="date" dir="ltr" value={editing.activityFrom} onChange={(ev) => setE({ activityFrom: ev.target.value })} className={inputClass} /></Field>
            <Field label={t('adminLicence.sarActivityTo')}><input type="date" dir="ltr" value={editing.activityTo} onChange={(ev) => setE({ activityTo: ev.target.value })} className={inputClass} /></Field>
            <Field label={t('adminLicence.sarAmountMinor')}><input dir="ltr" inputMode="numeric" value={editing.amountMinor} onChange={(ev) => setE({ amountMinor: ev.target.value.trim() })} className={inputClass} /></Field>
            <Field label={t('adminLicence.col.currency')}><input dir="ltr" maxLength={3} value={editing.currencyCode} onChange={(ev) => setE({ currencyCode: ev.target.value.toUpperCase().trim() })} className={inputClass} /></Field>
            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <ActionButton type="submit" tone="primary" disabled={action.busy || !action.canWrite || !sar.ready || editing.narrative.trim().length === 0}>{t('adminLicence.saveDraft')}</ActionButton>
              <ActionButton disabled={action.busy} onClick={() => setEditing(null)}>{t('adminLicence.cancelEdit')}</ActionButton>
            </div>
          </form>
        )}
      </Panel>
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
    </div>
  );
}
