// Clinic pages are private for their entire document lifetime once entered.
// Never resume telemetry on SPA navigation: delayed errors, breadcrumbs,
// and replay buffers can reference an earlier clinic view.
let privateDocument = false;
let stopRecording = null;
let stopping = null;

export function isClinicPath(value) {
  if (typeof value !== 'string') return false;
  try {
    const path = decodeURIComponent(new URL(value, 'https://oxsteed.invalid').pathname);
    return /^\/(?:api\/)?clinic(?:\/|$)/i.test(path);
  } catch { return false; }
}
export function clinicTelemetryPrivate() {
  if (typeof window !== 'undefined' && isClinicPath(window.location.pathname)) privateDocument = true;
  return privateDocument;
}
export function registerClinicRecordingStop(stop) {
  stopRecording = stop;
}
export function enterClinicPrivacy() {
  privateDocument = true;
  // Instrumentation runs before App. No callback means no configured
  // recorder. If configured it must stop successfully before clinical reads.
  if (!stopping) stopping = Promise.resolve().then(() => stopRecording?.());
  return stopping;
}
// Prevent delayed envelopes including recorder stop/flush leaving this
// document. Never call the upstream transport while private.
export function clinicPrivateTransport(transport) {
  return {
    send(envelope) {
      if (clinicTelemetryPrivate()) return Promise.resolve({ statusCode: 200 });
      return transport.send(envelope);
    },
    flush(timeout) {
      if (clinicTelemetryPrivate()) return Promise.resolve(true);
      return transport.flush(timeout);
    },
  };
}
export function clinicReference(value) {
  if (typeof value !== 'string') return false;
  return isClinicPath(value) || /(?:^|[\s"'(])(?:https?:\/\/[^\s/"']+)?\/(?:api\/)?clinic(?:[/?#\s"'\)]|$)/i.test(value);
}
