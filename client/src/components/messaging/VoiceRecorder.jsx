import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X, Play, Pause, Trash2, Check, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatVoiceDuration } from './msgComposerUtils';
import { pickVoiceMimeType } from './msgMobileUtils';

const MAX_VOICE_SECONDS = 120;
const STOP_FINALIZATION_TIMEOUT_MS = 3000;
const FALLBACK_PEAKS = () => Array.from({ length: 32 }, () => 0.3);

function stopStream(stream, ended) {
  stream?.getTracks().forEach((track) => {
    if (ended) track.removeEventListener('ended', ended);
    track.stop();
  });
}

function releaseCapture(capture, stopRecorder = true) {
  if (!capture) return;
  clearInterval(capture.timer);
  clearTimeout(capture.stopTimer);
  const recorder = capture.recorder;
  if (recorder) {
    // A cancellation invalidates all delayed data/stop/error callbacks.
    recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
    if (stopRecorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* still release the tracks */ }
    }
  }
  stopStream(capture.stream, capture.ended);
}

function releasePreview(preview) {
  if (!preview) return;
  if (preview.url) URL.revokeObjectURL(preview.url);
  if (preview.context && preview.context.state !== 'closed') {
    void preview.context.close().catch(() => {});
  }
}

/**
 * Slice C (msg 22): voice-note recording with waveform preview, cancel,
 * and playback before attach. Records with MediaRecorder (WebM); on stop,
 * the peaks are decoded from the blob and drawn as bars. The finished
 * note is handed to the composer as a pending attachment, not sent here.
 */
