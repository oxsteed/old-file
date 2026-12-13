import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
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
  deliveryMoney,
} from '../../api/delivery';
import { canAccessOperationsWorkspace } from '../../utils/logisticsWorkspaces';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';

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
  // Group 14 Slice 5j (749, D-792): payout amounts render through
  // deliveryMoney (currency- and locale-aware) instead of a hardcoded
  // '$' plus two fixed decimals. Delivery pricing is USD; the helper
  // supplies the symbol and the locale's grouping.
  const payoutMoney = (cents) => deliveryMoney(cents, i18n.language, 'USD');
  const [status, setStatus] = useState('all');
  const [payouts, setPayouts] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
    setLoading(true);
    setError('');
    listInternalDriverPayouts(nextStatus === 'all' ? null : nextStatus, { limit: PAYOUT_PAGE_SIZE, offset: nextOffset })
      .then((data) => {
        const nextTotal = Number(data?.total ?? 0);
        setTotal(nextTotal);
        // An action on the last page can empty it; step back to the last
        // non-empty page instead of showing a false-empty list.
        if (nextTotal > 0 && nextOffset >= nextTotal) {
          setOffset(Math.floor((nextTotal - 1) / PAYOUT_PAGE_SIZE) * PAYOUT_PAGE_SIZE);
          return;
        }
        setPayouts(data?.payouts || []);
      })
      .catch((err) => setError(err?.response?.data?.message || err?.message || t('logistics.operations.driverPayouts.loadFailed')))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(status, offset); }, [status, offset]);

  const runAction = async (payout, action) => {
    const reference = (references[payout.id] || '').trim();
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
    setBusyId(payout.id);
    setError('');
    setNotice('');
    try {
      const note = (notes[payout.id] || '').trim() || undefined;
      if (action === 'approve') await approveInternalDriverPayout(payout.id, note);
      if (action === 'markPaid') await markInternalDriverPayoutPaid(payout.id, reference, note);
      if (action === 'void') await voidInternalDriverPayout(payout.id, note);
      setNotice(t(`logistics.operations.driverPayouts.${action}Done`));
      load(status, offset);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || t('logistics.operations.driverPayouts.actionFailed'));
    } finally {
      setBusyId(null);
    }
  };

  // ADMIN-B3: record external (bank/Venmo/other) payment evidence, then a
  // second operator attests to close the payout. The server refuses
  // same-person attestation and recorder-equals-approver; errors surface.
  const runEvidenceAction = async (payout, action) => {
    const form = evidenceForm(payout.id);
    const amountCents = Math.round(Number(form.amount) * 100);
    if (action === 'record' && (!form.destination.trim() || !form.reference.trim() || !Number.isInteger(amountCents) || amountCents <= 0)) {
      setError(t('logistics.operations.driverPayouts.evidenceRequired'));
      return;
    }
    if (action === 'record' && amountCents !== Number(payout.payout_cents)) {
      setError(t('logistics.operations.driverPayouts.evidenceAmountMismatch', { amount: payoutMoney(payout.payout_cents) }));
      return;
    }
    if (action === 'attest' && !window.confirm(t('logistics.operations.driverPayouts.confirmAttest'))) return;
    if (action === 'withdraw' && !window.confirm(t('logistics.operations.driverPayouts.confirmWithdraw'))) return;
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
      load(status, offset);
    } catch (err) {
      setError(err?.response?.data?.message || err?.response?.data?.error || err?.message || t('logistics.operations.driverPayouts.actionFailed'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="lx-card">
      <div className="lx-section-header">
        <h2 className="lx-section-title">{t('logistics.operations.driverPayouts.title')}</h2>
        <button type="button" className="lx-btn-secondary" onClick={() => load(status, offset)} disabled={loading} data-track="ui.4b5626a282.2">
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
            onClick={() => { setStatus(value); setOffset(0); }} data-track="ui.4b5626a282.3"
          >
            {t(`logistics.operations.driverPayouts.filter${value[0].toUpperCase()}${value.slice(1)}`)}
          </button>
        ))}
      </div>
      {notice && <p className="lx-t-small lx-driver-payout-notice" role="status">{notice}</p>}
      {error && <p className="lx-t-small lx-driver-payout-error" role="alert">{error}</p>}
      {loading && <p className="lx-t-small lx-t-muted">{t('logistics.operations.driverPayouts.loading')}</p>}
      {!loading && !error && payouts.length === 0 && (
        <p className="lx-t-small lx-t-muted">{t('logistics.operations.driverPayouts.empty')}</p>
      )}
      {!loading && payouts.length > 0 && (
        <div className="lx-compact-stack">
          {payouts.map((payout) => {
            const driver = [payout.first_name, payout.last_name].filter(Boolean).join(' ') || payout.driver_email || t('logistics.operations.driverPayouts.unknownDriver');
            const busy = busyId === payout.id;
            return (
              <div key={payout.id} className="lx-card lx-driver-payout-card">
                <div className="lx-section-header">
                  <strong>{driver}</strong>
                  <span className="lx-t-small lx-t-muted">{t(`logistics.operations.driverPayouts.status${payout.status[0].toUpperCase()}${payout.status.slice(1)}`)}</span>
                </div>
                <p className="lx-t-small lx-t-muted lx-driver-payout-meta">
                  {t('logistics.operations.driverPayouts.amount', { amount: payoutMoney(payout.payout_cents) })}
                  {payout.job_reference ? ` · ${t('logistics.operations.driverPayouts.job', { reference: payout.job_reference })}` : ''}
                  {payout.payment_reference ? ` · ${t('logistics.operations.driverPayouts.reference', { reference: payout.payment_reference })}` : ''}
                  {' · '}
                  <Link to={`/delivery/payouts/${payout.id}`}>{t('delivery.driverPayoutHistory.viewDetail')}</Link>
                </p>
                {(payout.status === 'approved') && (
                  <label className="lx-t-small lx-driver-payout-field">
                    {t('logistics.operations.driverPayouts.paymentReferenceLabel')}
                    <input
                      value={references[payout.id] || ''}
                      onChange={(event) => setReferences((prev) => ({ ...prev, [payout.id]: event.target.value }))}
                      placeholder={t('logistics.operations.driverPayouts.paymentReferencePlaceholder')}
                      className="lx-driver-payout-input"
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
                            method: t(`logistics.operations.driverPayouts.method${payout.external_evidence.method[0].toUpperCase()}${payout.external_evidence.method.slice(1)}`),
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
                            className="lx-driver-payout-input"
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
                            className="lx-driver-payout-input"
                          />
                        </label>
                        <label className="lx-t-small lx-driver-payout-field">
                          {t('logistics.operations.driverPayouts.externalReferenceLabel')}
                          <input
                            value={evidenceForm(payout.id).reference}
                            onChange={(event) => setEvidenceField(payout.id, 'reference', event.target.value)}
                            placeholder={t('logistics.operations.driverPayouts.externalReferencePlaceholder')}
                            className="lx-driver-payout-input"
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
                            className="lx-driver-payout-input"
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
                      className="lx-driver-payout-input"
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
      {!loading && total > 0 && (
        <div className="lx-compact-stack" role="navigation" aria-label={t('logistics.operations.driverPayouts.pagerLabel')}>
          <p className="lx-t-small lx-t-muted" role="status">
            {t('logistics.operations.driverPayouts.showing', { from: offset + 1, to: Math.min(offset + PAYOUT_PAGE_SIZE, total), total })}
          </p>
          <div className="lx-compact-stack lx-driver-payout-actions">
            <button type="button" className="lx-btn-secondary" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAYOUT_PAGE_SIZE))} data-track="ui.4b5626a282.8">
              {t('logistics.operations.driverPayouts.previous')}
            </button>
            <button type="button" className="lx-btn-secondary" disabled={loading || offset + PAYOUT_PAGE_SIZE >= total} onClick={() => setOffset(offset + PAYOUT_PAGE_SIZE)} data-track="ui.4b5626a282.9">
              {t('logistics.operations.driverPayouts.next')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const OPS_LINKS = [
  {labelKey:'finance',path:'/logistics/operations/finance',icon:'📋'},
  { labelKey: 'sourcingOps', path: '/logistics/operations/sourcing-ops', icon: '🔍' },
  { labelKey: 'organizerApprovals', path: '/logistics/operations/organizer-approvals', icon: '🧭' },
  { labelKey: 'shipmentOps', path: '/logistics/operations/shipment-ops', icon: '🚦' },
  { labelKey: 'warehouseOps', path: '/logistics/operations/warehouse-ops', icon: '🏬' },
  { labelKey: 'allocations', path: '/logistics/operations/allocations', icon: '📊' },
  { labelKey: 'disputes', path: '/logistics/operations/disputes', icon: '⚖️' },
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
  const [loading, setLoading] = useState(isOperator);
  const [error, setError] = useState(false);

  const load = () => {
    if (!isOperator) return;
    setLoading(true);
    setError(false);
    adminGetStats()
      .then((res) => setStats(res.data || null))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [isOperator]);

  const summary = useMemo(() => ({
    sourcing: (stats?.sourcingRequests || []).reduce((sum, row) => sum + Number(row.count || 0), 0),
    campaigns: (stats?.pooledOrders || []).reduce((sum, row) => sum + Number(row.count || 0), 0),
    shipments: (stats?.shipments || []).reduce((sum, row) => sum + Number(row.count || 0), 0),
    claims: (stats?.claims || []).reduce((sum, row) => sum + Number(row.count || 0), 0),
    customsHold: (stats?.shipments || []).filter((row) => ['customs_hold', 'exception'].includes(row.status)).reduce((sum, row) => sum + Number(row.count || 0), 0),
    openClaims: (stats?.claims || []).filter((row) => ['open', 'under_review', 'escalated'].includes(row.status)).reduce((sum, row) => sum + Number(row.count || 0), 0),
  }), [stats]);

  return (
    <PageShell>
      <LogisticsLayout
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
              <div className="lx-compact-links" role="navigation" aria-label={tx('logistics.operations.routesLabel', 'Operations routes')}>
                {OPS_LINKS.map((link) => (
                  <Link key={link.path} to={link.path} className="lx-action-secondary">
                    <span aria-hidden="true">{link.icon}</span> {tx(`logistics.operations.routes.${link.labelKey}`, link.labelKey)}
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

              {!loading && !error && (
                <>
                  <div className="lx-kpi-grid">
                    {[
                      { label: tx('logistics.operations.kpis.sourcingQueue', 'Sourcing queue'), value: summary.sourcing, icon: '🔍' },
                      { label: tx('logistics.operations.kpis.campaigns', 'Campaigns'), value: summary.campaigns, icon: '🤝' },
                      { label: tx('logistics.operations.kpis.trackedShipments', 'Tracked shipments'), value: summary.shipments, icon: '🚢' },
                      { label: tx('logistics.operations.kpis.claimsDisputes', 'Claims & disputes'), value: summary.claims, icon: '⚖️' },
                    ].map((k) => (
                      <div key={k.label} className="lx-kpi-card">
                        <div className="lx-kpi-icon" aria-hidden="true">{k.icon}</div>
                        <div className="lx-kpi-value">{k.value}</div>
                        <div className="lx-kpi-label">{k.label}</div>
                      </div>
                    ))}
                  </div>

                  <div className="lx-card">
                    <div className="lx-section-header">
                      <h2 className="lx-section-title">{tx('logistics.operations.priorities.title', 'Operations priorities')}</h2>
                      {isAdminOperator && <Link to="/admin/logistics" className="lx-link">{tx('logistics.operations.priorities.fullAdmin', 'Full admin dashboard')}</Link>}
                    </div>
                    <div className="lx-two-col">
                      <div>
                        <h3 className="lx-t-semibold lx-t-small lx-mb-4">{tx('logistics.operations.priorities.queues', 'Immediate queues')}</h3>
                        <ul className="lx-t-small lx-t-muted" style={{ margin: 0, paddingInlineStart: '1.1rem', lineHeight: 1.8 }}>
                          <li>{tx('logistics.operations.priorities.sourcingTouch', '{{count}} sourcing requests require routing, quoting, or operator touch.', { count: summary.sourcing })}</li>
                          <li>{tx('logistics.operations.priorities.customsHold', '{{count}} shipments are in customs hold or exception posture.', { count: summary.customsHold })}</li>
                          <li>{tx('logistics.operations.priorities.openClaims', '{{count}} claims remain open for review.', { count: summary.openClaims })}</li>
                        </ul>
                      </div>
                      <div>
                        <h3 className="lx-t-semibold lx-t-small lx-mb-4">{tx('logistics.operations.priorities.operatorRoutes', 'Operator routes')}</h3>
                        <div className="lx-compact-stack">
                          <Link to="/logistics/operations/sourcing-ops" className="lx-link">{tx('logistics.operations.priorities.openSourcing', 'Open sourcing intake queue →')}</Link>
                          <Link to="/logistics/operations/shipment-ops" className="lx-link">{tx('logistics.operations.priorities.openFreight', 'Open freight and milestone queue →')}</Link>
                          <Link to="/logistics/operations/warehouse-ops" className="lx-link">{tx('logistics.operations.priorities.openWarehouse', 'Open warehouse receipt queue →')}</Link>
                          <Link to="/logistics/operations/disputes" className="lx-link">{tx('logistics.operations.priorities.openDisputes', 'Open disputes and refund review →')}</Link>
                        </div>
                      </div>
                    </div>
                  </div>

                  <DriverPayoutsSection />
                </>
              )}
            </>
          )}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
