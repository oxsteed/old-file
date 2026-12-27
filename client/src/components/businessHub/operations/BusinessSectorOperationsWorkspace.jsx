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

export default function BusinessSectorOperationsWorkspace({ room, businessId, scopeKey, currency, onJumpTab }) {
  const { t } = useTranslation();
  const descriptor = isSectorOperationsRoom(room) ? ROOMS[room] : null;
  const read = useCallback(async () => {
    if (!descriptor) throw new Error('Unknown workspace room');
    const data = await descriptor.read(businessId);
    // Existing successful APIs return metrics and their sector-specific row
    // collections; a failed or malformed response is not an empty workspace.
    if (!record(data) || !record(data.metrics) || descriptor.rows.some(key => !Array.isArray(data[key]))) throw new Error('Invalid workspace response');
    return data;
  }, [descriptor, businessId]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, room]), enabled: Boolean(descriptor && businessId), read });
  if (!descriptor) return null;
  const Component = descriptor.Component;
  return <WorkspaceRoomState resource={resource} loadingLabel={t(`businessHub.rooms.${descriptor.loading}`)}>
    {(data, reload) => <Component businessId={businessId} workspace={data} currency={currency} onRefresh={reload} onJumpTab={onJumpTab} />}
  </WorkspaceRoomState>;
}
