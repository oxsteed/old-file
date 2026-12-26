import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, Search, Users, Ship, Warehouse, Boxes, Scale } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import { useAuth } from '../../context/AuthContext';
import { adminGetStats } from '../../api/logistics';
import {
  listInternalDriverPayouts,
  approveInternalDriverPayout,
  markInternalDriverPayoutPaid,
  recordInternalDriverPayoutExternalEvidence,
  attestInternalDriverPayoutExternalEvidence,
  withdrawInternalDriverPayoutExternalEvidence,
  voidInternalDriverPayout,
} from '../../api/delivery';
import { canAccessOperationsWorkspace } from '../../utils/logisticsWorkspaces';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsOperatorWorkspace.css';
import { formatUsdMinor, knownCount, parseMajorUsd, parseMinorAmount } from './logisticsFinanceDisplay';

const PAYOUT_STATUSES = ['all', 'accrued', 'approved', 'paid', 'voided'];
const PAYOUT_PAGE_SIZE = 50;

/**
 * DriverPayoutsSection - ops UI for the localDelivery driver-payouts endpoints.
 * Transitions are honored exactly: accrued can be approved or voided, approved
 * can be marked paid (payment reference required) or voided, paid/voided are
 * terminal. The server enforces separation of duties (the approver cannot mark
 * paid) and fails closed on legacy rows with no recorded approver; both errors
 * surface verbatim instead of being papered over.
 */
