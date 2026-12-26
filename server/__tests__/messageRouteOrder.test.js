'use strict';

// Regression gate for the 2026-12-25 live bug: conversation flags could
// be set but never undone. Express matches routes in registration order,
// and DELETE '/conversations/:conversationId/:messageId' (deleteMessage)
// was registered before DELETE '/conversations/:conversationId/pin', so
// every unpin arrived at deleteMessage with messageId='pin' and failed
// (same for 'mute' and 'star-conversation'). The controller tests mount
// the handlers directly and structurally cannot see route order, so this
// test inspects the real router's registration order instead.

const router = require('../routes/messages');

function deletePathsInOrder() {
  return router.stack
    .filter((layer) => layer.route && layer.route.methods && layer.route.methods.delete)
    .map((layer) => layer.route.path);
}

describe('messages router DELETE registration order', () => {
  const paths = deletePathsInOrder();
  const messageDeleteIndex = paths.indexOf('/conversations/:conversationId/:messageId');

  it('registers the per-message DELETE route', () => {
    expect(messageDeleteIndex).toBeGreaterThan(-1);
  });

  it.each([
    '/conversations/:conversationId/pin',
    '/conversations/:conversationId/mute',
    '/conversations/:conversationId/star-conversation',
  ])('registers %s before the per-message DELETE route', (flagPath) => {
    const flagIndex = paths.indexOf(flagPath);
    expect(flagIndex).toBeGreaterThan(-1);
    expect(flagIndex).toBeLessThan(messageDeleteIndex);
  });
});
