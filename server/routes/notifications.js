const router      = require('express').Router();
const { authenticate } = require('../middleware/auth');
const notifCtrl   = require('../controllers/notificationController');
const webPushCtrl = require('../controllers/webPushController');
const { strictLimiter } = require('../middleware/rateLimiter');

router.get('/',                  authenticate, notifCtrl.getNotifications);
router.post('/mark-read',        authenticate, notifCtrl.markRead);
router.post('/read-all',         authenticate, (req, res, next) => {
  req.body = { ...req.body, ids: 'all' };
  return notifCtrl.markRead(req, res, next);
});
router.put('/read-all',          authenticate, (req, res, next) => {
  req.body = { ...req.body, ids: 'all' };
  return notifCtrl.markRead(req, res, next);
});
router.get('/preferences',       authenticate, notifCtrl.getPreferences);
router.put('/preferences',       authenticate, notifCtrl.updatePreferences);

// Item 34: POST /push-token deleted (see notificationController.js) — it
// wrote legacy rows no sender reads. Live paths: /mobile/push-token,
// /notifications/webpush/subscribe.
// Item 12: per-type opt-outs ride the same prefs API surface. These must
// stay above the /:id routes below or Express would match them as ids.
router.get('/preferences/types',         authenticate, notifCtrl.getNotificationTypes);
router.get('/preferences/type-opt-outs', authenticate, notifCtrl.getTypeOptOuts);
router.put('/preferences/type-opt-outs', authenticate, notifCtrl.setTypeOptOut);

// ─── Web Push (W3C Push API + VAPID) ─────────────────────────
// Public - needed before the browser can call pushManager.subscribe()
router.get('/webpush/public-key',     webPushCtrl.getPublicKey);

router.post('/webpush/subscribe',     authenticate, strictLimiter, webPushCtrl.subscribe);
// P1-269: called by the service worker on pushsubscriptionchange when no tab
// is open (no bearer token there). Proof of ownership is the old endpoint,
// an unguessable capability URL already registered to a user.
router.post('/webpush/rotate',        strictLimiter, webPushCtrl.rotate);
router.delete('/webpush/subscribe',   authenticate, webPushCtrl.unsubscribe);
router.get('/webpush/devices',        authenticate, webPushCtrl.listDevices);
router.post('/webpush/test',          authenticate, strictLimiter, webPushCtrl.sendTest);

router.get('/:id', authenticate, notifCtrl.getNotification);
router.post('/:id/read', authenticate, (req, res, next) => {
  req.body = { ...req.body, ids: [req.params.id] };
  return notifCtrl.markRead(req, res, next);
});
router.put('/:id/read', authenticate, (req, res, next) => {
  req.body = { ...req.body, ids: [req.params.id] };
  return notifCtrl.markRead(req, res, next);
});
router.delete('/:id', authenticate, notifCtrl.deleteNotification);

module.exports = router;
