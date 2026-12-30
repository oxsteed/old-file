// Route preload metadata belongs to the selected feature, not the shared shell.
// Importing this registry does not evaluate any page. The existing App
// route guards and lazyWithRetry still own authorization and recovery.
export const routes = Object.freeze({
  ConsultingIntakePage: () => import('../pages/ConsultingIntakePage'),
  ConsultingFeedbackPage: () => import('../pages/ConsultingFeedbackPage'),
  FranchiseIntakePage: () => import('../pages/FranchiseIntakePage'),
  FranchiseApplicantDashboard: () => import('../pages/FranchiseApplicantDashboard'),
  FranchiseTerritoryOpsPage: () => import('../pages/FranchiseTerritoryOpsPage'),
  FranchiseMyLocations: () => import('../pages/FranchiseMyLocations'),
  FranchiseTerritoryInvitationPage: () => import('../pages/FranchiseTerritoryInvitationPage'),
  CommunityPage: () => import('../pages/CommunityPage'),
  BlogPage: () => import('../pages/BlogPage'),
  PressPage: () => import('../pages/PressPage'),
  ToolRentalsBrowse: () => import('../pages/ToolRentalsBrowse'),
  ToolRentalsAnalytics: () => import('../pages/ToolRentalsAnalytics'),
  ConsultingFullPortal: () => import('../pages/ConsultingFullPortal'),
  ConsultingPortalPage: () => import('../pages/ConsultingPortalPage'),
  LearnModePage: () => import('../pages/LearnModePage'),
});
