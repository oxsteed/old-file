export const WORKSPACE_TAB_LABEL_KEYS = Object.freeze({
  'workflow': 'businessHub.tabWorkflowLabel',
  'profile': 'businessHub.tabEditProfile',
  'services': 'businessHub.tabServicesLabel',
  'gallery': 'businessHub.tabGalleryLabel',
  'policies': 'businessHub.tabPoliciesLabel',
  'faqs': 'businessHub.tabFAQsLabel',
  'hours': 'businessHub.tabHoursLabel',
  'skills': 'businessHub.tabSkillsLabel',
  'team': 'businessHub.tabTeamLabel',
  'hiring': 'businessHub.tabHiringLabel',
  'overview': 'businessHub.tabOverviewLabel',
  'analytics': 'businessAnalytics.title',
  'invoices': 'businessHub.tabInvoicesLabel',
  'credit': 'businessHub.tabCreditLabel',
  'tax': 'businessHub.tabTaxLabel',
  'goals': 'businessHub.tabGoalsLabel',
  'maintenance': 'businessHub.tabMaintenanceLabel',
  'property-ops': 'businessHub.tabPropertyOpsLabel',
  'trades-ops': 'businessHub.tabTradesOpsLabel',
  'beauty-ops': 'businessHub.tabBeautyOpsLabel',
  'creative-ops': 'businessHub.tabCreativeOpsLabel',
  'professional-ops': 'businessHub.tabProfessionalOpsLabel',
  'continuity-ops': 'businessHub.tabContinuityOpsLabel',
  'owner-console': 'bizG56.tabs.ownerConsole',
  'my-work': 'bizG56.tabs.myWork',
  'calendar': 'businessHub.tabCalendarLabel',
  'clients': 'businessHub.tabClientsLabel',
  'media': 'businessHub.tabMediaLabel',
  'ai': 'businessHub.tabAILabel',
  'messages': 'businessHub.tabMessagesLabel',
  'appointments': 'businessHub.tabAppointmentsLabel',
  'booking-services': 'businessHub.tabBookingServicesLabel',
  'products': 'businessHub.tabProductsLabel',
  'service-pricing': 'businessHub.tabServicePricingLabel',
  'product-pricing': 'businessHub.tabProductPricingLabel',
  'loyalty': 'businessHub.tabLoyaltyLabel',
  'integrations': 'businessHub.tabIntegrationsLabel',
  'expenses': 'businessHub.tabExpensesLabel',
  'quotes': 'businessHub.tabQuotesLabel',
  'recurring': 'businessHub.tabRecurringLabel',
  'staff': 'businessHub.tabStaffLabel',
  'reviews-mgmt': 'businessHub.tabReviewsLabel',
  'marketing': 'businessHub.tabMarketingLabel',
  'waitlist': 'businessHub.tabWaitlistLabel',
  'packages': 'businessHub.tabPackagesLabel',
  'health': 'businessHub.tabHealthLabel',
  'leads': 'businessHub.tabLeadsLabel',
  'msg-templates': 'businessHub.tabTemplatesLabel',
});

export const workspaceTabLabel = (tab, t) => Object.prototype.hasOwnProperty.call(WORKSPACE_TAB_LABEL_KEYS, tab) ? t(WORKSPACE_TAB_LABEL_KEYS[tab]) : tab;

// Group only the rooms already authorized by the existing role/launch
// projection. Grouping must never add a room or alter its authority.
export const WORKSPACE_ROOM_GROUPS = Object.freeze([
  { id: 'overview', label: 'businessHub.menu.overview', tabs: ['overview'] },
  { id: 'operations', label: 'businessHub.menu.operationsOverview', tabs: ['my-work','calendar','hours','appointments','waitlist','services','booking-services','products','maintenance','property-ops','trades-ops','beauty-ops','creative-ops','professional-ops','continuity-ops','workflow','health'] },
  { id: 'customers', label: 'businessHub.menu.customers', tabs: ['clients','messages','leads','msg-templates','loyalty','reviews-mgmt','marketing','packages'] },
  { id: 'finance', label: 'businessHub.menu.finance', tabs: ['quotes','invoices','credit','analytics','tax','goals','expenses','recurring','product-pricing','service-pricing'] },
  { id: 'team', label: 'businessHub.menu.team', tabs: ['team','hiring','staff'] },
  { id: 'settings', label: 'businessHub.menu.settings', tabs: ['profile','media','integrations','owner-console','gallery','policies','faqs','skills','ai'] },
]);

export function groupWorkspaceTabs(authorizedTabs = []) {
  const allowed = [...new Set(authorizedTabs)];
  const mapped = new Set(WORKSPACE_ROOM_GROUPS.flatMap(group => group.tabs));
  return WORKSPACE_ROOM_GROUPS.map(group => ({
    id: group.id,
    label: group.label,
    tabs: allowed.filter(tab => group.tabs.includes(tab) || (group.id === 'settings' && !mapped.has(tab))),
  })).filter(group => group.tabs.length > 0);
}
