// Load private capital page preload metadata only after a permitted route is selected.
// Route authorization and lazy recovery remain in App.
export const routes = Object.freeze({
  InvestDirectoryPage: () => import('../pages/invest/InvestDirectoryPage'),
  InvestOpportunityPage: () => import('../pages/invest/InvestOpportunityPage'),
  InvestApplicationPage: () => import('../pages/invest/InvestApplicationPage'),
  InvestCommitPage: () => import('../pages/invest/InvestCommitPage'),
  InvestMyInvestmentsPage: () => import('../pages/invest/InvestMyInvestmentsPage'),
  InvestEntityRaisePage: () => import('../pages/invest/InvestEntityRaisePage'),
  InvestEntityRaiseEditPage: () => import('../pages/invest/InvestEntityRaiseEditPage'),
  LenderDashboardPage: () => import('../pages/lender/LenderDashboardPage'),
  LenderRaisesPage: () => import('../pages/lender/LenderRaisesPage'),
  LenderRaisePage: () => import('../pages/lender/LenderRaisePage'),
  InvestEntityRaisesPage: () => import('../pages/invest/InvestEntityRaisesPage'),
  InvestEntityManagePage: () => import('../pages/invest/InvestEntityManagePage'),
});
