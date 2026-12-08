import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X, Play, Pause, Trash2, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatVoiceDuration } from './msgComposerUtils';

const MAX_VOICE_SECONDS = 120;

/**
 * Slice C (msg 22): voice-note recording with waveform preview, cancel,
 * and playback before attach. Records with MediaRecorder (WebM); on stop,
 * the peaks are decoded from the blob and drawn as bars. The finished
 * note is handed to the composer as a pending attachment, not sent here.
 */
export default function VoiceRecorder({ disabled = false, onAttach, onCancel }) {
  const { t } = useTranslation();
  const [state, setState] = useState('idle'); // idle | recording | preview
  const [seconds, setSeconds] = useState(0);
  const [peaks, setPeaks] = useState([]);
  const [audioUrl, setAudioUrl] = useState(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState(null);
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerRef = useRef(null);
  const audioRef = useRef(null);
  const blobRef = useRef(null);

  useEffect(() => () => {
    clearInterval(timerRef.current);
    if (streamRef.current) streamRef.current.getTracks().forEach((track) => track.stop());
    if (audioUrl) URL.revokeObjectURL(audioUrl);
  }, [audioUrl]);

  const stopTracks = () => {
    clearInterval(timerRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  };

  const start = async () => {
    if (disabled || state === 'recording') return;
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia
      || typeof MediaRecorder === 'undefined') {
      setError(t('msgComposer.voiceUnsupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data?.size) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stopTracks();
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        blobRef.current = blob;
        const url = URL.createObjectURL(blob);
        setAudioUrl(url);
        setState('preview');
        try {
          const buffer = await blob.arrayBuffer();
          const context = new (window.AudioContext || window.webkitAudioContext)();
          const decoded = await context.decodeAudioData(buffer);
          const channel = decoded.getChannelData(0);
          const bars = 32;
          const block = Math.max(1, Math.floor(channel.length / bars));
          const next = [];
          for (let i = 0; i < bars; i += 1) {
            let max = 0;
            for (let j = i * block; j < (i + 1) * block; j += 1) {
              const value = Math.abs(channel[j] || 0);
              if (value > max) max = value;
            }
            next.push(Math.max(0.08, Math.min(1, max * 2.5)));
          }
          setPeaks(next);
          await context.close();
        } catch {
          setPeaks(Array.from({ length: 32 }, () => 0.3));
        }
      };
      recorder.start(250);
      setSeconds(0);
      setState('recording');
      timerRef.current = setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= MAX_VOICE_SECONDS) {
            recorder.stop();
            return value;
          }
          return value + 1;
        });
      }, 1000);
    } catch {
      setError(t('msgComposer.voiceMicDenied'));
    }
  };

  const stop = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  const discard = () => {
    setState('idle');
    setSeconds(0);
    setPeaks([]);
    setPlaying(false);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(null);
    blobRef.current = null;
    onCancel?.();
  };

  const attach = () => {
    if (!blobRef.current) return;
    onAttach?.(blobRef.current, seconds);
    discard();
  };

  const togglePlayback = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) audio.pause();
    else audio.play().catch(() => setError(t('msgComposer.voicePlaybackFailed')));
  };

  if (state === 'idle') {
    return (
      <span className="msg-voice-recorder">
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

  if (state === 'recording') {
    return (
      <span className="msg-voice-recorder active" role="status" aria-label={t('msgComposer.voiceRecording')}>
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
    <span className="msg-voice-recorder preview">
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
      <button type="button" onClick={attach} aria-label={t('msgComposer.voiceAttach')} title={t('msgComposer.voiceAttach')} data-track="ui.0300d8df35.5">
        <Check size={16} aria-hidden />
      </button>
      <button type="button" onClick={discard} aria-label={t('msgComposer.voiceDiscard')} title={t('msgComposer.voiceDiscard')} data-track="ui.0300d8df35.6">
        <Trash2 size={16} aria-hidden />
      </button>
    </span>
  );
}
