import React from 'react';
import { Navigate } from 'react-router-dom';
import { LAUNCH_VISIBILITY } from '../../utils/launchScope';

// Dec 2 audit batch (C6, D-1111): the creator marketplace is deferred to
// v3 (locked decision #1). While the flag is off, its page bounces to the
// Media feed; the server 404s the marketplace APIs behind the same flag.
export default function CreatorMarketplaceLaunchGate({ children }) {
  if (!LAUNCH_VISIBILITY.creatorMarketplace) {
    return <Navigate to="/media" replace />;
  }
  return children;
}
