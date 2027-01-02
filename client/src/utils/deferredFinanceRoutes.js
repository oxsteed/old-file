// Load private finance page preload metadata only after a permitted route is selected.
// Route authorization and lazy recovery remain in App.
export const routes = Object.freeze({
  RestaurantCreditPage: () => import('../pages/food/RestaurantCreditPage'),
  OxsteedCreditPage: () => import('../pages/food/OxsteedCreditPage'),
  CreditCashbackStationsPage: () => import('../pages/CreditCashbackStationsPage'),
  CreditStatementsPage: () => import('../pages/food/CreditStatementsPage'),
  StatementCenterPage: () => import('../pages/food/StatementCenterPage'),
  TaxReportsPage: () => import('../pages/TaxReportsPage'),
  StatementArchivePage: () => import('../pages/food/StatementArchivePage'),
  StatementExportPage: () => import('../pages/food/StatementExportPage'),
  AuditRequestsPage: () => import('../pages/food/AuditRequestsPage'),
  AcceptAuditInvitationPage: () => import('../pages/food/AcceptAuditInvitationPage'),
  StatementTransactionView: () => import('../pages/food/StatementTransactionView'),
  StatementAccessibleView: () => import('../pages/food/StatementAccessibleView'),
  WalletPage: () => import('../pages/food/WalletPage'),
  OxsteedCreditCardsPage: () => import('../pages/food/OxsteedCreditCardsPage'),
  OxsteedCreditTransactionPage: () => import('../pages/food/OxsteedCreditTransactionPage'),
  CreditApplyPage: () => import('../pages/CreditApplyPage'),
});
