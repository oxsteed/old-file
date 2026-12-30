// Route preload metadata belongs to the selected feature, not the shared shell.
// Importing this registry does not evaluate any page. The existing App
// route guards and lazyWithRetry still own authorization and recovery.
export const routes = Object.freeze({
  CareerOpeningPage: () => import('../pages/CareerOpeningPage'),
  MyCareerApplicationsPage: () => import('../pages/MyCareerApplicationsPage'),
  CareerEmployersPage: () => import('../pages/CareerEmployersPage'),
  CareerEmployerPage: () => import('../pages/CareerEmployerPage'),
  CareerSalariesPage: () => import('../pages/CareerSalariesPage'),
  CareerInterviewTipsPage: () => import('../pages/CareerInterviewTipsPage'),
  CareerInterviewRoomPage: () => import('../pages/CareerInterviewRoomPage'),
});
