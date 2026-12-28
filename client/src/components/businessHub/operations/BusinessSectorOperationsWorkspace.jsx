import { lazy, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import WorkspaceRoomState from '../WorkspaceRoomState';
import { getPropertyOperationsWorkspace } from '../../../api/propertyOperations';
import { getTradesOperationsWorkspace } from '../../../api/tradesOperations';
import { getBeautyOperationsWorkspace } from '../../../api/beautyOperations';
import { getCreativeOperationsWorkspace } from '../../../api/creativeOperations';
import { getProfessionalOperationsWorkspace } from '../../../api/professionalOperations';
import { getContinuityOperationsWorkspace } from '../../../api/continuityOperations';

const ROOMS = {
  'property-ops': { Component: lazy(() => import('../PropertyOperationsTab')), read: getPropertyOperationsWorkspace, loading: 'loadingPropertyOps', rows: ['units','packages','compliance','recentRequests','followUps'] },
  'trades-ops': { Component: lazy(() => import('../TradesOperationsTab')), read: getTradesOperationsWorkspace, loading: 'loadingTradesOps', rows: ['diagnostics','recommendations','trustRecords'] },
  'beauty-ops': { Component: lazy(() => import('../BeautyOperationsTab')), read: getBeautyOperationsWorkspace, loading: 'loadingBeautyOps', rows: ['intakeRequests','packages','trustRecords','upcomingAppointments'] },
  'creative-ops': { Component: lazy(() => import('../CreativeOperationsTab')), read: getCreativeOperationsWorkspace, loading: 'loadingCreativeOps', rows: ['intakeRequests','packages','approvalRecords'] },
  'professional-ops': { Component: lazy(() => import('../ProfessionalOperationsTab')), read: getProfessionalOperationsWorkspace, loading: 'loadingProfessionalOps', rows: ['engagementRequests','packages','complianceRecords'] },
  'continuity-ops': { Component: lazy(() => import('../ContinuityOperationsTab')), read: getContinuityOperationsWorkspace, loading: 'loadingContinuityOps', rows: ['intakeRequests','plans','trustRecords','upcomingAppointments'] },
};

export const isSectorOperationsRoom = room => Object.prototype.hasOwnProperty.call(ROOMS, room);
const record = value => value && typeof value === 'object' && !Array.isArray(value);

const SETTINGS_LISTS = {
  'property-ops': ['supported_issue_categories','trust_artifacts','managed_property_types'],
  'trades-ops': ['supported_issue_types','service_asset_types','trust_artifacts'],
  'beauty-ops': ['service_focuses','concern_tags','trust_artifacts','consent_requirements'],
  'creative-ops': ['gallery_focus_tags','deliverable_types','trust_artifacts'],
  'professional-ops': ['document_checklist','obligation_types','trust_artifacts'],
  'continuity-ops': ['intake_focuses','trust_artifacts','plan_focuses','progress_prompts','consent_requirements'],
};
const EDIT_LISTS = {
  'property-ops': { packages: ['includes'] },
  'beauty-ops': { packages: ['target_templates','perks'] },
  'creative-ops': { packages: ['target_templates','deliverables'] },
  'professional-ops': { packages: ['target_templates','deliverables'] },
  'continuity-ops': { plans: ['target_templates','focus_areas'] },
};
const optionalList = value => value == null || Array.isArray(value);


export default function BusinessSectorOperationsWorkspace({ room, businessId, scopeKey, currency, onJumpTab }) {
  const { t } = useTranslation();
  const descriptor = isSectorOperationsRoom(room) ? ROOMS[room] : null;
  const read = useCallback(async () => {
    if (!descriptor) throw new Error('Unknown workspace room');
    const data = await descriptor.read(businessId);
    // Existing successful APIs return metrics and their sector-specific row
    // collections; a failed or malformed response is not an empty workspace.
    if (!record(data) || !record(data.metrics) ||
        (data.settings != null && (!record(data.settings) || SETTINGS_LISTS[room].some(key => !optionalList(data.settings[key])))) ||
        descriptor.rows.some(key => !Array.isArray(data[key]) || data[key].some(item => !record(item))) ||
        Object.entries(EDIT_LISTS[room] || {}).some(([key, fields]) => data[key].some(item => fields.some(field => !optionalList(item[field]))))) {
      throw new Error('Invalid workspace response');
    }
    return data;
  }, [descriptor, businessId, room]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, room]), enabled: Boolean(descriptor && businessId), read });
  if (!descriptor) return null;
  const Component = descriptor.Component;
  return <WorkspaceRoomState resource={resource} loadingLabel={t(`businessHub.rooms.${descriptor.loading}`)}>
    {(data, reload) => <Component businessId={businessId} workspace={data} currency={currency} onRefresh={reload} onJumpTab={onJumpTab} />}
  </WorkspaceRoomState>;
}
