'use strict';

// D-2740/D-2742: read-time destination repair and wrong-person
// safety, shared by every surface that presents a stored
// notification (bell list, single read, Activity feed). Rows stored
// before the contract existed can carry absolute URLs, dead legacy
// paths, or an admin destination for someone who is no longer (or
// never was) staff. Present only a destination this reader can
// actually open: normalized through the shared contract, admin
// destinations only for admin/super_admin (the AdminApp role gate),
// /admin/super/* only for super_admin. The row itself stays readable
// and markable; only the unusable link is withheld. No backfill of
// stored rows is needed or done.
const { classifyNotificationDestination } = require('../validation/notificationDestinations');

function presentNotificationDestination(rawActionUrl, user) {
  const destination = classifyNotificationDestination(rawActionUrl);
  const role = user?.role;
  const canOpen = destination && (
    destination.kind === 'consumer'
    || role === 'super_admin'
    || (role === 'admin' && !destination.path.startsWith('/admin/super/') && destination.path !== '/admin/super')
  );
  return {
    action_url: canOpen ? destination.path : null,
    destination_kind: canOpen ? destination.kind : null,
  };
}

function presentNotification(row, user) {
  return { ...row, ...presentNotificationDestination(row.action_url, user) };
}

module.exports = { presentNotification, presentNotificationDestination };
