// Route preload metadata belongs to the selected feature, not the shared shell.
// Importing this registry does not evaluate any page. The existing App
// route guards and lazyWithRetry still own authorization and recovery.
export const routes = Object.freeze({
  MediaShell: () => import('../pages/media/MediaShell'),
  MediaFeedPage: () => import('../pages/media/MediaFeedPage'),
  MediaPostDetailPage: () => import('../pages/media/MediaPostDetailPage'),
  MediaComposePage: () => import('../pages/media/MediaComposePage'),
  MediaBookmarksPage: () => import('../pages/media/MediaBookmarksPage'),
  MediaSearchPage: () => import('../pages/media/MediaSearchPage'),
  MediaCommunitiesPage: () => import('../pages/media/MediaCommunitiesPage'),
  MediaCommunityPage: () => import('../pages/media/MediaCommunityPage'),
  MediaNotificationsPage: () => import('../pages/media/MediaNotificationsPage'),
  MediaMessagesPage: () => import('../pages/media/MediaMessagesPage'),
  MediaActorPage: () => import('../pages/media/MediaActorPage'),
  MediaVerificationPage: () => import('../pages/media/MediaVerificationPage'),
  MediaCreatorPage: () => import('../pages/media/MediaCreatorPage'),
});
