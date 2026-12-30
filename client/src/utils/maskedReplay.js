// Keep the optional recording implementation outside the entry graph.
import { replayIntegration } from '@sentry/react';
import { clinicTelemetryPrivate } from './clinicPrivacy.mjs';

export function createReplay() {
  return replayIntegration({
    maskAllText: true, maskAllInputs: true, blockAllMedia: true,
    block: ['[data-track-private]'],
    networkCaptureBodies: false,
    networkDetailDenyUrls: [/\/api\/clinic(?:\/|$)/i],
    beforeAddRecordingEvent: event => clinicTelemetryPrivate() ? null : event,
    beforeErrorSampling: () => !clinicTelemetryPrivate(),
  });
}
