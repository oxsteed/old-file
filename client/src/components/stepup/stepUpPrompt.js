// Shared in-app step-up code collection.
//
// Long-term system replacing every native window.prompt step-up: callers
// issue their server challenge first (the server binds it to actor +
// action), then await requestStepUpCode() to collect the code in the
// accessible StepUpHost modal mounted once per app shell (consumer App
// and admin AdminProviders). Resolves with the trimmed code, or null when
// the user cancels, presses Escape, or no host is mounted. Null always
// means abort: money callers throw their stepupRequired error and never
// post the guarded action without a code (fail closed).
//
// Options: { title, body, codeLabel, submitLabel, cancelLabel, onVerify }
// onVerify(code) is optional; when provided the dialog stays open while
// it runs and shows its rejection message inline instead of resolving.

let hostHandler = null;
const queue = [];
let active = null;

function pump() {
  if (active || !hostHandler || queue.length === 0) return;
  active = queue.shift();
  hostHandler(active);
}

export function registerStepUpHost(handler) {
  hostHandler = handler;
  pump();
  return () => {
    if (hostHandler === handler) hostHandler = null;
  };
}

export function requestStepUpCode(options = {}) {
  if (typeof window === 'undefined' || !hostHandler) {
    // No modal host means no safe way to collect the code. Fail closed:
    // resolve null so the caller aborts instead of falling back to a
    // native prompt or posting without step-up.
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    queue.push({ ...options, resolve });
    pump();
  });
}

// Called by StepUpHost when the active request settles. Advances the
// queue so concurrent guarded actions prompt one at a time, in order.
export function settleStepUpRequest(request, code) {
  if (active === request) active = null;
  request.resolve(code);
  pump();
}
