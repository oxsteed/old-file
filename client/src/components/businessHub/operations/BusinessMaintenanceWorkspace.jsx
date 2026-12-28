import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import KPI from '../WorkspaceKPI';
import WorkspaceRoomState from '../WorkspaceRoomState';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import { fmtDate } from '../finance/financePresentation';
import { formatMoney } from '../../../lib/format';
import { createBusinessProperty, listBusinessMaintenanceRequests, listBusinessProperties } from '../../../api/maintenanceRequests';

const fmt$ = (n, currency = 'USD') => formatMoney(n, { currency });

export default function BusinessMaintenanceWorkspace({ businessId, scopeKey, currency, onUpdate, onConvert }) {
  const { t } = useTranslation();
  const [drafts, setDrafts] = useState({});
  // G-17: property filter + property management for this business.
  const [propertyFilter, setPropertyFilter] = useState('');
  const [showPropertyForm, setShowPropertyForm] = useState(false);
  const [propertyForm, setPropertyForm] = useState({ label: '', address: '' });
  // One query scope owns each page, including the unfiltered first page.
  const [page, setPage] = useState(0);
  const readProperties = useCallback(async () => {
    const rows = await listBusinessProperties(businessId, {}, { strict: true });
    if (!Array.isArray(rows)) throw new Error('Invalid property list');
    return rows;
  }, [businessId]);
  const propertyResource = useWorkspaceResource({ scopeKey, enabled: Boolean(businessId), read: readProperties });
  const properties = propertyResource.data || [];
  const readRequests = useCallback(async () => {
    const data = await listBusinessMaintenanceRequests(businessId, {
      ...(propertyFilter ? { property_id: propertyFilter } : {}), offset: page * 100, limit: 100,
    });
    if (!Array.isArray(data?.requests) || !data?.stats || typeof data.stats !== 'object') throw new Error('Invalid maintenance page');
    return data;
  }, [businessId, propertyFilter, page]);
  const requestResource = useWorkspaceResource({
    scopeKey: JSON.stringify([scopeKey, propertyFilter, page]), enabled: Boolean(businessId), read: readRequests,
  });
  const onRefresh = requestResource.reload;
  const visibleRequests = requestResource.data?.requests || [];
  const visibleStats = requestResource.data?.stats || {};
  function applyPropertyFilter(nextFilter) {
    setPropertyFilter(nextFilter);
    setPage(0);
  }
  async function updateAndRefresh(id, payload) {
    if (await onUpdate(id, payload)) await onRefresh();
  }
  async function convertAndRefresh(id) {
    if (await onConvert(id)) await onRefresh();
  }

  async function handleCreateProperty(event) {
    event.preventDefault();
    if (!propertyForm.label.trim()) return;
    try {
      await createBusinessProperty(businessId, {
        label: propertyForm.label.trim(),
        address: propertyForm.address.trim() || undefined,
      });
      await propertyResource.reload();
      setPropertyForm({ label: '', address: '' });
      setShowPropertyForm(false);
      toast.success(t('businessHub.maintenance.propertyCreated'));
    } catch {
      toast.error(t('businessHub.maintenance.propertyCreateFail'));
    }
  }

  function getDraft(request) {
    return drafts[request.id] || {
      status: request.status,
      workflow_stage: request.workflow_stage || 'intake',
      scheduled_start_at: request.scheduled_start_at ? String(request.scheduled_start_at).slice(0, 16) : '',
      assigned_helper_id: request.assigned_helper_id || '',
      tenant_visible_notes: request.tenant_visible_notes || '',
      actual_cost: request.actual_cost || '',
      vendor_name: request.vendor_name || '',
      billable_party: request.billable_party || 'owner',
      resolution_summary: request.resolution_summary || '',
      // Batch J (342, 347): relocation note + return date, and the
      // property the request belongs to (re-link before conversion).
      property_id: request.property_id || '',
      relocation_note: request.relocation_note || '',
      relocation_until: request.relocation_until ? String(request.relocation_until).slice(0, 10) : '',
    };
  }

  function patchDraft(id, patch) {
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] || {}), ...patch } }));
  }

  return (
    <div>
      {requestResource.status === 'ready' && <div className="bh-kpi-grid">
        <KPI label={t('businessHub.rooms.openRequests')} value={visibleStats.open_count || 0} cls="warn" sub={t('businessHub.rooms.openRequestsHint')} />
        <KPI label={t('businessHub.rooms.completed')} value={visibleStats.completed_count || 0} cls="positive" sub={t('businessHub.rooms.completedHint')} />
        <KPI label={t('businessHub.rooms.followUpsDue')} value={visibleStats.follow_up_count || 0} cls="warn" sub={t('businessHub.rooms.followUpsDueHint')} />
        <KPI label={t('businessHub.rooms.slaAtRisk')} value={visibleStats.overdue_sla_count || 0} cls="danger" sub={t('businessHub.rooms.slaAtRiskHint')} />
        <KPI label={t('businessHub.rooms.trackedCost')} value={fmt$(visibleStats.actual_cost_total || 0, currency)} sub={t('businessHub.rooms.trackedCostHint')} />
      </div>}

      {/* G-17: separate work by property. */}
      <div className="bh-card" style={{ marginBottom: '1rem' }}>
        <div className="bh-card-header">
          <div>
            <h2>{t('businessHub.maintenance.propertiesTitle')}</h2>
            <p>{t('businessHub.maintenance.propertiesDescription')}</p>
          </div>
          <div className="bh-header-actions">
            {propertyResource.status === 'ready' && <label>
              {t('businessHub.maintenance.propertyFilter')}
              <select value={propertyFilter} onChange={(e) => applyPropertyFilter(e.target.value)}>
                <option value="">{t('businessHub.maintenance.allProperties')}</option>
                {properties.map((property) => (
                  <option key={property.id} value={property.id}>{property.label}</option>
                ))}
              </select>
            </label>}
            <button className="bh-btn" onClick={() => setShowPropertyForm((v) => !v)} data-track="ui.83b215c0c9.110">{t('businessHub.maintenance.addProperty')}</button>
          </div>
        </div>
        {propertyResource.status !== 'ready' && <WorkspaceRoomState resource={propertyResource} loadingLabel={t('businessHub.rooms.loadingMaintenance')} />}
        {showPropertyForm && (
          <form onSubmit={handleCreateProperty} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', padding: '0 1rem 1rem' }} data-track="ui.83b215c0c9.111">
            <input
              value={propertyForm.label}
              onChange={(e) => setPropertyForm((p) => ({ ...p, label: e.target.value }))}
              placeholder={t('businessHub.maintenance.propertyNamePlaceholder')}
              aria-label={t('businessHub.maintenance.propertyName')}
              maxLength={200}
              required
            />
            <input
              value={propertyForm.address}
              onChange={(e) => setPropertyForm((p) => ({ ...p, address: e.target.value }))}
              placeholder={t('businessHub.maintenance.propertyAddressPlaceholder')}
              aria-label={t('businessHub.maintenance.propertyAddress')}
              maxLength={500}
            />
            <button className="bh-btn" type="submit" data-track="ui.83b215c0c9.112">{t('businessHub.maintenance.saveProperty')}</button>
          </form>
        )}
      </div>

      <div className="bh-card">
        <div className="bh-card-header">
          <div>
            <h2>{t('businessHub.rooms.propertyMaintenanceTitle')}</h2>
            <p>{t('businessHub.rooms.propertyMaintenanceDescription')}</p>
          </div>
          <div className="bh-header-actions">
            <Link className="bh-btn" to={`/business/${businessId}/maintenance-request`} target="_blank" rel="noopener noreferrer">
              {t('businessHub.rooms.openTenantForm')}
            </Link>
            <button className="bh-btn" onClick={onRefresh} data-track="ui.83b215c0c9.61">{t('businessHub.rooms.refresh')}</button>
          </div>
        </div>

        <WorkspaceRoomState resource={requestResource} loadingLabel={t('businessHub.rooms.loadingMaintenance')}>
        {visibleRequests.length === 0 ? (
          <div className="bh-empty">
            <p style={{ fontWeight: 700 }}>{t('businessHub.rooms.noMaintenanceRequests')}</p>
            <p>{t('businessHub.rooms.noMaintenanceRequestsDescription')}</p>
          </div>
        ) : (
          <div className="bh-maint-list">
            {visibleRequests.map((request) => {
              const draft = getDraft(request);
              // G6-R1 (D-1820): the server says, per row, whether converting
              // is blocked for this viewer and why; the button is disabled
              // with that reason instead of 409ing after the click.
              const convertBlockedText = request.convert_blocked_reason === 'owner_approval_pending'
                ? t('businessHub.rooms.convertApprovalPending')
                : request.convert_blocked_reason === 'owner_approval_declined'
                  ? t('businessHub.rooms.convertApprovalDeclined')
                  : request.convert_blocked_reason === 'owner_approval_required'
                    ? t('businessHub.rooms.convertApprovalRequired')
                    : '';
              return (
                <article className="bh-maint-card" key={request.id}>
                  <div className="bh-maint-main">
                    <div>
                      <span className={`bh-status-badge bh-status-${request.status}`}>{['reported','acknowledged','scheduled','in_progress','completed','cancelled','closed'].includes(request.status) ? t(`businessHub.rooms.status_${request.status}`) : t('businessHub.rooms.statusUnknown')}</span>
                      <h3>{request.title}</h3>
                      <p>{request.description}</p>
                    </div>
                    <div className="bh-maint-meta">
                      <span>{['plumbing','electrical','hvac','appliance','structural','cleaning','other'].includes(request.issue_category) ? t(`businessHub.rooms.category_${request.issue_category}`) : t('businessHub.rooms.category_other')}</span>
                      <span>{['low','normal','high','urgent','emergency'].includes(request.urgency) ? t(`businessHub.rooms.urgency_${request.urgency}`) : t('businessHub.rooms.urgency_normal')}</span>
                      <span>{fmtDate(request.created_at)}</span>
                      {request.unit_label && <span>{t('businessHub.rooms.unitLabel', { unit: request.unit_label })}</span>}
                      {request.job_id && <Link to={`/jobs/${request.job_id}`}>{t('businessHub.rooms.jobCreated')}</Link>}
                    </div>
                  </div>

                  {(request.photo_urls || []).length > 0 && (
                    <div className="bh-maint-photos">
                      {request.photo_urls.slice(0, 5).map((url) => (
                        <a key={url} href={url} target="_blank" rel="noopener noreferrer" data-track="ui.83b215c0c9.62">
                          <img src={url} alt="" loading="lazy" />
                        </a>
                      ))}
                    </div>
                  )}

                  <div className="bh-maint-details">
                    {request.property_name && <p><strong>{t('businessHub.maintenance.property')}:</strong> {request.property_name}</p>}
                    {request.property_label && <p><strong>{t('businessHub.rooms.property')}:</strong> {request.property_label}</p>}
                    {request.follow_up_due_at && <p><strong>{t('businessHub.rooms.followUpDue')}:</strong> {fmtDate(request.follow_up_due_at)}</p>}
                    {request.follow_up_done_at && <p><strong>{t('businessHub.rooms.followUpDone')}:</strong> {fmtDate(request.follow_up_done_at)}</p>}
                    {request.relocation_note && <p><strong>{t('businessHub.rooms.relocationNote')}:</strong> {request.relocation_note}{request.relocation_until ? ` (${t('businessHub.rooms.relocationUntil')} ${fmtDate(request.relocation_until)})` : ''}</p>}
                    {request.preferred_times && <p><strong>{t('businessHub.rooms.preferredTimes')}:</strong> {request.preferred_times}</p>}
                    {request.access_notes && <p><strong>{t('businessHub.rooms.access')}:</strong> {request.access_notes}</p>}
                    {request.template_intake?.location_area && <p><strong>{t('businessHub.rooms.area')}:</strong> {request.template_intake.location_area}</p>}
                    {request.template_intake?.asset_label && <p><strong>{t('businessHub.rooms.asset')}:</strong> {request.template_intake.asset_label}</p>}
                    {request.template_intake?.entry_preference && <p><strong>{t('businessHub.rooms.entryPreference')}:</strong> {request.template_intake.entry_preference}</p>}
                    {request.permission_to_enter && <p><strong>{t('businessHub.rooms.permission')}:</strong> {t('businessHub.rooms.permissionGranted')}</p>}
                  </div>

                  <div className="bh-maint-controls">
                    <label>
                      {t('businessHub.rooms.workflowStage')}
                      <select value={draft.workflow_stage} onChange={(e) => patchDraft(request.id, { workflow_stage: e.target.value })}>
                        {['intake', 'triage', 'dispatch', 'scheduled', 'repair', 'follow_up', 'closed'].map((stage) => (
                          <option key={stage} value={stage}>{stage.replaceAll('_', ' ')}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.status')}
                      <select value={draft.status} onChange={(e) => patchDraft(request.id, { status: e.target.value })}>
                        {['reported', 'accepted', 'scheduled', 'assigned', 'in_progress', 'completed', 'rejected', 'cancelled'].map((status) => (
                          <option key={status} value={status}>{status.replaceAll('_', ' ')}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.schedule')}
                      <input type="datetime-local" value={draft.scheduled_start_at || ''} onChange={(e) => patchDraft(request.id, { scheduled_start_at: e.target.value })} />
                    </label>
                    <label>
                      {t('businessHub.rooms.helperId')}
                      <input value={draft.assigned_helper_id || ''} onChange={(e) => patchDraft(request.id, { assigned_helper_id: e.target.value })} placeholder={t('businessHub.rooms.optionalHelperId')} />
                    </label>
                    <label>
                      {t('businessHub.rooms.vendorHandyman')}
                      <input value={draft.vendor_name || ''} onChange={(e) => patchDraft(request.id, { vendor_name: e.target.value })} placeholder={t('businessHub.rooms.optional')} />
                    </label>
                    <label>
                      {t('businessHub.rooms.actualCost')}
                      <input type="number" min="0" step="0.01" value={draft.actual_cost || ''} onChange={(e) => patchDraft(request.id, { actual_cost: e.target.value })} placeholder="0.00" />
                    </label>
                    <label>
                      {t('businessHub.rooms.billTo')}
                      <select value={draft.billable_party || 'owner'} onChange={(e) => patchDraft(request.id, { billable_party: e.target.value })}>
                        {['owner', 'tenant', 'hoa', 'internal'].map((value) => (
                          <option key={value} value={value}>{t(`businessHub.rooms.billableParty_${value}`)}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.moveProperty')}
                      <select value={draft.property_id || ''} disabled={!!request.job_id} onChange={(e) => { if (e.target.value) patchDraft(request.id, { property_id: e.target.value }); }}>
                        <option value="">—</option>
                        {properties.map((property) => (
                          <option key={property.id} value={property.id}>{property.label}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {t('businessHub.rooms.relocationNote')}
                      <input value={draft.relocation_note || ''} onChange={(e) => patchDraft(request.id, { relocation_note: e.target.value })} maxLength={2000} />
                    </label>
                    <label>
                      {t('businessHub.rooms.relocationUntil')}
                      <input type="date" value={draft.relocation_until || ''} onChange={(e) => patchDraft(request.id, { relocation_until: e.target.value })} />
                    </label>
                    <label className="wide">
                      {t('businessHub.rooms.tenantVisibleUpdate')}
                      <textarea value={draft.tenant_visible_notes || ''} onChange={(e) => patchDraft(request.id, { tenant_visible_notes: e.target.value })} rows={2} placeholder={t('businessHub.rooms.tenantVisiblePlaceholder')} />
                    </label>
                    <label className="wide">
                      {t('businessHub.rooms.resolutionSummary')}
                      <textarea value={draft.resolution_summary || ''} onChange={(e) => patchDraft(request.id, { resolution_summary: e.target.value })} rows={2} placeholder={t('businessHub.rooms.resolutionPlaceholder')} />
                    </label>
                  </div>

                  <div className="bh-maint-actions">
                    <button className="bh-btn primary" onClick={() => updateAndRefresh(request.id, draft)} data-track="ui.83b215c0c9.63">{t('businessHub.rooms.saveUpdate')}</button>
                    {request.status === 'completed' && !request.follow_up_done_at && (
                      <button className="bh-btn" onClick={() => updateAndRefresh(request.id, { status: request.status, follow_up_done: true })} data-track="ui.83b215c0c9.117">{t('businessHub.rooms.markFollowUpDone')}</button>
                    )}
                    {/* G6-R4 (slice E, D-1867): a duplicate-linked request
                        must not convert; the server 409s it too. */}
                    <button className="bh-btn" onClick={() => convertAndRefresh(request.id)} disabled={!!request.job_id || !!request.convert_blocked_reason || !!request.duplicate_of_id} title={convertBlockedText || undefined} data-track="ui.83b215c0c9.64">
                      {request.job_id ? t('businessHub.rooms.alreadyConverted') : request.duplicate_of_id ? t('businessHub.rooms.duplicateRequest') : t('businessHub.rooms.convertToJob')}
                    </button>
                    <Link className="bh-btn" to="/helpers">{t('businessHub.rooms.findHelper')}</Link>
                  </div>
                </article>
              );
            })}
          </div>
        )}
        {visibleStats.total > 100 && (
          <div className="bh-maint-pager" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', padding: '0 1rem 1rem' }}>
            <button className="bh-btn" type="button" disabled={page === 0} onClick={() => setPage(page - 1)} data-track="ui.83b215c0c9.121">{t('common.previous')}</button>
            <span>{t('common.pageStatus', { from: page * 100 + 1, to: Math.min(visibleStats.total, page * 100 + visibleRequests.length), total: visibleStats.total })}</span>
            <button className="bh-btn" type="button" disabled={page * 100 + visibleRequests.length >= visibleStats.total} onClick={() => setPage(page + 1)} data-track="ui.83b215c0c9.122">{t('common.next')}</button>
          </div>
        )}
        </WorkspaceRoomState>
      </div>
    </div>
  );
}