function DriverPayoutsSection() {
  const { t, i18n } = useTranslation();
  const { user: me } = useAuth();
  // Delivery payout rows are USD by contract. Format exact minor units
  // without coercing a missing value or an unsafe integer to zero.
  const payoutMoney = (cents) => formatUsdMinor(cents, i18n.language);
  const [status, setStatus] = useState('all');
  const [payouts, setPayouts] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loadedScope, setLoadedScope] = useState(null);
  const request = useRef(0);
  const actionLock = useRef(false);
  const scope = `${status}:${offset}`;
  const current = loadedScope === scope && !loading && !loadError;
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [references, setReferences] = useState({});
  const [notes, setNotes] = useState({});
  // ADMIN-B3: per-payout external evidence form (method/destination/reference).
  const [evidenceForms, setEvidenceForms] = useState({});
  const evidenceForm = (payoutId) => evidenceForms[payoutId] || { method: 'bank', destination: '', reference: '', amount: '' };
  const setEvidenceField = (payoutId, field, value) => {
    setEvidenceForms((prev) => ({
      ...prev,
      [payoutId]: { ...(prev[payoutId] || { method: 'bank', destination: '', reference: '', amount: '' }), [field]: value },
    }));
  };

  const load = (nextStatus, nextOffset) => {
    const seq = ++request.current;
    setLoading(true);
    setLoadError('');
    setLoadedScope(null);
    setPayouts([]);
    listInternalDriverPayouts(nextStatus === 'all' ? null : nextStatus, { limit: PAYOUT_PAGE_SIZE, offset: nextOffset })
      .then((data) => {
        if (seq !== request.current) return;
        const nextTotal = knownCount(data?.total);
        if (nextTotal === null || !Array.isArray(data?.payouts)) throw new Error(t('logistics.operations.driverPayouts.loadFailed'));
        setTotal(nextTotal);
        // An action on the last page can empty it; step back to the last
        // non-empty page instead of showing a false-empty list.
        if (nextTotal > 0 && nextOffset >= nextTotal) {
          setOffset(Math.floor((nextTotal - 1) / PAYOUT_PAGE_SIZE) * PAYOUT_PAGE_SIZE);
          return;
        }
        setPayouts(data.payouts);
        setLoadedScope(`${nextStatus}:${nextOffset}`);
      })
      .catch((err) => { if (seq === request.current) setLoadError(err?.response?.data?.message || t('logistics.operations.driverPayouts.loadFailed')); })
      .finally(() => { if (seq === request.current) setLoading(false); });
  };

  useEffect(() => { load(status, offset); return () => { request.current += 1; }; }, [status, offset]);

  const runAction = async (payout, action) => {
    if (!current || actionLock.current || !payouts.includes(payout)) return;
    const reference = (references[payout.id] || '').trim();
    if ((action === 'approve' || action === 'markPaid') && parseMinorAmount(payout.payout_cents) === null) { setError(t('logistics.operations.driverPayouts.evidenceAmountMissing')); return; }
    if (action === 'markPaid' && !reference) {
      setError(t('logistics.operations.driverPayouts.referenceRequired'));
      return;
    }
    if (action === 'approve' || action === 'markPaid') {
      const driver = [payout.first_name, payout.last_name].filter(Boolean).join(' ') || payout.driver_email || t('logistics.operations.driverPayouts.unknownDriver');
      const amount = payoutMoney(payout.payout_cents);
      const confirmKey = action === 'approve' ? 'confirmApprove' : 'confirmMarkPaid';
      if (!window.confirm(t(`logistics.operations.driverPayouts.${confirmKey}`, { driver, amount }))) {
        return;
      }
    }
    if (action === 'void' && !window.confirm(t('logistics.operations.driverPayouts.confirmVoid'))) {
      return;
    }
    actionLock.current = true;
    setBusyId(payout.id);
    setError('');
    setNotice('');
    try {
      const note = (notes[payout.id] || '').trim() || undefined;
      if (action === 'approve') await approveInternalDriverPayout(payout.id, note);
      if (action === 'markPaid') await markInternalDriverPayoutPaid(payout.id, reference, note);
      if (action === 'void') await voidInternalDriverPayout(payout.id, note);
      setNotice(t(`logistics.operations.driverPayouts.${action}Done`));
      setReferences(prev => ({ ...prev, [payout.id]: '' }));
      setNotes(prev => ({ ...prev, [payout.id]: '' }));
      load(status, offset);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || t('logistics.operations.driverPayouts.actionFailed'));
    } finally {
      actionLock.current = false;
      setBusyId(null);
    }
  };

  // ADMIN-B3: record external (bank/Venmo/other) payment evidence, then a
  // second operator attests to close the payout. The server refuses
  // same-person attestation and recorder-equals-approver; errors surface.
  const runEvidenceAction = async (payout, action) => {
    if (!current || actionLock.current || !payouts.includes(payout)) return;
    const form = evidenceForm(payout.id);
    const exactAmount = parseMajorUsd(form.amount);
    const amountCents = exactAmount !== null && exactAmount <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(exactAmount) : NaN;
    if (action === 'record' && (!form.destination.trim() || !form.reference.trim() || !Number.isInteger(amountCents) || amountCents <= 0)) {
      setError(t('logistics.operations.driverPayouts.evidenceRequired'));
      return;
    }
    if (action === 'record' && exactAmount !== parseMinorAmount(payout.payout_cents)) {
      setError(t('logistics.operations.driverPayouts.evidenceAmountMismatch', { amount: payoutMoney(payout.payout_cents) }));
      return;
    }
    if (action === 'attest' && !window.confirm(t('logistics.operations.driverPayouts.confirmAttest'))) return;
    if (action === 'withdraw' && !window.confirm(t('logistics.operations.driverPayouts.confirmWithdraw'))) return;
    actionLock.current = true;
    setBusyId(payout.id);
    setError('');
    setNotice('');
    try {
      if (action === 'record') {
        await recordInternalDriverPayoutExternalEvidence(payout.id, {
          method: form.method,
          destination: form.destination.trim(),
          reference: form.reference.trim(),
          amountCents,
          note: (notes[payout.id] || '').trim() || undefined,
        });
        setNotice(t('logistics.operations.driverPayouts.recordEvidenceDone'));
      }
      if (action === 'attest') {
        await attestInternalDriverPayoutExternalEvidence(payout.id);
        setNotice(t('logistics.operations.driverPayouts.attestDone'));
      }
      if (action === 'withdraw') {
        await withdrawInternalDriverPayoutExternalEvidence(payout.id);
        setNotice(t('logistics.operations.driverPayouts.withdrawDone'));
      }
      setEvidenceForms(prev => { const next = { ...prev }; delete next[payout.id]; return next; });
      setNotes(prev => ({ ...prev, [payout.id]: '' }));
      load(status, offset);
    } catch (err) {
      setError(err?.response?.data?.message || err?.response?.data?.error || err?.message || t('logistics.operations.driverPayouts.actionFailed'));
    } finally {
      actionLock.current = false;
      setBusyId(null);
    }
  };

  return (
    <div className="lx-card lx-operator-payouts" id="driver-payouts">
      <div className="lx-section-header">
        <h2 className="lx-section-title">{t('logistics.operations.driverPayouts.title')}</h2>
        <button type="button" className="lx-btn-secondary" onClick={() => load(status, offset)} disabled={loading || busyId !== null} data-track="ui.4b5626a282.2">
          {t('logistics.operations.driverPayouts.refresh')}
        </button>
      </div>
      <p className="lx-t-small lx-t-muted lx-driver-payout-copy">{t('logistics.operations.driverPayouts.copy')}</p>
      <div className="lx-compact-stack" role="group" aria-label={t('logistics.operations.driverPayouts.filterLabel')}>
        {PAYOUT_STATUSES.map((value) => (
          <button
            key={value}
            type="button"
            className={status === value ? 'lx-btn-primary' : 'lx-btn-secondary'}
            aria-pressed={status === value}
            disabled={busyId !== null}
            onClick={() => { setStatus(value); setOffset(0); }} data-track="ui.4b5626a282.3"
          >
            {t(`logistics.operations.driverPayouts.filter${value[0].toUpperCase()}${value.slice(1)}`)}
          </button>
        ))}
      </div>
      {notice && <p className="lx-t-small lx-driver-payout-notice" role="status">{notice}</p>}
      {error && <p className="lx-t-small lx-driver-payout-error" role="alert">{error}</p>}
      {loadError && <p className="lx-t-small lx-driver-payout-error" role="alert">{loadError}</p>}
      {loading && <p className="lx-t-small lx-t-muted" role="status">{t('logistics.operations.driverPayouts.loading')}</p>}
      {current && payouts.length === 0 && (
        <p className="lx-t-small lx-t-muted">{t('logistics.operations.driverPayouts.empty')}</p>
      )}
      {current && payouts.length > 0 && (
        <div className="lx-compact-stack">
          {payouts.map((payout) => {
            const driver = [payout.first_name, payout.last_name].filter(Boolean).join(' ') || payout.driver_email || t('logistics.operations.driverPayouts.unknownDriver');
            const busy = busyId !== null;
            return (
              <div key={payout.id} className="lx-card lx-driver-payout-card">
                <div className="lx-section-header">
                  <strong>{driver}</strong>
                  <span className="lx-operator-status" data-status={payout.status}>{PAYOUT_STATUSES.includes(payout.status) && payout.status !== 'all' ? t(`logistics.operations.driverPayouts.status${payout.status[0].toUpperCase()}${payout.status.slice(1)}`) : t('logistics.admin.unknownStatus')}</span>
                </div>
                <p className="lx-t-small lx-t-muted lx-driver-payout-meta"><strong className="lx-operator-amount">
                  {t('logistics.operations.driverPayouts.amount', { amount: payoutMoney(payout.payout_cents) })}</strong>
                  {payout.job_reference ? ` · ${t('logistics.operations.driverPayouts.job', { reference: payout.job_reference })}` : ''}
                  {payout.payment_reference ? ` · ${t('logistics.operations.driverPayouts.reference', { reference: payout.payment_reference })}` : ''}
                  {' · '}
                  <Link className="lx-link lx-operator-link" to={`/delivery/payouts/${payout.id}`}>{t('delivery.driverPayoutHistory.viewDetail')}</Link>
                </p>
                {(payout.status === 'approved') && (
                  <label className="lx-t-small lx-driver-payout-field">
                    {t('logistics.operations.driverPayouts.paymentReferenceLabel')}
                    <input
                      value={references[payout.id] || ''}
                      onChange={(event) => setReferences((prev) => ({ ...prev, [payout.id]: event.target.value }))}
                      placeholder={t('logistics.operations.driverPayouts.paymentReferencePlaceholder')}
                      disabled={busy} className="lx-driver-payout-input"
                    />
                  </label>
                )}
                {payout.status === 'approved' && (
                  <div className="lx-compact-stack">
                    <p className="lx-t-small lx-t-muted">{t('logistics.operations.driverPayouts.externalCopy')}</p>
                    {payout.external_evidence?.status === 'pending_attestation' ? (
                      <>
                        <p className="lx-t-small">
                          {t('logistics.operations.driverPayouts.evidencePending')}
                          {' · '}
                          {t('logistics.operations.driverPayouts.evidenceSummary', {
                            method: ['bank','venmo','other'].includes(payout.external_evidence.method) ? t(`logistics.operations.driverPayouts.method${payout.external_evidence.method[0].toUpperCase()}${payout.external_evidence.method.slice(1)}`) : '—',
                            destination: payout.external_evidence.destination,
                            reference: payout.external_evidence.reference,
                            amount: payout.external_evidence.amount_cents != null
                              ? payoutMoney(payout.external_evidence.amount_cents)
                              : t('logistics.operations.driverPayouts.evidenceAmountMissing'),
                          })}
                        </p>
                        <p className="lx-t-small lx-t-muted">
                          {t('logistics.operations.driverPayouts.recordedBy', {
                            name: [payout.external_evidence.recorded_by_first_name, payout.external_evidence.recorded_by_last_name].filter(Boolean).join(' ')
                              || payout.external_evidence.recorded_by_email
                              || t('logistics.operations.driverPayouts.unknownDriver'),
                          })}
                        </p>
                        {String(payout.external_evidence.recorded_by_user_id) === String(me?.id) ? (
                          <>
                            <p className="lx-t-small lx-t-muted">{t('logistics.operations.driverPayouts.waitingAttestation')}</p>
                            <button type="button" className="lx-btn-secondary" onClick={() => runEvidenceAction(payout, 'withdraw')} disabled={busy} data-track="ui.4b5626a282.10">
                              {t('logistics.operations.driverPayouts.withdrawEvidence')}
                            </button>
                          </>
                        ) : (
                          <button type="button" className="lx-btn-primary" onClick={() => runEvidenceAction(payout, 'attest')} disabled={busy} data-track="ui.4b5626a282.11">
                            {t('logistics.operations.driverPayouts.attestEvidence')}
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <label className="lx-t-small lx-driver-payout-field">
                          {t('logistics.operations.driverPayouts.methodLabel')}
                          <select
                            value={evidenceForm(payout.id).method}
                            onChange={(event) => setEvidenceField(payout.id, 'method', event.target.value)}
                            disabled={busy} className="lx-driver-payout-input"
                          >
                            <option value="bank">{t('logistics.operations.driverPayouts.methodBank')}</option>
                            <option value="venmo">{t('logistics.operations.driverPayouts.methodVenmo')}</option>
                            <option value="other">{t('logistics.operations.driverPayouts.methodOther')}</option>
                          </select>
                        </label>
                        <label className="lx-t-small lx-driver-payout-field">
                          {t('logistics.operations.driverPayouts.destinationLabel')}
                          <input
                            value={evidenceForm(payout.id).destination}
                            onChange={(event) => setEvidenceField(payout.id, 'destination', event.target.value)}
                            placeholder={t('logistics.operations.driverPayouts.destinationPlaceholder')}
                            disabled={busy} className="lx-driver-payout-input"
                          />
                        </label>
                        <label className="lx-t-small lx-driver-payout-field">
                          {t('logistics.operations.driverPayouts.externalReferenceLabel')}
                          <input
                            value={evidenceForm(payout.id).reference}
                            onChange={(event) => setEvidenceField(payout.id, 'reference', event.target.value)}
                            placeholder={t('logistics.operations.driverPayouts.externalReferencePlaceholder')}
                            disabled={busy} className="lx-driver-payout-input"
                          />
                        </label>
                        <label className="lx-t-small lx-driver-payout-field">
                          {t('logistics.operations.driverPayouts.evidenceAmountLabel')}
                          <input
                            type="number"
                            min="0.01"
                            step="0.01"
                            value={evidenceForm(payout.id).amount}
                            onChange={(event) => setEvidenceField(payout.id, 'amount', event.target.value)}
                            placeholder={t('logistics.operations.driverPayouts.evidenceAmountPlaceholder', { amount: payoutMoney(payout.payout_cents) })}
                            disabled={busy} className="lx-driver-payout-input"
                          />
                        </label>
                        <button type="button" className="lx-btn-secondary" onClick={() => runEvidenceAction(payout, 'record')} disabled={busy} data-track="ui.4b5626a282.12">
                          {t('logistics.operations.driverPayouts.recordEvidence')}
                        </button>
                      </>
                    )}
                  </div>
                )}
                {(payout.status === 'accrued' || payout.status === 'approved') && (
                  <label className="lx-t-small lx-driver-payout-field">
                    {t('logistics.operations.driverPayouts.noteLabel')}
                    <input
                      value={notes[payout.id] || ''}
                      onChange={(event) => setNotes((prev) => ({ ...prev, [payout.id]: event.target.value }))}
                      placeholder={t('logistics.operations.driverPayouts.notePlaceholder')}
                      disabled={busy} className="lx-driver-payout-input"
                    />
                  </label>
                )}
                <div className="lx-compact-stack lx-driver-payout-actions">
                  {payout.status === 'accrued' && (
                    <>
                      <button type="button" className="lx-btn-primary" onClick={() => runAction(payout, 'approve')} disabled={busy} data-track="ui.4b5626a282.4">
                        {t('logistics.operations.driverPayouts.approve')}
                      </button>
                      <button type="button" className="lx-btn-secondary" onClick={() => runAction(payout, 'void')} disabled={busy} data-track="ui.4b5626a282.5">
                        {t('logistics.operations.driverPayouts.void')}
                      </button>
                    </>
                  )}
                  {payout.status === 'approved' && (
                    <>
                      <button type="button" className="lx-btn-primary" onClick={() => runAction(payout, 'markPaid')} disabled={busy} data-track="ui.4b5626a282.6">
                        {t('logistics.operations.driverPayouts.markPaid')}
                      </button>
                      <button type="button" className="lx-btn-secondary" onClick={() => runAction(payout, 'void')} disabled={busy} data-track="ui.4b5626a282.7">
                        {t('logistics.operations.driverPayouts.void')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {current && total > 0 && (
        <div className="lx-compact-stack" role="navigation" aria-label={t('logistics.operations.driverPayouts.pagerLabel')}>
          <p className="lx-t-small lx-t-muted" role="status">
            {t('logistics.operations.driverPayouts.showing', { from: offset + 1, to: Math.min(offset + PAYOUT_PAGE_SIZE, total), total })}
          </p>
          <div className="lx-compact-stack lx-driver-payout-actions">
            <button type="button" className="lx-btn-secondary" disabled={loading || busyId !== null || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAYOUT_PAGE_SIZE))} data-track="ui.4b5626a282.8">
              {t('logistics.operations.driverPayouts.previous')}
            </button>
            <button type="button" className="lx-btn-secondary" disabled={loading || busyId !== null || offset + PAYOUT_PAGE_SIZE >= total} onClick={() => setOffset(offset + PAYOUT_PAGE_SIZE)} data-track="ui.4b5626a282.9">
              {t('logistics.operations.driverPayouts.next')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const OPS_LINKS = [
  {labelKey:'finance',path:'/logistics/operations/finance',icon:ClipboardList},
  { labelKey: 'sourcingOps', path: '/logistics/operations/sourcing-ops', icon: Search },
  { labelKey: 'organizerApprovals', path: '/logistics/operations/organizer-approvals', icon: Users },
  { labelKey: 'shipmentOps', path: '/logistics/operations/shipment-ops', icon: Ship },
  { labelKey: 'warehouseOps', path: '/logistics/operations/warehouse-ops', icon: Warehouse },
  { labelKey: 'allocations', path: '/logistics/operations/allocations', icon: Boxes },
  { labelKey: 'disputes', path: '/logistics/operations/disputes', icon: Scale },
];

/**
 * OperationsWorkspacePage - internal operations command surface (Phase 2).
 *
 * Shared LogisticsLayout for navigation; the ops sub-route tiles become a
 * compact keyboard-operable button row; KPI cards use token classes.
 * Non-operators see the shared workspace nav instead of a tile grid.
 */
export default function OperationsWorkspacePage() {
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const { user } = useAuth();
  const isOperator = canAccessOperationsWorkspace(user);
  const isAdminOperator = user?.role === 'admin' || user?.role === 'super_admin';
  const [stats, setStats] = useState(null);
  const [statsOwner, setStatsOwner] = useState(null);
  const [loading, setLoading] = useState(isOperator);
  const [error, setError] = useState(false);
  const statsRequest = useRef(0);
  const isFinanceStaff = isAdminOperator || user?.logistics_role === 'logistics_coordinator';

  const load = () => {
    if (!isOperator) return;
    const seq = ++statsRequest.current;
    setLoading(true);
    setStats(null);
    setError(false);
    adminGetStats()
      .then((res) => { if (seq === statsRequest.current) { if (!res?.data || ['sourcingRequests','pooledOrders','shipments','claims'].some(key => !Array.isArray(res.data[key]))) throw new Error('invalid stats'); setStats(res.data); setStatsOwner(user?.id); } })
      .catch(() => { if (seq === statsRequest.current) setError(true); })
      .finally(() => { if (seq === statsRequest.current) setLoading(false); });
  };

  useEffect(() => { load(); return () => { statsRequest.current += 1; }; }, [isOperator, user?.id]);

  const summary = useMemo(() => {
    const count = (rows, statuses = null) => {
      if (!Array.isArray(rows) || rows.some(row => knownCount(row?.count) === null || typeof row?.status !== 'string')) return null;
      const value = rows.filter(row => !statuses || statuses.includes(row.status)).reduce((sum, row) => sum + knownCount(row.count), 0);
      return Number.isSafeInteger(value) ? value : null;
    };
    return {
      sourcing: count(stats?.sourcingRequests, ['open', 'quoting', 'quoted', 'converting']),
      campaigns: count(stats?.pooledOrders),
      shipments: count(stats?.shipments),
      claims: count(stats?.claims),
      customsHold: count(stats?.shipments, ['customs_hold', 'exception']),
      openClaims: count(stats?.claims, ['open', 'under_review', 'escalated']),
    };
  }, [stats]);
  const countText = (value) => value === null ? '—' : value;

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience logistics-operator lx-operator-workspace"
        title={tx('logistics.operations.title', 'Operations Workspace')}
        subtitle={tx('logistics.operations.subtitle', 'One internal command surface for sourcing intake, active freight movement, warehouse flow, and logistics exceptions.')}
      >
        <div className="lx-workspaces">
          {!isOperator && (
            <div className="lx-card">
              <h2 className="lx-card-title">{tx('logistics.operations.internalOnly.title', 'Operations access is internal')}</h2>
              <p className="lx-t-small lx-t-muted" style={{ lineHeight: 1.7 }}>
                {tx('logistics.operations.internalOnly.body', 'This workspace is reserved for OxSteed logistics operators. Signed-in buyers and organizers can still use the Buyer, Organizer, Business Procurement, and Distributor workspaces to manage their own logistics activity.')}
              </p>
            </div>
          )}

          {isOperator && (
            <>
              <div className="lx-operator-routes" role="navigation" aria-label={tx('logistics.operations.routesLabel', 'Operations routes')}>
                {OPS_LINKS.filter(link => link.labelKey !== 'finance' || isFinanceStaff).map((link) => (
                  <Link key={link.path} to={link.path} className="lx-action-secondary">
                    <link.icon aria-hidden="true" size={18}/> {link.labelKey === 'finance' ? t('logistics.operations.routes.finance') : t(`logistics.admin.links.${link.labelKey}`)}
                  </Link>
                ))}
              </div>

              {loading && (
                <div className="lx-loading" role="status" aria-live="polite">
                  <span className="lx-spinner" aria-hidden="true" />
                  {tx('logistics.operations.loading', 'Loading operations metrics…')}
                </div>
              )}

              {!loading && error && (
                <div className="lx-data-error-banner" role="alert">
                  <div>
                    <h2>{tx('logistics.workspace.dataError.title', 'Data unavailable')}</h2>
                    <p>{tx('logistics.operations.error', "We couldn't load operations metrics right now. Please try again.")}</p>
                  </div>
                  <button type="button" className="lx-btn-secondary" onClick={load} data-track="ui.4b5626a282.1">
                    {tx('logistics.workspace.dataError.retry', 'Try again')}
                  </button>
                </div>
              )}

              {!loading && !error && statsOwner === user?.id && (
                <>
                  <div className="lx-kpi-grid">
                    {[
                      { label: tx('logistics.operations.kpis.sourcingQueue', 'Sourcing queue'), value: summary.sourcing, icon: Search },
                      { label: tx('logistics.operations.kpis.campaigns', 'Campaigns'), value: summary.campaigns, icon: Users },
                      { label: tx('logistics.operations.kpis.trackedShipments', 'Tracked shipments'), value: summary.shipments, icon: Ship },
                      { label: tx('logistics.operations.kpis.claimsDisputes', 'Claims & disputes'), value: summary.claims, icon: Scale },
                    ].map((k) => (
                      <div key={k.label} className="lx-kpi-card">
                        <div className="lx-kpi-icon" aria-hidden="true"><k.icon size={22}/></div>
                        <div className="lx-kpi-value">{countText(k.value)}</div>
                        <div className="lx-kpi-label">{k.label}</div>
                      </div>
                    ))}
                  </div>

                  <div className="lx-card">
                    <div className="lx-section-header">
                      <h2 className="lx-section-title">{tx('logistics.operations.priorities.title', 'Operations priorities')}</h2>
                      {isAdminOperator && <Link to="/admin/logistics" className="lx-link lx-operator-link">{tx('logistics.operations.priorities.fullAdmin', 'Full admin dashboard')}</Link>}
                    </div>
                    <div className="lx-two-col">
                      <div>
                        <h3 className="lx-t-semibold lx-t-small lx-mb-4">{tx('logistics.operations.priorities.queues', 'Immediate queues')}</h3>
                        <ul className="lx-t-small lx-t-muted" style={{ margin: 0, paddingInlineStart: '1.1rem', lineHeight: 1.8 }}>
                          <li>{summary.sourcing === null ? t('logistics.workspace.dataError.title') : tx('logistics.operations.priorities.sourcingTouch', '{{count}} sourcing requests require routing, quoting, or operator touch.', { count: summary.sourcing })}</li>
                          <li>{summary.customsHold === null ? t('logistics.workspace.dataError.title') : tx('logistics.operations.priorities.customsHold', '{{count}} shipments are in customs hold or exception posture.', { count: summary.customsHold })}</li>
                          <li>{summary.openClaims === null ? t('logistics.workspace.dataError.title') : tx('logistics.operations.priorities.openClaims', '{{count}} claims remain open for review.', { count: summary.openClaims })}</li>
                        </ul>
                      </div>
                      <div>
                        <h3 className="lx-t-semibold lx-t-small lx-mb-4">{tx('logistics.operations.priorities.operatorRoutes', 'Operator routes')}</h3>
                        <div className="lx-compact-stack">
                          <Link to="/logistics/operations/sourcing-ops" className="lx-link lx-operator-link">{tx('logistics.operations.priorities.openSourcing', 'Open sourcing intake queue →')}</Link>
                          <Link to="/logistics/operations/shipment-ops" className="lx-link lx-operator-link">{tx('logistics.operations.priorities.openFreight', 'Open freight and milestone queue →')}</Link>
                          <Link to="/logistics/operations/warehouse-ops" className="lx-link lx-operator-link">{tx('logistics.operations.priorities.openWarehouse', 'Open warehouse receipt queue →')}</Link>
                          <Link to="/logistics/operations/disputes" className="lx-link lx-operator-link">{tx('logistics.operations.priorities.openDisputes', 'Open disputes and refund review →')}</Link>
                        </div>
                      </div>
                    </div>
                  </div>

                </>
              )}
              <DriverPayoutsSection key={user?.id} />
            </>
          )}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