export default function VoiceRecorder({ disabled = false, onAttach, onCancel, onStateChange = undefined, onRecordingStart = undefined, minDurationSeconds = 0 }) {
  const { t } = useTranslation();
  const recordingError = () => `${t('msgComposer.voiceNote')}: ${t('common.failed')}. ${t('common.tryAgain')}`;
  const startingLabel = `${t('msgComposer.voiceRecord')} · ${t('common.loading')}`;
  const [state, setState] = useState('idle'); // idle | starting | recording | stopping | preview
  const [seconds, setSeconds] = useState(0);
  const [peaks, setPeaks] = useState([]);
  const [audioUrl, setAudioUrl] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [error, setError] = useState(null);
  const captureRef = useRef(null);
  const previewRef = useRef(null);
  const attachmentRef = useRef(null);
  const audioRef = useRef(null);
  const rootRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const capture = captureRef.current;
      captureRef.current = null;
      releaseCapture(capture);
      attachmentRef.current?.abort();
      attachmentRef.current = null;
      const preview = previewRef.current;
      previewRef.current = null;
      releasePreview(preview);
    };
  }, []);

  useEffect(() => { onStateChange?.(state); }, [state, onStateChange]);

  // Permission/availability can change during permission acquisition or
  // recording. A disabled composer must not keep capturing audio.
  useEffect(() => {
    if (!disabled || !captureRef.current) return;
    const capture = captureRef.current;
    captureRef.current = null;
    releaseCapture(capture);
    setState('idle');
    setSeconds(0);
  }, [disabled]);

  // Desktop and mobile message composers can both be mounted. Rotation,
  // a hidden tab, or a closed surface must never leave an invisible mic on.
  useEffect(() => {
    if (state !== 'recording' && state !== 'starting' && state !== 'stopping') return undefined;
    const checkVisibility = () => {
      const capture = captureRef.current;
      if (!capture || (!document.hidden && rootRef.current?.getClientRects().length)) return;
      captureRef.current = null;
      releaseCapture(capture);
      setState('idle');
      setSeconds(0);
      setError(recordingError());
    };
    document.addEventListener('visibilitychange', checkVisibility);
    window.addEventListener('resize', checkVisibility);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(checkVisibility);
    if (rootRef.current) observer?.observe(rootRef.current);
    checkVisibility();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', checkVisibility);
      window.removeEventListener('resize', checkVisibility);
    };
  }, [state, t]);

  const resetPreview = () => {
    audioRef.current?.pause();
    const preview = previewRef.current;
    previewRef.current = null;
    releasePreview(preview);
    setAudioUrl(null);
    setPeaks([]);
    setPlaying(false);
    setSeconds(0);
    setState('idle');
  };

  const failCapture = (capture, key) => {
    if (captureRef.current !== capture) return;
    captureRef.current = null;
    releaseCapture(capture);
    if (!mountedRef.current) return;
    setState('idle');
    setSeconds(0);
    setError(key ? t(key) : recordingError());
  };

  const stopCapture = (capture) => {
    if (captureRef.current !== capture || capture.stopRequested) return;
    capture.stopRequested = true;
    capture.stoppedAt = Date.now();
    clearInterval(capture.timer);
    try {
      if (!capture.recorder || capture.recorder.state === 'inactive') {
        failCapture(capture);
        return;
      }
      // MediaRecorder.stop queues final data/stop callbacks. Do not hold
      // the hardware microphone open waiting for a browser callback.
      capture.recorder.stop();
      if (captureRef.current !== capture) return; // synchronous callback
      stopStream(capture.stream, capture.ended);
      capture.stream = null;
      setState('stopping');
      // If final data never arrives, invalidate this capture and allow
      // retry. Late callbacks cannot attach to another capture.
      capture.stopTimer = setTimeout(() => failCapture(capture), STOP_FINALIZATION_TIMEOUT_MS);
    } catch {
      failCapture(capture);
    }
  };

  const decodePeaks = async (preview) => {
    let context;
    try {
      const buffer = await preview.blob.arrayBuffer();
      if (previewRef.current !== preview) return;
      const AudioContextType = window.AudioContext || window.webkitAudioContext;
      context = new AudioContextType();
      preview.context = context;
      const decoded = await context.decodeAudioData(buffer);
      const channel = decoded.getChannelData(0);
      const block = Math.max(1, Math.floor(channel.length / 32));
      const next = Array.from({ length: 32 }, (_, i) => {
        let max = 0;
        for (let j = i * block; j < Math.min(channel.length, (i + 1) * block); j += 1) {
          max = Math.max(max, Math.abs(channel[j] || 0));
        }
        return Math.max(0.08, Math.min(1, max * 2.5));
      });
      if (previewRef.current === preview) setPeaks(next);
    } catch {
      if (previewRef.current === preview) setPeaks(FALLBACK_PEAKS());
    } finally {
      if (context && context.state !== 'closed') await context.close().catch(() => {});
      if (preview.context === context) preview.context = null;
    }
  };

  const start = async () => {
    // Claim synchronously: a second tap cannot start a second permission
    // request before React commits the starting state.
    if (disabled || captureRef.current || previewRef.current) return;
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia
      || typeof MediaRecorder === 'undefined') {
      setError(t('msgComposer.voiceUnsupported'));
      return;
    }
    const supports = (type) => {
      try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
    };
    // Preserve mobile's server-approved formats (Ogg/WebM/MP4). Some
    // desktop browsers expose audio-only WebM, whose container is sent
    // with the existing server-approved WebM upload MIME.
    let format = pickVoiceMimeType(supports);
    if (!format) {
      const webm = ['audio/webm;codecs=opus', 'audio/webm'].find(supports);
      if (webm) format = { mimeType: webm, uploadMimeType: 'video/webm', extension: 'webm' };
    }
    if (!format) {
      setError(t('msgComposer.voiceUnsupported'));
      return;
    }
    const capture = { chunks: [], stream: null, recorder: null, timer: null, stopRequested: false };
    captureRef.current = capture;
    setState('starting');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      failCapture(capture, 'msgComposer.voiceMicDenied');
      return;
    }
    if (!mountedRef.current || captureRef.current !== capture) {
      stopStream(stream);
      return;
    }
    capture.stream = stream;
    capture.ended = () => failCapture(capture);
    stream.getTracks().forEach(track => track.addEventListener('ended', capture.ended));
    try {
      const recorder = new MediaRecorder(stream, { mimeType: format.mimeType });
      capture.recorder = recorder;
      recorder.ondataavailable = (event) => {
        if (captureRef.current === capture && event.data?.size) capture.chunks.push(event.data);
      };
      recorder.onerror = () => failCapture(capture);
      recorder.onstop = () => {
        if (captureRef.current !== capture) return;
        if (!capture.stopRequested || !capture.chunks.length) {
          failCapture(capture);
          return;
        }
        const elapsed = (capture.stoppedAt - capture.startedAt) / 1000;
        if (elapsed < minDurationSeconds) {
          failCapture(capture, 'msgMobile.voiceTooShort');
          return;
        }
        const blob = new Blob(capture.chunks, { type: format.mimeType });
        const duration = Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.ceil(elapsed)));
        captureRef.current = null;
        releaseCapture(capture, false);
        let url;
        try { url = URL.createObjectURL(blob); } catch {
          setState('idle');
          setSeconds(0);
          setError(recordingError());
          return;
        }
        const preview = { blob, duration, url, context: null, mimeType: format.uploadMimeType || format.mimeType, extension: format.extension };
        previewRef.current = preview;
        setAudioUrl(preview.url);
        setSeconds(duration);
        setPeaks(FALLBACK_PEAKS());
        setState('preview');
        void decodePeaks(preview);
      };
      capture.startedAt = Date.now();
      recorder.start(250);
      if (captureRef.current !== capture) return;
      setSeconds(0);
      setState('recording');
      onRecordingStart?.();
      capture.timer = setInterval(() => {
        if (captureRef.current !== capture) return;
        const elapsed = Math.min(MAX_VOICE_SECONDS, Math.floor((Date.now() - capture.startedAt) / 1000));
        setSeconds(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS) stopCapture(capture);
      }, 1000);
    } catch {
      failCapture(capture);
    }
  };

  const stop = () => { if (captureRef.current) stopCapture(captureRef.current); };

  const discard = () => {
    const capture = captureRef.current;
    captureRef.current = null;
    releaseCapture(capture);
    attachmentRef.current?.abort();
    attachmentRef.current = null;
    setAttaching(false);
    setError(null);
    resetPreview();
    onCancel?.();
  };

  const attach = async () => {
    const preview = previewRef.current;
    if (disabled || !preview || attachmentRef.current) return;
    const controller = new AbortController();
    attachmentRef.current = controller;
    setAttaching(true);
    setError(null);
    try {
      // Retain the recording until its own upload is confirmed. A failure
      // or ambiguous response stays retryable; discard/unmount aborts it.
      const attached = await onAttach?.(preview.blob, preview.duration, {
        signal: controller.signal, mimeType: preview.mimeType, extension: preview.extension,
      });
      if (attachmentRef.current !== controller || previewRef.current !== preview || controller.signal.aborted) return;
      if (attached === true) resetPreview();
      else setError(t('messages.attachUploadFailed'));
    } catch {
      if (attachmentRef.current === controller && !controller.signal.aborted) setError(t('messages.attachUploadFailed'));
    } finally {
      if (attachmentRef.current === controller) {
        attachmentRef.current = null;
        setAttaching(false);
      }
    }
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) audio.pause();
    else {
      const preview = previewRef.current;
      audio.play().catch(() => {
        if (previewRef.current === preview) setError(t('msgComposer.voicePlaybackFailed'));
      });
    }
  };

  if (state === 'idle') {
    return (
      <span ref={rootRef} className="msg-voice-recorder">
        <button
          type="button"
          onClick={start}
          disabled={disabled}
          aria-label={t('msgComposer.voiceRecord')}
          title={t('msgComposer.voiceRecord')}
          className="msg-voice-record-button" data-track="ui.0300d8df35.1"
        >
          <Mic size={16} aria-hidden />
        </button>
        {error && <span className="msg-voice-error" role="alert">{error}</span>}
      </span>
    );
  }

  if (state === 'starting' || state === 'stopping') {
    return (
      <span ref={rootRef} className="msg-voice-recorder starting" role="status" aria-label={state === 'stopping' ? `${t('msgComposer.voiceStop')} · ${t('common.loading')}` : startingLabel}>
        <Loader2 size={16} className="animate-spin" aria-hidden />
        <button type="button" onClick={discard} aria-label={t('msgComposer.voiceCancel')} title={t('msgComposer.voiceCancel')} data-track="ui.0300d8df35.7">
          <X size={16} aria-hidden />
        </button>
      </span>
    );
  }

  if (state === 'recording') {
    return (
      <span ref={rootRef} className="msg-voice-recorder active" role="status" aria-label={t('msgComposer.voiceRecording')}>
        <span className="msg-voice-dot" aria-hidden />
        <span className="msg-voice-time">{formatVoiceDuration(seconds)}</span>
        <button type="button" onClick={stop} aria-label={t('msgComposer.voiceStop')} title={t('msgComposer.voiceStop')} data-track="ui.0300d8df35.2">
          <Square size={16} aria-hidden />
        </button>
        <button type="button" onClick={discard} aria-label={t('msgComposer.voiceCancel')} title={t('msgComposer.voiceCancel')} data-track="ui.0300d8df35.3">
          <X size={16} aria-hidden />
        </button>
      </span>
    );
  }

  return (
    <span ref={rootRef} className="msg-voice-recorder preview" aria-busy={attaching}>
      <audio
        ref={audioRef}
        src={audioUrl || undefined}
        onEnded={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      />
      <button type="button" onClick={togglePlayback} aria-label={playing ? t('msgComposer.voicePause') : t('msgComposer.voicePlay')} data-track="ui.0300d8df35.4">
        {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
      </button>
      <span className="msg-voice-waveform" aria-hidden>
        {peaks.map((peak, index) => (
          <span key={index} className={`msg-voice-bar-${Math.max(1, Math.min(5, Math.ceil(peak * 5)))}`} />
        ))}
      </span>
      <span className="msg-voice-time">{formatVoiceDuration(seconds)}</span>
      <button type="button" onClick={attach} disabled={disabled || attaching} aria-label={t('msgComposer.voiceAttach')} title={t('msgComposer.voiceAttach')} data-track="ui.0300d8df35.5">
        <Check size={16} aria-hidden />
      </button>
      <button type="button" onClick={discard} aria-label={t('msgComposer.voiceDiscard')} title={t('msgComposer.voiceDiscard')} data-track="ui.0300d8df35.6">
        <Trash2 size={16} aria-hidden />
      </button>
      {error && <span className="msg-voice-error" role="alert">{error}</span>}
    </span>
  );
}
