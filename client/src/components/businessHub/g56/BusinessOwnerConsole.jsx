// Groups 5-6 business owner console (items 201-300 owner side). Each section is its own
// server-authorized panel; a section the caller cannot use renders its error.
// Groups 7-8 (items 301-350) property console lives alongside it.
import { G56Workspace, G56PanelBoundary } from './G56Workspace';
import BusinessLaunchConsole from './BusinessLaunchConsole';
import OwnerOversight from './OwnerOversight';
import OwnerPolicies from './OwnerPolicies';
import OwnerFinance from './OwnerFinance';
import OwnerExpansion from './OwnerExpansion';
import OwnerContinuity from './OwnerContinuity';
import OwnerReports from './OwnerReports';
import OwnerTeamWork from './OwnerTeamWork';
import PropertyConsolePanel from './PropertyConsolePanel';

export default function BusinessOwnerConsole({ businessId, role }) {
  return (
    <G56Workspace businessId={businessId} role={role} kind="ownerConsole">
      <G56PanelBoundary labelKey="bizG56.launch.title"><BusinessLaunchConsole businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.oversight.title"><OwnerOversight businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.policies.title"><OwnerPolicies businessId={businessId} role={role} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.finance.title"><OwnerFinance businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.expansion.title"><OwnerExpansion businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.reports.title"><OwnerReports businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.properties.title"><PropertyConsolePanel businessId={businessId} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.team.dispatch"><OwnerTeamWork businessId={businessId} role={role} /></G56PanelBoundary>
      <G56PanelBoundary labelKey="bizG56.continuity.title"><OwnerContinuity businessId={businessId} role={role} /></G56PanelBoundary>
    </G56Workspace>
  );
}
