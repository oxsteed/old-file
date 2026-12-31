import { readJobDraft, saveJobDraft, clearJobDraft } from '../utils/jobDraftStore';
import { takeSharedJobDraft } from '../utils/sharedJobDraft';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import useJobs from '../hooks/useJobs';
import useAuth from '../hooks/useAuth';
import { formatMoney } from '../lib/format';
import { pendingJobIntent, markJobIntent, clearJobIntent } from '../utils/postJobIntent';
import { jobBudgetCurrency, supportsPricedJob, exactJobBudgetMinor, appendJobBudget } from '../utils/postJobMoney';
import { fetchBookingPrefillForJob } from '../api/bookings';
import api from '../api/axios';
import toast from 'react-hot-toast';
import '../styles/PostJobPage.css';
import '../styles/AccountExperience.css';
import '../styles/PostJobExperience.css';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { useTranslation } from 'react-i18next';
import { useCapabilities } from '../hooks/useCapabilities';
import AddressAutocomplete from '../components/AddressAutocomplete';
import { SCHEMA_LIMITS, postJobFieldErrors } from '../utils/jobEditModel';
import { notifyMoneyMoment } from '../utils/pwaInstall';
import { notifyPushMoment } from '../utils/pushPrompt';
import QuickPostFlow, { QuickPostChoice } from '../components/quick/QuickPostFlow';
import WritingAssistant from '../components/writing/WritingAssistant';
import SectionLoadError from '../components/SectionLoadError';

import { CATEGORIES, CAT_BY_ID } from '../constants/jobCategories';

// ─── Budget config ────────────────────────────────────────────────────────────
const BUDGET_CFG = {
  fixed:  { min: 50,  max: 50000, step: 50,  defaultVal: 800 },
  hourly: { min: 15,  max: 500,   step: 5,   defaultVal: 45 },
  open:   { min: 0,   max: 0,     step: 0,   defaultVal: 0 },
};

// ─── Searchable category dropdown ────────────────────────────────────────────
function CategorySelect({ value, onChange, error, t }) {
  const [open, setOpen]         = React.useState(false);
  const [search, setSearch]     = React.useState('');
  const [activeIdx, setActiveIdx] = React.useState(-1);
  const wrapRef  = React.useRef(null);
  const triggerRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const listRef  = React.useRef(null);

  const allFlat = CATEGORIES.flatMap(g => g.options);

  // Map category ID to i18n key (e.g., 'electrical-full' -> 'electricalFull')
  const getCategoryKey = (id) => {
    const parts = id.split('-');
    if (parts.length === 1) return parts[0];
    return parts[0] + parts.slice(1).map(p => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  };

  const getCategoryName = (id) => t(`postJob.categories.${getCategoryKey(id)}`);

  // Map group names to i18n keys
  const GROUP_KEY_MAP = {
    'Electrical': 'electrical',
    'Plumbing': 'plumbing',
    'HVAC': 'hvac',
    'Construction': 'construction',
    'Interior Finishes': 'interiorFinishes',
    'Home Services': 'homeServices',
    'Lawn & Outdoor': 'lawnOutdoor',
    'Moving & Hauling': 'movingHauling',
    'Vehicles & Auto': 'vehiclesAuto',
    'Care & Personal': 'carePersonal',
    'Professional Services': 'professionalServices',
    'General': 'general',
  };

  const getGroupName = (group) => {
    const key = GROUP_KEY_MAP[group];
    return key ? t(`postJob.categories.${key}`) : group;
  };

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return CATEGORIES;
    return CATEGORIES
      .map(g => ({
        ...g,
        options: g.options.filter(
          o => getCategoryName(o.id).toLowerCase().includes(q) || getGroupName(g.group).toLowerCase().includes(q)
        ),
      }))
      .filter(g => g.options.length > 0);
  }, [search, t]);

  const filteredFlat = filtered.flatMap(g => g.options);

  // Scroll active item into view
  React.useEffect(() => {
    if (activeIdx < 0 || !listRef.current) return;
    const el = listRef.current.querySelector('[data-active="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx]);

  // Close on outside click
  React.useEffect(() => {
    function onOutside(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
        setSearch('');
      }
    }
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  function openDropdown() {
    setOpen(true);
    setSearch('');
    setActiveIdx(-1);
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function select(opt) {
    onChange(opt.id, getCategoryName(opt.id));
    setOpen(false);
    setSearch('');
    setActiveIdx(-1);
    triggerRef.current?.focus();
  }

  function handleKeyDown(e) {
    if (!open) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDropdown(); } return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx(i => Math.min(i + 1, filteredFlat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx(i => Math.max(i - 1, -1));
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      select(filteredFlat[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setSearch('');
      triggerRef.current?.focus();
    }
  }

  const selectedOpt = value ? allFlat.find(o => o.id === value) : null;

  return (
    <div className="pjw-cat-wrap" ref={wrapRef}>
      <button
        type="button" ref={triggerRef}
        className={`pjw-cat-trigger${error ? ' has-error' : ''}${open ? ' is-open' : ''}`}
        onClick={openDropdown}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selectedOpt ? getCategoryName(selectedOpt.id) : t('postJob.selectCategory')} data-track="ui.2ed5b810ee.1"
      >
        {selectedOpt
          ? <span className="pjw-cat-value">{getCategoryName(selectedOpt.id)}</span>
          : <span className="pjw-cat-placeholder">{t('postJob.selectCategory')}…</span>
        }
        <svg className="pjw-cat-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </button>

      {open && (
        <div className="pjw-cat-dropdown" role="dialog" aria-label={t('postJob.selectCategoryAria')}>
          {/* Search input */}
          <div className="pjw-cat-search-wrap">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
            </svg>
            <input
              ref={inputRef}
              type="text"
              className="pjw-cat-search-input"
              placeholder={t('postJob.searchCategories')}
              value={search}
              onChange={e => { setSearch(e.target.value); setActiveIdx(-1); }}
              onKeyDown={handleKeyDown}
              aria-label={t('postJob.filterCategories')}
              aria-controls="pjw-cat-list"
              aria-autocomplete="list"
            />
            {search && (
              <button
                type="button"
                className="pjw-cat-search-clear"
                onClick={() => { setSearch(''); setActiveIdx(-1); inputRef.current?.focus(); }}
                aria-label={t('postJob.clearSearch')} data-track="ui.2ed5b810ee.2"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            )}
          </div>

          {/* Options list */}
          <ul id="pjw-cat-list" role="listbox" ref={listRef} className="pjw-cat-list" aria-label={t('postJob.jobCategories')}>
            {filteredFlat.length === 0 ? (
              <li className="pjw-cat-empty" role="option" aria-disabled="true">
                {t('postJob.noCategoryMatches', { search })}
              </li>
            ) : (
              filtered.map(g => (
                <React.Fragment key={g.group}>
                  <li className="pjw-cat-group-label" role="presentation">{getGroupName(g.group)}</li>
                  {g.options.map(opt => {
                    const idx  = filteredFlat.indexOf(opt);
                    const isActive = idx === activeIdx;
                    return (
                      <li
                        key={opt.id}
                        role="option"
                        aria-selected={opt.id === value}
                        data-active={isActive ? 'true' : undefined}
                        className={`pjw-cat-option${opt.id === value ? ' is-selected' : ''}${isActive ? ' is-active' : ''}`}
                        onMouseDown={() => select(opt)}
                        onMouseEnter={() => setActiveIdx(idx)}
                      >
                        {getCategoryName(opt.id)}
                        {opt.id === value && <CheckIcon size={12} />}
                      </li>
                    );
                  })}
                </React.Fragment>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

// ─── Requirement metadata ─────────────────────────────────────────────────────
// Keys used: t('postJob.license'), t('postJob.licenseDesc'), etc.
// Labels are now i18n'd - see PostJobPage component render logic
const REQ_META = {
  license:         { key: 'license' },
  insurance:       { key: 'insurance' },
  skillLevel:      { key: 'skillLevel' },
  ownTools:        { key: 'ownTools' },
  crewSize:        { key: 'crewSize' },
  backgroundCheck: { key: 'backgroundCheck' },
};

// STEP_LABELS is now in PostJobPage component and uses i18n

// ─── Live Capture Modal ──────────────────────────────────────────────────────
// Uses MediaDevices API for real camera/mic capture (desktop + mobile).
function LiveCaptureModal({ mode, onCapture, onClose }) {
  const { t } = useTranslation();
  const videoRef    = React.useRef(null);
  const canvasRef   = React.useRef(null);
  const streamRef   = React.useRef(null);
  const recorderRef = React.useRef(null);
  const chunksRef   = React.useRef([]);
  const timerRef    = React.useRef(null);
  const modalRef=useRef(null);
  const discarded=useRef(false);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=>{
    discarded.current=false;const previous=document.activeElement,overflow=document.body.style.overflow;document.body.style.overflow='hidden';modalRef.current?.focus();
    const key=e=>{if(e.key==='Escape'){e.preventDefault();cancelCapture();}else if(e.key==='Tab'){const items=[...(modalRef.current?.querySelectorAll('button:not(:disabled)')||[])].filter(el=>el.getClientRects().length);if(!items.length)return;const first=items[0],last=items[items.length-1];if(e.shiftKey&&(document.activeElement===first||document.activeElement===modalRef.current)){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}};
    document.addEventListener('keydown',key);return()=>{discarded.current=true;document.body.style.overflow=overflow;document.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus();};
  },[]);

  const [phase, setPhase]   = React.useState('init'); // init | preview | recording | processing | error
  const [errMsg, setErrMsg] = React.useState('');
  const [elapsed, setElapsed] = React.useState(0);

  // Attach stream to video element once it's in the DOM (phase === 'preview')
  React.useEffect(() => {
    if ((phase === 'preview' || phase === 'recording') && videoRef.current && streamRef.current && mode !== 'audio') {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [phase, mode]);

  React.useEffect(() => {
    let cancelled = false;
    async function start() {
      try {
        const constraints =
          mode === 'audio' ? { audio: true } :
          mode === 'video' ? { video: { facingMode: 'user' }, audio: true } :
                             { video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (cancelled) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        setPhase('preview');
      } catch (err) {
        if (cancelled) return;
        const msg = err.name === 'NotAllowedError'
          ? t('postJob.capture.accessDenied')
          : err.name === 'NotFoundError'
            ? t('postJob.capture.deviceNotFound')
            : t('postJob.capture.startError', { error: err.message });
        setErrMsg(msg);
        setPhase('error');
      }
    }
    start();
    return () => {
      cancelled = true;
      clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [mode, t]);

  function cancelCapture(){discarded.current=true;const recorder=recorderRef.current;if(recorder?.state==='recording'){recorder.onstop=null;recorder.stop();}stopStream();closeRef.current();}

  function stopStream() {
    clearInterval(timerRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
  }

  function capturePhoto() {
    const video  = videoRef.current;
    const canvas = canvasRef.current;
    canvas.width  = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob(blob => {
      if(discarded.current || !blob)return;
      const file = new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg' });
      stopStream();
      onCapture(file);
      onClose();
    }, 'image/jpeg', 0.92);
  }

  function startRecording() {
    const stream = streamRef.current;
    const preferred = mode === 'video' ? 'video/webm;codecs=vp8,opus' : 'audio/webm;codecs=opus';
    if(typeof MediaRecorder==='undefined'){setErrMsg(t('postJob.capture.startError',{error:''}));setPhase('error');return;}
    const options = MediaRecorder.isTypeSupported(preferred) ? { mimeType: preferred } : {};
    let recorder;try{recorder=new MediaRecorder(stream,options);}catch(err){setErrMsg(t('postJob.capture.startError',{error:''}));setPhase('error');return;}
    chunksRef.current = [];
    recorder.ondataavailable = e => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    recorder.onstop = () => {
      if(discarded.current)return;
      const mimeType = recorder.mimeType || (mode === 'video' ? 'video/webm' : 'audio/webm');
      const ext      = mode === 'video' ? 'webm' : 'webm';
      const blob = new Blob(chunksRef.current, { type: mimeType });
      const file = new File([blob], `${mode}_${Date.now()}.${ext}`, { type: mimeType.split(';')[0] });
      stopStream();
      onCapture(file);
      onClose();
    };
    recorder.start(100);
    recorderRef.current = recorder;
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed(s => s + 1), 1000);
    setPhase('recording');
  }

  function stopRecording() {
    clearInterval(timerRef.current);
    recorderRef.current?.stop();
    setPhase('processing');
  }

  function fmt(s) {
    return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`;
  }

  const title = mode === 'photo' ? t('postJob.capture.takePhoto')
              : mode === 'video' ? t('postJob.capture.recordVideo')
              :                    t('postJob.capture.recordAudio');

  return (
    <div className="pjw-capture-overlay" role="dialog" aria-modal="true" aria-label={title} ref={modalRef} tabIndex={-1} onMouseDown={e=>{if(e.target===e.currentTarget)cancelCapture();}} style={{ position:'fixed', inset:0, zIndex:9999, background:'rgba(0,0,0,0.85)', display:'flex', alignItems:'center', justifyContent:'center', padding:'1rem' }}>
      <div style={{ background:'#18181b', borderRadius:'1rem', overflow:'hidden', width:'100%', maxWidth:'480px', boxShadow:'0 25px 60px rgba(0,0,0,0.6)' }}>

        {/* Header */}
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between', padding:'1rem 1.25rem', borderBottom:'1px solid #3f3f46' }}>
          <span style={{ color:'#fff', fontWeight:600, fontSize:'0.9375rem' }}>{title}</span>
          <button onClick={cancelCapture} aria-label={t('common.close')}
            style={{ background:'none', border:'none', color:'#71717a', cursor:'pointer', fontSize:'1.25rem', lineHeight:1, padding:'0.25rem' }} data-track="ui.2ed5b810ee.3">✕</button>
        </div>

        {/* Error */}
        {phase === 'error' && (
          <div style={{ padding:'2rem', textAlign:'center' }}>
            <p style={{ color:'#f87171', marginBottom:'1.25rem', fontSize:'0.875rem', lineHeight:1.5 }}>{errMsg}</p>
            <button onClick={cancelCapture}
              style={{ background:'#3f3f46', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.625rem 1.5rem', cursor:'pointer', fontSize:'0.875rem' }} data-track="ui.2ed5b810ee.4">
              {t('postJob.capture.close')}
            </button>
          </div>
        )}

        {/* Initialising */}
        {phase === 'init' && (
          <div style={{ padding:'3rem', textAlign:'center', color:'#71717a', fontSize:'0.875rem' }}>{t('postJob.capture.starting')}</div>
        )}

        {/* Processing */}
        {phase === 'processing' && (
          <div style={{ padding:'3rem', textAlign:'center', color:'#71717a', fontSize:'0.875rem' }}>{t('postJob.capture.processing')}</div>
        )}

        {/* Photo: live viewfinder */}
        {mode === 'photo' && phase === 'preview' && (
          <>
            <video ref={videoRef} autoPlay playsInline muted
              style={{ width:'100%', display:'block', background:'#000', maxHeight:'340px', objectFit:'cover' }} />
            <canvas ref={canvasRef} style={{ display:'none' }} />
            <div style={{ display:'flex', gap:'0.75rem', padding:'1rem 1.25rem' }}>
              <button onClick={capturePhoto}
                style={{ flex:1, background:'#f97316', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.75rem', fontWeight:600, fontSize:'0.9375rem', cursor:'pointer' }} data-track="ui.2ed5b810ee.5">
                {t('postJob.capture.snapPhoto')}
              </button>
              <button onClick={cancelCapture}
                style={{ background:'#3f3f46', color:'#e4e4e7', border:'none', borderRadius:'0.5rem', padding:'0.75rem 1.25rem', cursor:'pointer', fontSize:'0.875rem' }} data-track="ui.2ed5b810ee.6">
                {t('postJob.cancel')}
              </button>
            </div>
          </>
        )}

        {/* Video: live preview + record controls */}
        {mode === 'video' && (phase === 'preview' || phase === 'recording') && (
          <>
            <video ref={videoRef} autoPlay playsInline muted
              style={{ width:'100%', display:'block', background:'#000', maxHeight:'300px', objectFit:'cover' }} />
            <div style={{ display:'flex', alignItems:'center', gap:'0.75rem', padding:'1rem 1.25rem' }}>
              {phase === 'preview' && (
                <button onClick={startRecording}
                  style={{ flex:1, background:'#dc2626', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.75rem', fontWeight:600, fontSize:'0.9375rem', cursor:'pointer' }} data-track="ui.2ed5b810ee.7">
                  {t('postJob.capture.startRecording')}
                </button>
              )}
              {phase === 'recording' && (
                <>
                  <span style={{ color:'#f87171', fontVariantNumeric:'tabular-nums', fontWeight:600, minWidth:'3.5rem' }}>⏺ {fmt(elapsed)}</span>
                  <button onClick={stopRecording}
                    style={{ flex:1, background:'#3f3f46', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.75rem', fontWeight:600, fontSize:'0.9375rem', cursor:'pointer' }} data-track="ui.2ed5b810ee.8">
                    {t('postJob.capture.stop')}
                  </button>
                </>
              )}
              <button onClick={cancelCapture}
                style={{ background:'#27272a', color:'#a1a1aa', border:'none', borderRadius:'0.5rem', padding:'0.75rem 1.25rem', cursor:'pointer', fontSize:'0.875rem' }} data-track="ui.2ed5b810ee.9">
                {t('postJob.cancel')}
              </button>
            </div>
          </>
        )}

        {/* Audio: mic controls only */}
        {mode === 'audio' && (phase === 'preview' || phase === 'recording') && (
          <div style={{ padding:'2.5rem 1.25rem', textAlign:'center' }}>
            <div style={{ fontSize:'3.5rem', marginBottom:'0.75rem' }}>🎙</div>
            {phase === 'preview' && (
              <>
                <p style={{ color:'#a1a1aa', fontSize:'0.875rem', marginBottom:'1.5rem' }}>{t('postJob.capture.microphoneReady')}</p>
                <button onClick={startRecording}
                  style={{ background:'#dc2626', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.75rem 2rem', fontWeight:600, fontSize:'0.9375rem', cursor:'pointer', display:'inline-block' }} data-track="ui.2ed5b810ee.10">
                  {t('postJob.capture.startRecording')}
                </button>
              </>
            )}
            {phase === 'recording' && (
              <>
                <p style={{ color:'#f87171', fontSize:'2rem', fontVariantNumeric:'tabular-nums', fontWeight:700, margin:'0 0 1.5rem' }}>⏺ {fmt(elapsed)}</p>
                <button onClick={stopRecording}
                  style={{ background:'#3f3f46', color:'#fff', border:'none', borderRadius:'0.5rem', padding:'0.75rem 2rem', fontWeight:600, fontSize:'0.9375rem', cursor:'pointer', display:'inline-block' }} data-track="ui.2ed5b810ee.11">
                  {t('postJob.capture.stop')}
                </button>
              </>
            )}
            <br />
            <button onClick={cancelCapture}
              style={{ marginTop:'1.25rem', background:'none', color:'#71717a', border:'none', cursor:'pointer', fontSize:'0.875rem' }} data-track="ui.2ed5b810ee.12">
              {t('postJob.cancel')}
            </button>
          </div>
        )}

      </div>
    </div>
  );
}
// ────────────────────────────────────────────────────────────────────────────

const INIT = {
  step: 1,
  title: '', categoryId: '', categoryName: '', description: '',
  // Structured location — each field maps directly to a DB column
  locationCity: '', locationState: '', locationZip: '', locationCountry: '',
  locationLat: null, locationLng: null,
  // locationInput kept for backward compat with saved drafts (migrated on load)
  locationInput: '',
  siteAccess: 'easy', jobType: 'one_time',
  mediaFiles: [], mediaPreviews: [], mediaTab: 'photos',
  requirements: {
    license:         { enabled: false, licenseType: '' },
    insurance:       { enabled: false, minCoverage: '1m' },
    skillLevel:      { enabled: false, minLevel: 'advanced' },
    ownTools:        { enabled: false, toolList: '' },
    crewSize:        { enabled: false, minCrew: 2 },
    backgroundCheck: { enabled: false },
  },
  requiredSkills: [],
  categorySuggestion: null,
  budgetType: 'open', budgetAmount: 800, budgetAmountHourly: 45, budgetCurrency: null,
      // ── Scheduling & recurrence (merged from Planned Needs) ──
    scheduledDate: '', scheduledTime: '',
    recurrence: 'none', // none | weekly | biweekly | monthly
    // ── Preferred helper ──
    preferredHelperId: '', preferredHelperName: '',
    // ── Private notes (only visible to poster) ──
    privateNotes: '',
  urgency: 'this_week', notes: '',
  termsAccepted: false,
  submitting: false, submitted: false, submittedJob: null,
  geocoding: false, draftSaving: false, draftId: null,
};

// ─── Helpers ──────────────────────────────────────────────────────────────────
function sliderPct(val, min, max) {
  if (max === min) return 0;
  return Math.round(((val - min) / (max - min)) * 100);
}

function formatBudgetAmount(type, value, currency, t) {
  if(!currency || exactJobBudgetMinor(value,currency)===null) return t('postJob.notSet');
  const amount = formatMoney(value, { currency });
  if (type === 'hourly') return t('postJob.hourlyRateShort', { amount });
  return t('postJob.fixedPriceShort', { amount });
}

function formatBudgetDisplay(form, currency, t) {
  if (form.budgetType === 'open') return t('postJob.openToBids');
  if(form.budgetCurrency!==currency)return t('postJob.reviewBudgetCurrency');
  if (form.budgetType === 'hourly') {
    return formatBudgetAmount('hourly', form.budgetAmountHourly, currency, t);
  }
  return formatBudgetAmount('fixed', form.budgetAmount, currency, t);
}

function getLocationDisplay(form) {
  return [form.locationCity, form.locationState, form.locationZip, form.locationCountry]
    .filter(Boolean)
    .join(', ');
}

function parsePrefillLocation(locationInput, fallbackCountry = '') {
  const raw = String(locationInput || '').trim();
  if (!raw) return {};

  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  const patch = { locationInput: raw };
  if (parts.length >= 1) patch.locationCity = parts[0];
  if (parts.length >= 2) patch.locationState = parts[1];
  if (parts.length >= 3) patch.locationCountry = parts[parts.length - 1];
  if (!patch.locationCountry && fallbackCountry) patch.locationCountry = fallbackCountry;
  return patch;
}

function activeRequirements(reqs) {
  return Object.entries(reqs).filter(([, v]) => v.enabled).map(([k]) => k);
}

// ─── CheckIcon ───────────────────────────────────────────────────────────────
function CheckIcon({ size = 12 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

// ─── SkillSearch component ───────────────────────────────────────────────────
function SkillSearch({ onAddSkill }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  // D-3022: a failed skill lookup is named with exact-query retry and
  // keeps stale results; it never reads as no matching skills.
  const [searchError, setSearchError] = useState(false);
  const sequence=useRef(0);
  useEffect(()=>()=>{sequence.current++;},[]);
  const { t } = useTranslation();

  const handleSearch = useCallback(async (q) => {
    const token=++sequence.current;
    setQuery(q);setResults([]);setSearchError(false);
    if (!q.trim()) {
      setResults([]);
      setSearchError(false);setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await api.get('/user-skills/lookup', {
        params: { q, limit: 20 }
      });
      if(token!==sequence.current)return;
      if(!Array.isArray(res.data?.skills))throw Error('Invalid skills response');
      setResults(res.data.skills);
      setSearchError(false);
    } catch {
      if(token===sequence.current)setSearchError(true);
    } finally {
      if(token===sequence.current)setLoading(false);
    }
  }, []);

  return (
    <div style={{ position: 'relative' }}>
      <input
        type="text"
        aria-label={t('postJob.addSkill')}
        placeholder={t('postJob.addSkill')}
        value={query}
        onChange={(e) => handleSearch(e.target.value)}
        className="pjw-input"
        style={{ width: '100%' }}
        autoComplete="off"
      />
      {loading && <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)', marginTop: '0.5rem' }}>{t('common.loading')}</div>}
      {searchError && (
        <div className="mt-2">
          <SectionLoadError compact onRetry={() => handleSearch(query)} />
        </div>
      )}
      {query && results.length > 0 && (
        <div style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          right: 0,
          backgroundColor: 'var(--card-bg)',
          border: '1px solid var(--border-color)',
          borderRadius: '0.375rem',
          marginTop: '0.25rem',
          maxHeight: '200px',
          overflowY: 'auto',
          zIndex: 10
        }}>
          {results.map((skill) => (
            <button
              key={skill.id}
              type="button"
              onClick={() => {
                sequence.current++;onAddSkill(skill);
                setQuery('');
                setResults([]);
                setSearchError(false);
              }}
              style={{
                display: 'block',
                width: '100%',
                padding: '0.75rem 1rem',
                border: 'none',
                background: 'none',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '0.875rem',
                color: 'inherit'
              }}
              onMouseEnter={(e) => e.target.style.backgroundColor = 'var(--app-bg)'}
              onMouseLeave={(e) => e.target.style.backgroundColor = 'transparent'} data-track="ui.2ed5b810ee.13"
            >
              <div>{skill.name}</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)' }}>{skill.category}</div>
            </button>
          ))}
        </div>
      )}
      {query && !loading && !searchError && results.length === 0 && (
        <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)', marginTop: '0.5rem' }}>
          {t('businessSkills.noResults')}
        </div>
      )}
    </div>
  );
}

// ─── Main component ──────────────────────────────────────────────────────────
export default function PostJobPage() {
  const { user } = useAuth();
  return <PostJobWizard key={JSON.stringify([user?.id, currentAuthEpoch()])} />;
}
function PostJobWizard() {
  const { t } = useTranslation();
  const { isAvailable } = useCapabilities();
  const geocodingAvailable = isAvailable('geocoding');
  const STEP_LABELS = [
    t('postJob.stepJobDetails', 'Job Details'),
    t('postJob.stepRequirements', 'Requirements'),
    t('postJob.stepBudgetTimeline', 'Budget & Timeline'),
    t('postJob.stepReviewPost', 'Review & Post'),
  ];
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const { user }  = useAuth();
  const currency = jobBudgetCurrency(user);
  const { createJob } = useJobs();
  const epoch = useRef(currentAuthEpoch()).current;
  const mounted = useRef(true);
  const activeSession = useCallback(() => mounted.current && isCurrentAuthEpoch(epoch), [epoch]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const publishLock = useRef(false);
  const pendingPublish = useRef(null);
  const draftWriteLock = useRef(false);
  const queuedDraft = useRef(null);
  const geoGeneration = useRef(0);
  const helperGeneration = useRef(0);
  const wizardHeading = useRef(null);
  const [uncertainPublish, setUncertainPublish] = useState(()=>Boolean(pendingJobIntent(user?.id)));

  // Pre-selected helper from "Book Now" on a helper profile page
  const directHelperId   = searchParams.get('helperId')   || '';
  const directHelperName = searchParams.get('helperName') || '';
  const fromBookingId    = searchParams.get('fromBooking') || '';
  const flowMode         = searchParams.get('mode') || '';
  // Quick create: /post-job offers Quick vs Detailed; ?flow=quick|detailed
  // picks one. Special entries (helper invite, booking, maintenance mode,
  // share target, carried state) go straight to Detailed as before.
  const quickFlowParam   = searchParams.get('flow') || '';
  const repostId         = searchParams.get('repost') || '';
  const quickSeedText    = String(location.state?.quickSeed || searchParams.get('q') || '').slice(0, 4000);
  const businessName     = searchParams.get('businessName') || '';
  const isMaintenanceRequestMode = flowMode === 'maintenance_request';

  const bookingPrefillApplied = useRef(false);
  const [form, setForm] = useState(()=>({...INIT,budgetCurrency:currency}));
  const [quickKey, setQuickKey] = useState(0);
  // Quick post → Detailed: carry the text, derived title/category, location,
  // timing, budget and photos into the 4-step form (nothing is retyped).
  const carryQuickToDetailed = useCallback(({ text, values = {} }, photos = []) => {
    const files = (photos || []).slice(0, 5);
    const cat = CAT_BY_ID[values.categoryId] ? values.categoryId : '';
    const budget = exactJobBudgetMinor(values.budget,currency);
    setForm((f) => ({
      ...f,
      title: values.title || f.title,
      description: text || f.description,
      categoryId: cat || f.categoryId,
      categoryName: cat ? CAT_BY_ID[cat].name : f.categoryName,
      locationCity: values.locationCity ?? f.locationCity,
      locationState: values.locationState ?? f.locationState,
      locationZip: values.locationZip ?? f.locationZip,
      locationCountry: values.locationCountry ?? f.locationCountry,
      urgency: values.when === 'asap' ? 'asap' : values.when === 'pick_date' ? 'flexible' : (values.when === 'this_week' ? 'this_week' : f.urgency),
      scheduledDate: values.when === 'pick_date' ? (values.scheduledDate || '') : f.scheduledDate,
      budgetType: budget !== null ? 'fixed' : 'open',
      budgetAmount: budget !== null ? String(values.budget) : f.budgetAmount,
      budgetCurrency: currency,
      mediaTab: files.length ? 'photos' : f.mediaTab,
      mediaFiles: files.length ? files : f.mediaFiles,
      mediaPreviews: files.length ? files.map((file) => URL.createObjectURL(file)) : f.mediaPreviews,
      step: 1,
    }));
    navigate('/post-job?flow=detailed', { replace: true });
  }, [navigate,currency]);
  const [errors, setErrors] = useState({});
  const [draftReady, setDraftReady] = useState(false);
  const [serverDraftReady, setServerDraftReady] = useState(false);
  const [draftRecovery, setDraftRecovery] = useState(null);
  // Quick create: a saved detailed draft on this device skips the
  // Quick/Detailed choice and reopens the draft where the user left it.
  const [hasLocalDraft, setHasLocalDraft] = useState(false);
  const [serverDraftChecked, setServerDraftChecked] = useState(false);
  const [existingOtherDraft,setExistingOtherDraft]=useState(false);
  const [draftWriteError, setDraftWriteError] = useState(false);
  const draftEdits = useRef(0);
  // UI gaps item 5: per-tab stash so switching media tabs keeps each
  // tab's files in-session instead of discarding them.
  const mediaStash = useRef({});
  // UI gaps item 14: visible count when picked files are dropped.
  const [mediaNotice, setMediaNotice] = useState(null);
  const localDraftTimer = useRef();
  const lastDraftPhotos = useRef(null);
  const shareId = searchParams.get('share');
  const [shareStatus, setShareStatus] = useState(searchParams.has('share_error') ? 'error' : null);
  const sharedApplied = useRef(false);
  useEffect(() => {
    if (!shareId || sharedApplied.current) return;
    let active = true;
    takeSharedJobDraft(shareId).then(draft => {
      if (!active || sharedApplied.current) return;
      sharedApplied.current = true;
      const files = draft.files.slice(0, 5);
      const previews = files.map(file => URL.createObjectURL(file));
      setForm(f => ({ ...f, title: draft.title || f.title, description: draft.text || f.description,
        mediaTab: 'photos', mediaFiles: files, mediaPreviews: previews, step: 1 }));
      setShareStatus('ready');
      const next = new URLSearchParams(searchParams); next.delete('share'); next.set('flow', 'detailed');
      navigate({ pathname: '/post-job', search: next.toString() }, { replace: true });
    }).catch(() => { if (active) setShareStatus('error'); });
    return () => { active = false; };
  }, [shareId]);
    const [helperHints, setHelperHints] = useState([]);
  // D-3022: secondary reads on this page fail named, keep stale state,
  // and retry the exact fetch. Server draft autosave stays off while
  // the server draft state is unknown, so a failed read cannot be
  // overwritten by an empty form.
  const [helperHintsError, setHelperHintsError] = useState(false);
  const [prefillError, setPrefillError] = useState(false);
  const [prefillRetry, setPrefillRetry] = useState(0);
  const [prefillApplied, setPrefillApplied] = useState(false);
  const [draftLoadError, setDraftLoadError] = useState(false);
  const [draftRetry, setDraftRetry] = useState(0);
  const [geocodeError, setGeocodeError] = useState(false);
  const isolatedEntry = useRef(Boolean(shareId || fromBookingId || flowMode || directHelperId || repostId || quickFlowParam==='quick' || location.state?.bookingPrefill)).current;
  const draftLoadStarted = useRef(false);
  const draftInitialRevision = useRef(null);

  const photoInputRef       = useRef(null);
  const videoInputRef       = useRef(null);
  const audioInputRef       = useRef(null);
  const draftTimer          = useRef(null);
  const successModalRef     = useRef(null);

  const [liveCapture, setLiveCapture] = useState(null); // 'photo' | 'video' | 'audio' | null

  const set = useCallback((patch) => {
    const internal = Object.keys(patch).every(k => ['draftSaving','geocoding','submitting','submitted','submittedJob','locationLat','locationLng'].includes(k));
    if (!internal) {
      draftEdits.current++;
      setDraftRecovery(previous => ['restored','serverUpdated'].includes(previous) ? null : previous);
    }
    if (['locationCity','locationState','locationZip','locationCountry'].some(k=>Object.prototype.hasOwnProperty.call(patch,k))) {
      geoGeneration.current++;
      setGeocodeError(false);
      if (!Object.prototype.hasOwnProperty.call(patch,'locationLat')) patch={...patch,locationLat:null,locationLng:null,geocoding:false};
    }
    if(['budgetType','budgetAmount','budgetAmountHourly'].some(k=>Object.prototype.hasOwnProperty.call(patch,k)))patch={...patch,budgetCurrency:currency};
    setForm(f => ({ ...f, ...patch }));
  }, [currency]);
  const setReq = useCallback((key, patch) => {
    draftEdits.current++;
    setForm(f => ({ ...f, requirements: { ...f.requirements, [key]: { ...f.requirements[key], ...patch } } }));
  }, []);

  // Prefill from direct booking (failed / expired) — normal post-job flow still required
  useEffect(() => {
    if (bookingPrefillApplied.current) return;
    const statePrefill = location.state?.bookingPrefill;
    if (statePrefill && typeof statePrefill === 'object') {
      const locationPatch = parsePrefillLocation(
        statePrefill.locationInput,
        statePrefill.locationCountry || user?.country || ''
      );
      bookingPrefillApplied.current = true;
      setPrefillApplied(true);
      setForm((f) => ({
        ...f,
        title: statePrefill.title || f.title,
        description: statePrefill.description || f.description,
        ...locationPatch,
        notes: statePrefill.notes ?? f.notes,
        preferredHelperId: statePrefill.preferredHelperId || f.preferredHelperId,
        preferredHelperName: statePrefill.preferredHelperName || f.preferredHelperName,
        step: 1,
      }));
      navigate('/post-job', { replace: true, state: {} });
      return;
    }
    if (!fromBookingId) return;
    let cancelled = false;
    const revision = draftEdits.current;
    (async () => {
      try {
        const res = await fetchBookingPrefillForJob(fromBookingId);
        const prefill = res?.prefill;
        if (cancelled || !activeSession()) return;
        if (!prefill) { setPrefillError(true); return; }
        if (revision !== draftEdits.current) { setPrefillError(true); return; }
        const locationPatch = parsePrefillLocation(
          prefill.locationInput,
          prefill.locationCountry || user?.country || ''
        );
        bookingPrefillApplied.current = true;
        setPrefillApplied(true);
        setPrefillError(false);
        setForm((f) => ({
          ...f,
          title: prefill.title || f.title,
          description: prefill.description || f.description,
          ...locationPatch,
          notes: prefill.notes ?? f.notes,
          preferredHelperId: prefill.preferredHelperId || f.preferredHelperId,
          preferredHelperName: prefill.preferredHelperName || f.preferredHelperName,
          step: 1,
        }));
        navigate('/post-job', { replace: true });
      } catch {
        // D-3022: manual posting stays possible, but the failed prefill
        // is named with retry instead of reading as an empty booking.
        if (!cancelled) setPrefillError(true);
      }
    })();
    return () => { cancelled = true; };
  }, [fromBookingId, location.state, navigate, user?.country, prefillRetry]);

  useEffect(() => {
    if (!isMaintenanceRequestMode || bookingPrefillApplied.current || fromBookingId || location.state?.bookingPrefill) return;
    bookingPrefillApplied.current = true;
    setForm((f) => ({
      ...f,
      title: f.title || 'Maintenance request',
      categoryId: f.categoryId || 'plumbing-general',
      categoryName: f.categoryName || 'Plumbing - General',
      description: f.description || 'Describe the issue, when it started, what you have already tried, and whether there are leaks, safety concerns, or access notes.',
      notes: f.notes || 'Tenant maintenance request. Include permission-to-enter notes, pet/access details, and preferred repair windows.',
      preferredHelperId: directHelperId || f.preferredHelperId,
      preferredHelperName: directHelperName || businessName || f.preferredHelperName,
      urgency: f.urgency || 'this_week',
      step: 1,
    }));
  }, [
    businessName,
    directHelperId,
    directHelperName,
    fromBookingId,
    isMaintenanceRequestMode,
    location.state,
  ]);

  // ── Load draft on mount ───────────────────────────────────────────────────
  // Restore this account's local snapshot immediately. Check newer server text
  // before enabling server autosave, without replacing anything the user typed.
  useEffect(() => {
    let active = true;
    const revision = draftEdits.current;
    if (!user?.id) { setDraftReady(true);setServerDraftChecked(true); return; }
    if (isolatedEntry) setDraftReady(true);
    // D-3022: a retry reruns only the server read. It never re-restores
    // the local snapshot over edits made since the first attempt.
    const firstAttempt = !draftLoadStarted.current;
    draftLoadStarted.current = true;
    if (draftInitialRevision.current === null) draftInitialRevision.current = revision;
    (async () => {
      const local = firstAttempt && !isolatedEntry ? await readJobDraft(user.id) : null;
      if (!active || !activeSession()) return;
      if (local && revision === draftEdits.current) {
        const files=local.files||[], previews=files.map(file=>URL.createObjectURL(file));
        // UI gaps item 5: the store only ever persists photos, so a
        // restore carrying files belongs on the photos tab even when the
        // saved tab was video/audio (the non-photos save preserved them).
        setForm(f=>({...f,...local.payload,budgetCurrency:local.payload?.budgetCurrency||null,termsAccepted:false,submitting:false,submitted:false,submittedJob:null,geocoding:false,draftSaving:false,step:Math.min(4,Math.max(1,local.wizard_step||1)),mediaTab:files.length?'photos':(local.mediaTab||'photos'),mediaFiles:files,mediaPreviews:previews}));
        setDraftRecovery((local.photoCount||0)>files.length?'photosUnavailable':'restored');setHasLocalDraft(true);setDraftReady(true);
      }
      setDraftReady(true);
      try {
        const {data}=await api.get('/jobs/draft',{timeout:8000});
        // A null body is the server saying no draft exists. Applying a
        // found draft is safe only while nothing was typed since the
        // first attempt; typed work is never replaced by a retry.
        if(data!==null && (!data || typeof data!=='object' || !data.id || !data.payload || typeof data.payload!=='object' || Array.isArray(data.payload)))throw Error('Invalid draft response');
        const untouched = draftEdits.current === draftInitialRevision.current;
        if(active && activeSession() && data && !isolatedEntry && untouched && (!local || Date.parse(data.updated_at)>local.savedAt)) {
          setForm(f=>({...f,...data.payload,budgetCurrency:data.payload?.budgetCurrency||null,termsAccepted:false,submitting:false,submitted:false,submittedJob:null,geocoding:false,draftSaving:false,mediaFiles:f.mediaFiles,mediaPreviews:f.mediaPreviews,mediaTab:f.mediaFiles.length?'photos':(data.payload?.mediaTab||f.mediaTab),step:Math.min(4,Math.max(1,data.wizard_step||1)),draftId:data.id,draftRevision:data.draft_revision||null}));
          setHasLocalDraft(true);
          if(local)setDraftRecovery('serverUpdated');
        }
        if(active && activeSession()){if(isolatedEntry || !untouched)setExistingOtherDraft(Boolean(data));setDraftLoadError(false);setServerDraftReady(true);setServerDraftChecked(true);}
      } catch {
        // D-3022: unknown server draft state. Warn with retry and keep
        // server autosave off so this form cannot overwrite a draft
        // that failed to load.
        if(active){setDraftLoadError(true);setServerDraftChecked(true);}
      }
    })();
    return()=>{active=false;};
  }, [user?.id,draftRetry]);

  // Store files locally only. Neither backgrounding nor reconnecting submits a job.
  useEffect(()=>{
    if(!draftReady || !user?.id || form.submitted || form.submitting || uncertainPublish || flowMode || fromBookingId || directHelperId || repostId || quickFlowParam==='quick' || (!draftEdits.current && !form.title && !form.description && !form.mediaFiles.length)) return;
    let active=true;
    const save=()=>{
      if (!activeSession() || publishLock.current) return;
      const {submitting,submitted,submittedJob,geocoding,draftSaving,mediaPreviews,mediaFiles,...payload}=form;
      delete payload.termsAccepted;
      const photoFiles=form.mediaTab==='photos'?mediaFiles:mediaStash.current.photos?.files;
      return saveJobDraft(user.id,{payload,wizard_step:form.step,mediaTab:photoFiles?'photos':form.mediaTab,files:photoFiles||mediaFiles}).then(result=>{
        if(active)setDraftRecovery(previous=>!result.saved?'storageFailed':!result.photosSaved?'photosUnavailable':['restored','serverUpdated'].includes(previous)?previous:null);
      });
    };
    if (lastDraftPhotos.current !== form.mediaFiles) { lastDraftPhotos.current=form.mediaFiles; save(); }
    else localDraftTimer.current=setTimeout(save,250);
    const hidden=()=>{if(document.visibilityState==='hidden')save();};
    window.addEventListener('pagehide',save);document.addEventListener('visibilitychange',hidden);
    return()=>{active=false;clearTimeout(localDraftTimer.current);window.removeEventListener('pagehide',save);document.removeEventListener('visibilitychange',hidden);};
  }, [draftReady,user?.id,form.title,form.categoryId,form.description,form.locationCity,form.locationState,form.locationZip,form.locationCountry,form.requirements,form.budgetType,form.budgetAmount,form.budgetAmountHourly,form.budgetCurrency,form.urgency,form.notes,form.step,form.mediaTab,form.mediaFiles,form.submitted,form.submitting,uncertainPublish,form.requiredSkills,form.scheduledDate,form.scheduledTime,form.recurrence,form.privateNotes,form.preferredHelperId,form.preferredHelperName,form.siteAccess,form.jobType,form.locationLat,form.locationLng,flowMode,fromBookingId,directHelperId,repostId,quickFlowParam]);

  const persistServerDraft = async (snapshot) => {
    if (!activeSession() || publishLock.current || existingOtherDraft || uncertainPublish || !serverDraftReady) return false;
    if(draftWriteLock.current){queuedDraft.current=snapshot;return false;}
    draftWriteLock.current = true;
    const { submitting, submitted, submittedJob, geocoding, draftSaving, mediaPreviews, mediaFiles, termsAccepted, ...payload } = snapshot;
    set({ draftSaving: true });
    try {
      const {data}=await api.put('/jobs/draft', { wizard_step: snapshot.step, payload });
      if (activeSession()) {setDraftWriteError(false);set({draftId:data?.draft_id||null,draftRevision:data?.draft_revision||null});}
      return activeSession();
    } catch {
      if (activeSession()) setDraftWriteError(true);
      return false;
    } finally {
      draftWriteLock.current = false;
      const queued=queuedDraft.current;queuedDraft.current=null;
      if(activeSession()&&!publishLock.current&&queued)void persistServerDraft(queued);
      else if (activeSession()) set({ draftSaving: false });
    }
  };

  // Auto-save only an actual modified detailed draft after a successful
  // server read. A failed read must not be overwritten by empty/default values.
  useEffect(() => {
    if (!serverDraftReady || isolatedEntry || existingOtherDraft || form.submitted || form.submitting || uncertainPublish || !draftEdits.current || quickFlowParam==='quick' || publishLock.current) return;
    draftTimer.current = setTimeout(() => { void persistServerDraft(form); }, 2000);
    return () => clearTimeout(draftTimer.current);
  }, [serverDraftReady, existingOtherDraft, form.title, form.categoryId, form.description,
      form.locationCity, form.locationState, form.locationZip, form.locationCountry,
      form.requirements, form.budgetType, form.budgetAmount, form.budgetAmountHourly, form.budgetCurrency,
      form.urgency, form.notes, form.step, form.requiredSkills, form.scheduledDate,
      form.scheduledTime, form.recurrence, form.privateNotes, form.preferredHelperId,
      form.preferredHelperName, form.siteAccess, form.jobType, form.mediaTab, form.submitted, form.submitting, uncertainPublish]);

  // ── Success modal focus management & cleanup ────────────────────────────────
  useEffect(() => {
    if (form.submitted && form.submittedJob && successModalRef.current) {
      // Auto-focus first button in success modal for accessibility
      const firstButton = successModalRef.current.querySelector('button');
      if (firstButton) {
        setTimeout(() => firstButton.focus(), 0);
      }
      // Value moment: job posted — offer the app install once, politely.
      // Push soft-ask follows only when the install UI did not show.
      const installShown = notifyMoneyMoment('job_posted');
      if (!installShown) notifyPushMoment('job_posted', { installEligible: false });
    }
  }, [form.submitted, form.submittedJob]);

  // Quick-create Q4: the Detailed form starts from the profile location
  // (city/state/ZIP/country from signup) when nothing else filled it.
  useEffect(() => {
    if (!draftReady || !user?.id) return;
    setForm((f) => ((f.locationCity || f.locationCountry || f.locationInput) ? f : {
      ...f,
      locationCity: user.city || '',
      locationState: user.state || '',
      locationZip: user.zip_code || '',
      locationCountry: user.country || '',
    }));
  }, [draftReady, user?.id, user?.city, user?.state, user?.zip_code, user?.country]);

  useEffect(()=>()=>{Object.values(mediaStash.current).forEach(entry=>entry.previews.forEach(URL.revokeObjectURL));},[]);

  // ── Clear submitted state on unmount to prevent stale state ────────────────
  useEffect(() => {
    return () => {
      if (form.submitted) {
        set({ submitted: false, submittedJob: null });
      }
    };
  }, []);

  // ── Category selection & suggestions ─────────────────────────────────────
  function handleCategoryChange(id, name) {
    draftEdits.current++;
    const cat = CAT_BY_ID[id];
    if (!cat) { set({ categoryId: id, categoryName: name, categorySuggestion: null }); return; }

    const newReqs = { ...INIT.requirements };
    cat.suggested.forEach(key => {
      newReqs[key] = { ...newReqs[key], enabled: true };
      if (key === 'license'     && cat.defaults.licenseType) newReqs.license    = { ...newReqs.license,    licenseType: cat.defaults.licenseType };
      if (key === 'insurance'   && cat.defaults.minCoverage) newReqs.insurance  = { ...newReqs.insurance,  minCoverage: cat.defaults.minCoverage };
      if (key === 'skillLevel'  && cat.defaults.minLevel)    newReqs.skillLevel = { ...newReqs.skillLevel,  minLevel:   cat.defaults.minLevel };
      if (key === 'crewSize'    && cat.defaults.minCrew)     newReqs.crewSize   = { ...newReqs.crewSize,   minCrew:    cat.defaults.minCrew };
    });

    setForm(f => ({
      ...f,
      categoryId: id,
      categoryName: name,
      requirements: newReqs,
      categorySuggestion: cat.suggested.length > 0
        ? `For "${name}" we've pre-selected recommended requirements. Adjust as needed.`
        : null,
    }));
  }

  // ── Location geocode (on blur of any location field) ─────────────────────
  // Builds a geocode query from the explicit city/state/zip/country fields and
  // fills in lat/lng if the Google Maps API resolves it. The user-typed values
  // for city, state, zip, country are always preserved — geocoding only adds
  // the hidden coordinates used for radius search on the /jobs page.
  async function handleLocationBlur() {
    if (!geocodingAvailable) return;
    const city    = form.locationCity.trim();
    const state   = form.locationState.trim();
    const zip     = form.locationZip.trim();
    const country = form.locationCountry.trim();
    // Need at minimum a city to geocode
    if (!city) { setGeocodeError(false); return; }
    const parts = [city, state, zip, country].filter(Boolean);
    const q = parts.join(', ');
    const token = ++geoGeneration.current;
    set({ geocoding: true });
    try {
      const { data } = await api.get(`/geo/suggest?q=${encodeURIComponent(q)}`);
      if (!activeSession() || token !== geoGeneration.current) return;
      if (Array.isArray(data) && data.length > 0) {
        const hit = data[0];
        // Only update lat/lng from geocoder — never overwrite what the user typed
        set({
          locationLat: hit.lat != null && hit.lng != null && hit.lat !== '' && hit.lng !== '' && Number.isFinite(Number(hit.lat)) && Math.abs(Number(hit.lat))<=90 && Number.isFinite(Number(hit.lng)) && Math.abs(Number(hit.lng))<=180 ? Number(hit.lat) : null,
          locationLng: hit.lat != null && hit.lng != null && hit.lat !== '' && hit.lng !== '' && Number.isFinite(Number(hit.lat)) && Math.abs(Number(hit.lat))<=90 && Number.isFinite(Number(hit.lng)) && Math.abs(Number(hit.lng))<=180 ? Number(hit.lng) : null,
        });
      }
      else { set({ locationLat:null, locationLng:null }); }
      setGeocodeError(false);
    } catch {
      // D-3022: typed location stays; unknown coordinates are named
      // with retry instead of silently posting without them.
      if(activeSession() && token===geoGeneration.current){set({locationLat:null,locationLng:null});setGeocodeError(true);}
    }
    finally { if(activeSession() && token===geoGeneration.current)set({ geocoding: false }); }
  }

  // Preferred-helper lookup: stale hints stay under a named warning on
  // failure; retry reruns the exact current query.
  const searchHelpers = useCallback(async (value) => {
    const token = ++helperGeneration.current;
    setHelperHints([]);
    if (value.length < 2) {
      setHelperHints([]);
      setHelperHintsError(false);
      return;
    }
    try {
      const r = await api.get(`/helpers?query=${encodeURIComponent(value)}&limit=5`);
      if(!activeSession() || token!==helperGeneration.current)return;
      if(!Array.isArray(r.data?.helpers))throw Error('Invalid helpers response');
      setHelperHints(r.data.helpers);
      setHelperHintsError(false);
    } catch {
      if(activeSession() && token===helperGeneration.current)setHelperHintsError(true);
    }
  }, [activeSession]);

  // ── Media handling ────────────────────────────────────────────────────────
  function handleMediaFiles(files) {
    draftEdits.current++;
    const allowed = form.mediaTab === 'photos'
      ? ['image/jpeg','image/png','image/webp','image/gif']
      : form.mediaTab === 'video'
        ? ['video/mp4','video/quicktime','video/webm','video/x-m4v','video/3gpp']
        : ['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/ogg','audio/webm','audio/aac','audio/x-aac'];

    const maxFiles = form.mediaTab === 'photos' ? 5 : 1;
    const picked = Array.from(files);
    const valid = picked.filter(f => allowed.includes(f.type.split(';')[0]) && f.size <= 10*1024*1024).slice(0, maxFiles - form.mediaFiles.length);
    // UI gaps item 14: the allow-list and caps are unchanged, but a pick
    // that drops files (wrong type, including iPhone HEIC, or over the
    // per-tab cap) must say so instead of silently keeping nothing.
    const dropped = picked.length - valid.length;
    setMediaNotice(dropped > 0 ? t('postJob.mediaSkipped', { dropped }) : null);
    if (!valid.length) return;

    const previews = valid.map(f => URL.createObjectURL(f));
    setForm(f => ({
      ...f,
      mediaFiles:    [...f.mediaFiles,    ...valid],
      mediaPreviews: [...f.mediaPreviews, ...previews],
    }));
  }

  // UI gaps item 5: switching tabs stashes the current tab's files and
  // restores the target tab's, so nothing is silently discarded. The
  // draft store still only persists photos (its size/type safety rule);
  // a non-photos save now carries stored photos forward instead of
  // overwriting them with an empty list (see jobDraftStore).
  function switchMediaTab(tab) {
    if (tab === form.mediaTab) return;
    draftEdits.current++;
    mediaStash.current[form.mediaTab] = { files: form.mediaFiles, previews: form.mediaPreviews };
    const restored = mediaStash.current[tab] || { files: [], previews: [] };
    setMediaNotice(null);
    setForm(f => ({ ...f, mediaTab: tab, mediaFiles: restored.files, mediaPreviews: restored.previews }));
  }

  function removeMedia(idx) {
    draftEdits.current++;
    URL.revokeObjectURL(form.mediaPreviews[idx]);
    setForm(f => ({
      ...f,
      mediaFiles:    f.mediaFiles.filter((_,i)    => i !== idx),
      mediaPreviews: f.mediaPreviews.filter((_,i) => i !== idx),
    }));
  }

  function handleDrop(e) {
    e.preventDefault();
    handleMediaFiles(e.dataTransfer.files);
  }

  // ── Validation ────────────────────────────────────────────────────────────
  function validateStep(n) {
    const errs = {};
    if (n === 3) {
      if (form.budgetType!=='open' && form.budgetCurrency!==currency) errs.budget=t('postJob.reviewBudgetCurrency');
      else if (!currency || form.budgetType !== 'open' && !supportsPricedJob(currency)) errs.budget=t('postJob.budgetCurrencyUnavailable');
      else if (form.budgetType !== 'open' && exactJobBudgetMinor(form.budgetType==='hourly'?form.budgetAmountHourly:form.budgetAmount,currency)===null) errs.budget = t('quickPost.budgetInvalid');
      if (form.urgency==='next_week') errs.urgency=t('postJob.reviewTiming');
      if (form.scheduledDate && form.scheduledDate < new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)) errs.scheduledDate=t('quickPost.pastDate');
    }
    if (n === 1) {
      if (!form.title.trim() || form.title.trim().length < SCHEMA_LIMITS.titleMin) errs.title       = t('postJob.titleValidation');
      if (!form.categoryId)                                        errs.categoryId  = t('postJob.categoryValidation');
      if (!form.description.trim() || form.description.trim().length < SCHEMA_LIMITS.descriptionMin) errs.description = t('postJob.descriptionValidation');
      if (!form.locationCity.trim())                               errs.locationCity    = t('postJob.cityValidation');
      if (!form.locationCountry.trim())                            errs.locationCountry = t('postJob.countryValidation');
    }
    return errs;
  }

  function nextStep() {
    const errs = validateStep(form.step);
    if (Object.keys(errs).length) { setErrors(errs); requestAnimationFrame(()=>document.querySelector('.pjw-root .has-error, .pjw-root [aria-invalid=true]')?.focus()); return; }
    setErrors({});
    set({ step: form.step + 1 });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    requestAnimationFrame(()=>wizardHeading.current?.focus({preventScroll:true}));
  }

  function prevStep() {
    setErrors({});
    set({ step: form.step - 1 });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // UI gaps item 4: the sidebar Submit runs the same step-1 validation
  // as Next instead of jumping to Review with errors cleared. On failure
  // it lands on step 1 with the errors; on success it goes to Review.
  function sidebarSubmit() {
    if (form.step === 4) { handleSubmit(); return; }
    const errs = validateStep(1);
    if (Object.keys(errs).length) { setErrors(errs); set({ step: 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const budgetErrors = validateStep(3);
    if(Object.keys(budgetErrors).length){setErrors(budgetErrors);set({step:3});return;}
    setErrors({});
    set({ step: 4 });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // UI gaps item 15: both Save Draft buttons now confirm success and
  // report failure. The form-actions button still navigates to the
  // dashboard on success; the sidebar button confirms in place.
  async function saveDraftManually(navigateAfter) {
    clearTimeout(draftTimer.current);
    if (!activeSession() || publishLock.current || uncertainPublish || draftWriteLock.current) return;
    if(existingOtherDraft){setDraftWriteError(true);return;}
    if (!serverDraftReady) { setDraftWriteError(true); toast.error(t('postJob.draftSaveFailed')); return; }
    const saved = await persistServerDraft(form);
    if (!activeSession()) return;
    if (saved) {
      const {mediaFiles,mediaPreviews,termsAccepted,submitting,submitted,submittedJob,geocoding,draftSaving,...payload}=form;
      const photos=form.mediaTab==='photos'?mediaFiles:mediaStash.current.photos?.files;
      await saveJobDraft(user.id,{payload,wizard_step:form.step,mediaTab:photos?'photos':form.mediaTab,files:photos||mediaFiles});
      if(!activeSession())return;
      toast.success(t('postJob.draftSaved')); if (navigateAfter) navigate('/dashboard'); }
    else toast.error(t('postJob.draftSaveFailed'));
  }

  // ── Submit ────────────────────────────────────────────────────────────────
  async function handleSubmit() {
    if (!activeSession() || publishLock.current || uncertainPublish || draftWriteLock.current) return;
    if (!form.termsAccepted) { setErrors({ terms: t('quickCompose.required') }); return; }
    // UI gaps item 4: never post with invalid step-1 fields, even when a
    // restored draft lands straight on Review. Bounce to step 1, where
    // the fields and their errors render, instead of sending bad data.
    const step1Errs = validateStep(1);
    if (Object.keys(step1Errs).length) { setErrors(step1Errs); set({ step: 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const budgetErrors=validateStep(3);
    if(Object.keys(budgetErrors).length){setErrors(budgetErrors);set({step:3});return;}
    publishLock.current = true;
    clearTimeout(draftTimer.current);
    clearTimeout(localDraftTimer.current);
    set({ submitting: true });
    setErrors({});
    try {
      const fd = new FormData();
      fd.append('title',         form.title.trim());
      // category_id is a DB integer FK - frontend uses string slugs, so only send category_name
      fd.append('category_name', CAT_BY_ID[form.categoryId]?.name || form.categoryName || form.categoryId);
      fd.append('description',   form.description.trim());
      fd.append('location_city',    form.locationCity.trim());
      fd.append('location_state',   form.locationState.trim());
      fd.append('location_zip',     form.locationZip.trim());
      fd.append('location_country', form.locationCountry.trim());
      if (form.locationLat != null && form.locationLng != null && Number.isFinite(Number(form.locationLat)) && Number.isFinite(Number(form.locationLng)) && Math.abs(Number(form.locationLat))<=90 && Math.abs(Number(form.locationLng))<=180) { fd.append('location_lat', form.locationLat); fd.append('location_lng', form.locationLng); }
      fd.append('site_access',   form.siteAccess);
      fd.append('job_type_label',form.jobType);
      if(!appendJobBudget(fd,form.budgetType,form.budgetType==='hourly'?form.budgetAmountHourly:form.budgetAmount,currency)) {setErrors({budget:t('postJob.budgetCurrencyUnavailable')});set({step:3});return;}
      fd.append('urgency',       form.urgency);
      fd.append('notes',         form.notes);
      fd.append('private_notes', form.privateNotes);
      if (form.scheduledDate) fd.append('scheduled_date', form.scheduledDate);
      if (form.scheduledTime) fd.append('scheduled_time', form.scheduledTime);
      if (form.recurrence && form.recurrence !== 'none') fd.append('recurrence', form.recurrence);
      fd.append('requirements',  JSON.stringify(
        Object.entries(form.requirements)
          .filter(([,v]) => v.enabled)
          .map(([type, v]) => ({ type, required: true, detail: v }))
      ));
      if (form.requiredSkills.length > 0) {
        fd.append('required_skills', JSON.stringify(form.requiredSkills));
      }

      // Validate file sizes before uploading
      const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
      allSelectedMedia.map(x=>x.file).forEach(f => {
        if (f.size > MAX_FILE_SIZE) {
          throw new Error(`File "${f.name}" is too large. Maximum file size is 10MB.`);
        }
        fd.append('media', f);
      });

      const prefId = form.preferredHelperId || directHelperId;
      if (prefId) fd.append('preferred_helper_id', prefId);
      const prefName = form.preferredHelperName || directHelperName;
      if (prefName) fd.append('preferred_helper_name', prefName);

      if (!isolatedEntry && !existingOtherDraft && form.draftId && form.draftRevision) {
        fd.append('draft_id',form.draftId);fd.append('draft_revision',form.draftRevision);
      }
      const intent = { fd, key: crypto.randomUUID() };
      pendingPublish.current = intent;
      await publishIntent(intent);
    } catch (err) {
      if(activeSession())setErrors({submit:t('postJob.errorToast')});
    } finally {
      publishLock.current = false;
      if(activeSession())set({ submitting: false });
    }
  }

  async function publishIntent(intent) {
    try {
      markJobIntent(user.id,intent.key);
      const job=await createJob(intent.fd,{idempotencyKey:intent.key});
      if(!activeSession())return;
      if(!job?.id){setUncertainPublish(true);return;}
      // Server clears the published user's draft on commit; avoid a second
      // unscoped delete of a newly created draft.
      clearJobIntent(user.id,intent.key);
      pendingPublish.current=null;
      setUncertainPublish(false);
      await clearJobDraft(user.id).catch(()=>{});
      if(activeSession())set({submitted:true,submittedJob:job});
    } catch(err) {
      if(!activeSession())return;
      // An interrupted response, server 5xx or in-progress/replay conflict
      // cannot prove absence of creation. Keep exact payload + key.
      const code=err?.response?.data?.code;
      if(['job_creation_idempotency_conflict','job_creation_result_unavailable'].includes(code)){pendingPublish.current=null;setUncertainPublish(true);}
      else if(!err?.response || Number(err.response.status)>=500 || Number(err.response.status)===409){
        setUncertainPublish(true);
      }else{
        clearJobIntent(user.id,intent.key);
        pendingPublish.current=null;
        setUncertainPublish(false);
        if(err?.response?.data?.fields){const fields=err.response.data.fields;setErrors({...postJobFieldErrors(fields,t),submit:t('postJob.errorToast')});if(Object.keys(fields).some(k=>['title','description','category_name','location_city','location_country','location'].includes(k)))set({step:1});else if(Object.keys(fields).some(k=>['budget_min_cents','budget_max_cents','scheduled_start_at','urgency','private_notes','notes'].includes(k)))set({step:3});}
        else setErrors({submit:t('postJob.errorToast')});
      }
    }
  }

  async function retryPublish(){
    if(!activeSession() || publishLock.current || !pendingPublish.current)return;
    publishLock.current=true;
    set({submitting:true});
    try{await publishIntent(pendingPublish.current);}
    finally{publishLock.current=false;if(activeSession())set({submitting:false});}
  }

  // ── Sidebar summary ───────────────────────────────────────────────────────
  const locationDisplay = getLocationDisplay(form);
  const isReady = Object.keys(validateStep(1)).length===0 && Object.keys(validateStep(3)).length===0 && form.termsAccepted;
  const allSelectedMedia = ['photos','video','audio'].flatMap(tab=> {const entry=tab===form.mediaTab?{files:form.mediaFiles,previews:form.mediaPreviews}:mediaStash.current[tab];return (entry?.files||[]).map((file,index)=>({file,src:entry.previews[index],tab}));});
  const activeReqs = activeRequirements(form.requirements);
  const stepMeta = {
    1: {
      eyebrow: t('postJob.stepIntro.details.eyebrow'),
      title: t('postJob.stepIntro.details.title'),
      body: t('postJob.stepIntro.details.body'),
    },
    2: {
      eyebrow: t('postJob.stepIntro.requirements.eyebrow'),
      title: t('postJob.stepIntro.requirements.title'),
      body: t('postJob.stepIntro.requirements.body'),
    },
    3: {
      eyebrow: t('postJob.stepIntro.budget.eyebrow'),
      title: t('postJob.stepIntro.budget.title'),
      body: t('postJob.stepIntro.budget.body'),
    },
    4: {
      eyebrow: t('postJob.stepIntro.review.eyebrow'),
      title: t('postJob.stepIntro.review.title'),
      body: t('postJob.stepIntro.review.body'),
    },
  }[form.step];
  const helperFitCount = activeReqs.length + (form.requiredSkills.length ? 1 : 0);

  // ── Success overlay (shared by Detailed and Quick post) ────────────────
  const successOverlay = (
    form.submitted && form.submittedJob && (
          <div
            ref={successModalRef}
            className="pjw-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pjw-success-title"
            onKeyDown={e=>{if(e.key!=='Tab')return;const buttons=successModalRef.current?.querySelectorAll('button:not(:disabled)');if(!buttons?.length)return;const first=buttons[0],last=buttons[buttons.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}}
          >
            <div className="pjw-success-card">
              <div className="pjw-success-icon" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12"/></svg>
              </div>
              <h2 className="pjw-success-title" id="pjw-success-title">{t('postJob.jobPostedSuccess')}</h2>
              <p className="pjw-success-sub">
                {t('postJob.jobLiveMessage', { city: form.locationCity?.trim() || t('postJob.yourArea') })}
              </p>
              <div className="pjw-job-id">
                JOB-{String(form.submittedJob.id || '').toUpperCase().slice(0, 8)}
              </div>
              <div className="pjw-success-actions">
                <button
                  type="button"
                  className="pjw-btn pjw-btn-primary pjw-btn-full"
                  onClick={() => navigate('/my-jobs')}
                  aria-label={t('postJob.viewMyJobs')} data-track="ui.2ed5b810ee.45"
                >
                  {t('postJob.viewMyJobs')}
                </button>
                <button
                  type="button"
                  className="pjw-btn pjw-btn-secondary pjw-btn-full"
                  onClick={() => { Object.values(mediaStash.current).forEach(entry=>entry.previews.forEach(URL.revokeObjectURL));form.mediaPreviews.forEach(URL.revokeObjectURL);mediaStash.current={};draftEdits.current=0;setForm({...INIT,budgetCurrency:currency}); setErrors({}); setQuickKey((k) => k + 1); }}
                  aria-label={t('postJob.postAnotherJobAriaLabel')} data-track="ui.2ed5b810ee.46"
                >
                  {t('postJob.postAnotherJob')}
                </button>
              </div>
            </div>
          </div>
        )
  );

  // ── Quick create entry ───────────────────────────────────────────────────
  const specialEntry = Boolean(directHelperId || fromBookingId || flowMode || shareId || prefillApplied || sharedApplied.current || searchParams.has('share_error') || location.state?.bookingPrefill);
  const quickMode = !specialEntry && (quickFlowParam === 'quick' || Boolean(repostId));
  const showChoice = !specialEntry && !quickFlowParam && !repostId && !hasLocalDraft;
  const pickFlow = (flow) => {
    const next = new URLSearchParams(searchParams);
    next.set('flow', flow);
    navigate(`/post-job?${next.toString()}`, { state: quickSeedText ? { quickSeed: quickSeedText } : undefined });
  };

  if (uncertainPublish && !pendingPublish.current && (showChoice || quickMode)) return <PageShell><div className="ox-post-job-experience ox-account-container"><div role="alert" className="ox-account-state">{t('postJob.publishUncertain')} <Link to="/my-jobs" className="ox-account-action ox-account-action--primary">{t('postJob.viewMyJobs')}</Link><button type="button" className="ox-account-action ox-account-action--secondary" onClick={()=>{clearJobIntent(user.id);setUncertainPublish(false);}} data-track="ui.2ed5b810ee.48">{t('postJob.checkedJobsStartNew')}</button></div></div></PageShell>;
  if (showChoice && user?.id && (!draftReady || !serverDraftChecked)) {
    // Wait for the on-device draft check so a saved draft is not hidden
    // behind the choice screen (it reads IndexedDB, so this is brief).
    return <PageShell><div className="qc-page ox-account-state" role="status" aria-busy="true">{t('common.loading')}</div></PageShell>;
  }

  if (showChoice) {
    return (
      <PageShell>
        <PageMeta title={t('postJob.title')} description={t('postJob.metaDescription')} url="https://oxsteed.com/post-job" noIndex={true} />
        <div className="ox-post-job-experience">{draftLoadError && <SectionLoadError compact onRetry={() => {setServerDraftChecked(false);setDraftRetry(n=>n+1);}} />}<QuickPostChoice onPick={pickFlow} /></div>
      </PageShell>
    );
  }

  if (quickMode) {
    return (
      <PageShell>
        <div className="pjw-root ox-post-job-experience">
          <PageMeta title={t('quickPost.quickTitle')} description={t('postJob.metaDescription')} url="https://oxsteed.com/post-job" noIndex={true} />
          <QuickPostFlow
            key={`${quickKey}-${repostId}`}
            createJob={createJob}
            currency={currency}
            activeSession={activeSession}
            seedText={quickSeedText}
            repostId={repostId}
            onPosted={(job, values) => set({ submitted: true, submittedJob: job, locationCity: values.locationCity || '' })}
            onSwitchDetailed={carryQuickToDetailed}
          />
          {successOverlay}
        </div>
      </PageShell>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <PageShell>
      <div className="pjw-root ox-post-job-experience">
        <PageMeta
          title={t('postJob.title')}
          description={t('postJob.metaDescription')}
          url="https://oxsteed.com/post-job"
          noIndex={true}
        />
        <main className="pjw-main-wrap ox-account-container">
          {form.submitting && <p className="ox-account-state" role="status">{t('postJob.submitting')}</p>}
          {uncertainPublish && <div className="ox-account-state" role="alert">{t('postJob.publishUncertain')} {pendingPublish.current ? <button type="button" disabled={form.submitting} onClick={retryPublish} className="ox-account-action ox-account-action--primary" data-track="ui.2ed5b810ee.49">{t('postJob.retrySamePost')}</button> : <button type="button" className="ox-account-action ox-account-action--secondary" onClick={()=>{clearJobIntent(user.id);setUncertainPublish(false);}} data-track="ui.2ed5b810ee.50">{t('postJob.checkedJobsStartNew')}</button>} <Link to="/my-jobs" className="ox-account-action ox-account-action--secondary">{t('postJob.viewMyJobs')}</Link></div>}
          {existingOtherDraft&&<div className="ox-account-state" role="status">{t('postJob.otherDraftPreserved')} <button type="button" className="ox-account-action ox-account-action--secondary" onClick={()=>setExistingOtherDraft(false)} data-track="ui.2ed5b810ee.51">{t('postJob.replaceDraftConfirm')}</button></div>}
          {draftWriteError && <p role="alert" className="ox-account-state">{t('postJob.draftSaveFailed')}</p>}
          {draftRecovery && <p role="status" className="pjw-draft-recovery">{t(`pwaExperience.${draftRecovery}`)}</p>}
          {shareStatus && <p role={shareStatus === 'error' ? 'alert' : 'status'} className="rounded-xl border border-line-orange-500/65 p-4">{t(shareStatus === 'error' ? 'pwaShell.shareError' : 'pwaShell.sharedReady')}</p>}
          {draftLoadError && (
            <div className="mb-3"><SectionLoadError compact onRetry={() => setDraftRetry((n) => n + 1)} /></div>
          )}
          {prefillError && (
            <div className="mb-3"><SectionLoadError compact onRetry={() => setPrefillRetry((n) => n + 1)} /></div>
          )}

          {/* ── Page header ────────────────────────────────────────────────── */}
          <header className="pjw-hero">
            <nav className="pjw-breadcrumb" aria-label={t('postJob.breadcrumb')}>
              <Link to="/">{t('postJob.home')}</Link><span>›</span>
              <Link to="/jobs">{t('postJob.jobs')}</Link><span>›</span>
              <span aria-current="page">{t('postJob.title')}</span>
            </nav>
            <div className="pjw-hero-grid">
              <div className="pjw-hero-copy">
                <div className="pjw-hero-kicker">{t('postJob.hero.kicker')}</div>
                <h1 className="pjw-page-title ox-account-heading">{t('postJob.title')}</h1>
                <p className="pjw-page-sub ox-account-lead">{t('postJob.hero.subtitle')}</p>


                <div className="pjw-hero-trust">
                  <span className="pjw-hero-pill">{t('postJob.hero.free')}</span>
                  <span className="pjw-hero-pill">{t('postJob.hero.requirements')}</span>
                  <span className="pjw-hero-pill">{t('postJob.hero.bids')}</span>
                </div>
              </div>

              <div className="pjw-hero-panel">
                <div className="pjw-hero-panel-card">
                  <div className="pjw-hero-panel-label">{t('postJob.hero.betterBidsTitle')}</div>
                  <ul className="pjw-hero-panel-list">
                    <li>{t('postJob.hero.tipScope')}</li>
                    <li>{t('postJob.hero.tipMedia')}</li>
                    <li>{t('postJob.hero.tipRequirements')}</li>
                  </ul>
                </div>
              </div>
            </div>
            {directHelperId && (
              <div style={{ display:'flex', alignItems:'center', gap:'10px', marginTop:'12px', padding:'12px 16px', background:'rgba(249,115,22,0.08)', border:'1px solid rgba(249,115,22,0.25)', borderRadius:'12px', fontSize:'13px', color:'#fb923c' }}>
                <span>⚡</span>
                <span>{t('postJob.directHelperNotice', { name: directHelperName || t('postJob.thisHelper') })}</span>
                <a href={`/helpers/${directHelperId}`} style={{ marginLeft:'auto', color:'#fb923c', textDecoration:'underline', whiteSpace:'nowrap' }} data-track="ui.2ed5b810ee.14">{t('postJob.viewProfile')}</a>
              </div>
            )}
            {prefillApplied && !prefillError && (
              <div style={{ marginTop:'12px', padding:'12px 16px', background:'rgba(59,130,246,0.08)', border:'1px solid rgba(59,130,246,0.25)', borderRadius:'12px', fontSize:'13px', color:'#93c5fd' }}>
                {t('postJob.prefillFromBooking', 'We pulled details from your booking request. Review everything below before posting publicly.')}
              </div>
            )}
            {isMaintenanceRequestMode && (
              <div style={{ marginTop:'12px', padding:'12px 16px', background:'rgba(16,185,129,0.08)', border:'1px solid rgba(16,185,129,0.25)', borderRadius:'12px', fontSize:'13px', color:'#6ee7b7' }}>
                {t('postJob.maintenanceMode')}
              </div>
            )}
          </header>

        {/* ── Step bar ───────────────────────────────────────────────────── */}
        <div className="pjw-step-bar" role="list" aria-label={t('postJob.progressSteps')}>
          {STEP_LABELS.map((label, i) => {
            const n = i + 1;
            const cls = n === form.step ? 'is-active' : n < form.step ? 'is-done' : '';
            return (
              <React.Fragment key={n}>
                {i > 0 && <div className="pjw-step-line" aria-hidden="true" />}
                <div className={`pjw-step ${cls}`} role="listitem" aria-current={n===form.step?'step':undefined}>
                  <div className="pjw-step-dot">
                    {n < form.step ? <CheckIcon size={12} /> : n}
                  </div>
                  <span className="pjw-step-label">{label}</span>
                </div>
              </React.Fragment>
            );
          })}
        </div>

        <section className="pjw-step-intro">
          <div className="pjw-step-intro-copy" ref={wizardHeading} tabIndex={-1}>
            <span className="pjw-step-intro-eyebrow">{stepMeta.eyebrow}</span>
            <h2>{stepMeta.title}</h2>
            <p>{stepMeta.body}</p>
          </div>
          <div className="pjw-step-intro-stats">
            <div className="pjw-step-stat">
              <span className="pjw-step-stat-label">{t('postJob.currentStep')}</span>
              <strong>{form.step} / 4</strong>
            </div>
            <div className="pjw-step-stat">
              <span className="pjw-step-stat-label">{t('postJob.helperFilters')}</span>
              <strong>{helperFitCount}</strong>
            </div>
            <div className="pjw-step-stat">
              <span className="pjw-step-stat-label">{t('postJob.mediaAdded')}</span>
              <strong>{allSelectedMedia.length}</strong>
            </div>
          </div>
        </section>

        <div className="pjw-two-col" inert={(form.submitting || uncertainPublish) ? true : undefined}>
          {/* ── Steps column ──────────────────────────────────────────────── */}
          <div>

            {/* ═══ STEP 1 - Job Details ═════════════════════════════════ */}
            {form.step === 1 && (
              <div className="pjw-card ox-account-panel">
                <div className="pjw-section-label">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                  {t('postJob.stepJobDetails')}
                </div>

                {/* Title */}
                <div className="pjw-field">
                  <label htmlFor="pjw-title">{t('postJob.jobTitleLabel')} <span className="req">*</span></label>
                  <input
                    id="pjw-title" type="text" className={`pjw-input${errors.title?' has-error':''}`}
                    placeholder={t('postJob.jobTitleExample')}
                    maxLength={SCHEMA_LIMITS.titleMax} value={form.title}
                    onChange={e => set({ title: e.target.value })}
                  />
                  <div className="pjw-char-count">{form.title.length}/{SCHEMA_LIMITS.titleMax}</div>
                  {errors.title && <div className="pjw-field-error">{errors.title}</div>}
                </div>

                {/* Category */}
                <div className="pjw-field">
                  <label id="pjw-category-label">{t('postJob.category')} <span className="req">*</span></label>
                  <CategorySelect
                    value={form.categoryId}
                    onChange={handleCategoryChange}
                    error={!!errors.categoryId}
                    t={t}
                  />
                  {errors.categoryId && <div className="pjw-field-error">{errors.categoryId}</div>}
                </div>

                {/* Description */}
                <div className="pjw-field">
                  <label htmlFor="pjw-desc">
                    {t('postJob.describeWork')} <span className="req">*</span>
                    <span className="hint">{t('postJob.describeWorkHint')}</span>
                  </label>
                  <textarea
                    id="pjw-desc" className={`pjw-textarea${errors.description?' has-error':''}`}
                    rows={5} maxLength={SCHEMA_LIMITS.descriptionMax}
                    placeholder={t('postJob.jobDescExample')}
                    value={form.description}
                    onChange={e => set({ description: e.target.value })}
                  />
                  <WritingAssistant value={form.description} onChange={(description) => set({ description })} surface="jobs" />
                  <div className="pjw-char-count">{form.description.length}/{SCHEMA_LIMITS.descriptionMax}</div>
                  {errors.description && <div className="pjw-field-error">{errors.description}</div>}
                </div>

                {/* Location — structured 4-field layout */}
                <div className="pjw-field">
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    {t('postJob.locationSection')}
                    {form.geocoding && <span className="pjw-geocoding-spinner" style={{ position: 'static', transform: 'none', marginLeft: '0.25rem' }} aria-label={t('postJob.locating')} />}
                  </label>
                  {geocodeError && (
                    <div className="mb-3"><SectionLoadError compact onRetry={handleLocationBlur} /></div>
                  )}

                  {/* Row 1: City + State/Region */}
                  <div className="pjw-field-row" style={{ marginBottom: '0.75rem' }}>
                    <div>
                      <label htmlFor="pjw-city" className="pjw-sublabel">
                        {t('postJob.cityLabel')} <span className="req">*</span>
                      </label>
                      <AddressAutocomplete
                        id="pjw-city"
                        value={form.locationCity}
                        onChange={(value) => set({ locationCity: value, locationLat: null, locationLng: null })}
                        onSelect={(place) => set({
                          locationCity: place.city || place.display,
                          locationState: place.state || form.locationState,
                          locationZip: place.zip || form.locationZip,
                          locationCountry: place.country || form.locationCountry,
                          locationLat: place.lat ?? null,
                          locationLng: place.lng ?? null,
                        })}
                        inputClassName={`pjw-input${errors.locationCity ? ' has-error' : ''}`}
                        placeholder={t('postJob.cityPlaceholder')}
                        autoComplete="address-level2"
                        ariaLabel={t('postJob.cityLabel')}
                        onBlur={handleLocationBlur}
                      />
                      {errors.locationCity && <div className="pjw-field-error">{errors.locationCity}</div>}
                    </div>
                    <div>
                      <label htmlFor="pjw-state" className="pjw-sublabel">
                        {t('postJob.stateLabel')}
                      </label>
                      <input
                        id="pjw-state" type="text"
                        className="pjw-input"
                        placeholder={t('postJob.statePlaceholder')}
                        value={form.locationState}
                        onChange={e => set({ locationState: e.target.value })}
                        onBlur={handleLocationBlur}
                      />
                    </div>
                  </div>

                  {/* Row 2: ZIP + Country */}
                  <div className="pjw-field-row" style={{ marginBottom: 0 }}>
                    <div>
                      <label htmlFor="pjw-zip" className="pjw-sublabel">
                        {t('postJob.zipLabel')}
                      </label>
                      <input
                        id="pjw-zip" type="text"
                        className="pjw-input"
                        placeholder={t('postJob.zipPlaceholder')}
                        value={form.locationZip}
                        onChange={e => set({ locationZip: e.target.value })}
                        onBlur={handleLocationBlur}
                      />
                    </div>
                    <div>
                      <label htmlFor="pjw-country" className="pjw-sublabel">
                        {t('postJob.countryLabel')} <span className="req">*</span>
                      </label>
                      <input
                        id="pjw-country" type="text"
                        className={`pjw-input${errors.locationCountry ? ' has-error' : ''}`}
                        placeholder={t('postJob.countryPlaceholder')}
                        value={form.locationCountry}
                        onChange={e => set({ locationCountry: e.target.value })}
                        onBlur={handleLocationBlur}
                      />
                      {errors.locationCountry && <div className="pjw-field-error">{errors.locationCountry}</div>}
                    </div>
                  </div>
                </div>

                {/* Site Access */}
                <div className="pjw-field-row">
                  <div className="pjw-field" style={{ marginBottom: 0 }}>
                    <label htmlFor="pjw-access">{t('postJob.siteAccess')}</label>
                    <select id="pjw-access" className="pjw-select" value={form.siteAccess} onChange={e => set({ siteAccess: e.target.value })}>
                      <option value="easy">{t('postJob.siteAccessEasy')}</option>
                      <option value="lockbox">{t('postJob.siteAccessLockbox')}</option>
                      <option value="schedule">{t('postJob.siteAccessSchedule')}</option>
                    </select>
                  </div>
                </div>

                {/* Job Type */}
                <div className="pjw-field" style={{ marginTop: '1.25rem' }}>
                  <label htmlFor="pjw-jobtype">{t('postJob.jobType')}</label>
                  <select id="pjw-jobtype" className="pjw-select" value={form.jobType} onChange={e => set({ jobType: e.target.value })}>
                    <option value="one_time">{t('postJob.jobTypeOneTime')}</option>
                    <option value="recurring">{t('postJob.jobTypeRecurring')}</option>
                  </select>
                </div>

                {/* Media Upload */}
                <div className="pjw-field">
                  <label>{t('postJob.addPhotosVideoAudio')} <span className="hint">{t('postJob.optional')}</span></label>
                  <div className="pjw-media-tabs" role="group" aria-label={t('postJob.mediaType')}>
                    {['photos','video','audio'].map(tab => (
                      <button
                        key={tab} type="button" aria-pressed={form.mediaTab===tab}
                        className={`pjw-media-tab${form.mediaTab===tab?' is-active':''}`}
                        onClick={() => switchMediaTab(tab)} data-track="ui.2ed5b810ee.15"
                      >
                        {tab === 'photos' ? '📷' : tab === 'video' ? '🎬' : '🎙'}
                        {t(`postJob.mediaTabs.${tab}`)}
                      </button>
                    ))}
                  </div>

                  {/* Drop zone */}
                  <div
                    className="pjw-drop-zone"
                    onClick={() => (form.mediaTab === 'photos' ? photoInputRef : form.mediaTab === 'video' ? videoInputRef : audioInputRef).current?.click()}
                    onDrop={handleDrop}
                    onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('is-dragover'); }}
                    onDragLeave={e => e.currentTarget.classList.remove('is-dragover')}
                    role="button" tabIndex={0}
                    onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();(form.mediaTab==='photos'?photoInputRef:form.mediaTab==='video'?videoInputRef:audioInputRef).current?.click();}}}
                    aria-label={t('postJob.clickToUpload', { type: t(`postJob.mediaTabs.${form.mediaTab}`) })} data-track="ui.2ed5b810ee.16"
                  >
                    <div className="pjw-drop-icon">{form.mediaTab === 'photos' ? '📷' : form.mediaTab === 'video' ? '🎬' : '🎙'}</div>
                    <p><strong>{t('postJob.clickToUpload', { type: t(`postJob.mediaTabs.${form.mediaTab}`) })}</strong> {t('postJob.orDragDrop')}</p>
                    <span className="pjw-drop-hint">
                      {form.mediaTab === 'photos' ? t('postJob.mediaLimits.photos') : form.mediaTab === 'video' ? t('postJob.mediaLimits.video') : t('postJob.mediaLimits.audio')}
                    </span>
                  </div>

                  {/* Hidden file inputs - upload */}
                  <input ref={photoInputRef}  type="file" accept="image/*"       multiple style={{ display:'none' }} onChange={e => handleMediaFiles(e.target.files)} />
                  <input ref={videoInputRef}  type="file" accept="video/*"                style={{ display:'none' }} onChange={e => handleMediaFiles(e.target.files)} />
                  <input ref={audioInputRef}  type="file" accept="audio/*"                style={{ display:'none' }} onChange={e => handleMediaFiles(e.target.files)} />
                  {mediaNotice && <div className="pjw-field-error" role="alert" style={{ marginTop:'.5rem' }}>{mediaNotice}</div>}

                  {/* Live capture buttons - use real getUserMedia */}
                  {form.mediaTab === 'photos' && (
                    <button type="button" className="pjw-camera-btn" onClick={() => setLiveCapture('photo')} data-track="ui.2ed5b810ee.17">
                      {t('postJob.capture.takePhoto')}
                    </button>
                  )}
                  {form.mediaTab === 'video' && form.mediaFiles.length === 0 && (
                    <button type="button" className="pjw-camera-btn" onClick={() => setLiveCapture('video')} data-track="ui.2ed5b810ee.18">
                      {t('postJob.capture.recordVideo')}
                    </button>
                  )}
                  {form.mediaTab === 'audio' && form.mediaFiles.length === 0 && (
                    <button type="button" className="pjw-camera-btn" onClick={() => setLiveCapture('audio')} data-track="ui.2ed5b810ee.19">
                      {t('postJob.capture.recordAudio')}
                    </button>
                  )}

                  {/* Previews */}
                  {form.mediaPreviews.length > 0 && (
                    <div className={`pjw-preview-grid${form.mediaTab !== 'photos' ? ' pjw-preview-grid--media' : ''}`}>
                      {form.mediaPreviews.map((src, i) => (
                        <div key={i} className={`pjw-preview-item${form.mediaTab === 'video' ? ' pjw-preview-item--video' : form.mediaTab === 'audio' ? ' pjw-preview-item--audio' : ''}`}>
                          {form.mediaTab === 'photos' && <img src={src} alt={t('postJob.previewNumber', { number: i + 1 })} />}
                          {form.mediaTab === 'video'  && <video src={src} controls playsInline />}
                          {form.mediaTab === 'audio'  && <audio src={src} controls />}
                          <button className="pjw-preview-remove" type="button" onClick={() => removeMedia(i)} aria-label={t('postJob.remove')} data-track="ui.2ed5b810ee.20">✕</button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ═══ STEP 2 - Requirements ════════════════════════════════ */}
            {form.step === 2 && (
              <div className="pjw-card ox-account-panel">
                <div className="pjw-section-label">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                  {t('postJob.step2')}
                </div>
                <p className="pjw-section-desc">{t('postJob.requirementsDesc')}</p>

                {/* Info callout */}
                <div className="pjw-callout" role="note">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                  <p>{t('postJob.credentialNotice')}</p>
                </div>

                {/* Category suggestion callout */}
                {form.categorySuggestion && (
                  <div className="pjw-callout is-suggestion" role="note">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    <p>{form.categorySuggestion}</p>
                    <button className="pjw-callout-dismiss" type="button" onClick={() => set({ categorySuggestion: null })} aria-label={t('postJob.dismiss')} data-track="ui.2ed5b810ee.21">✕</button>
                  </div>
                )}

                {/* Requirement toggles */}
                <div className="pjw-req-grid" role="group" aria-label={t('postJob.jobRequirements')}>

                  {/* License */}
                  <div className={`pjw-req-toggle${form.requirements.license.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('license',{ enabled:!form.requirements.license.enabled })} role="checkbox" aria-checked={form.requirements.license.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('license',{enabled:!form.requirements.license.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.license')}</div><div className="pjw-req-desc">{t('postJob.licenseDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.license.enabled && <CheckIcon/>}</div>
                    </div>
                    <div className={`pjw-req-detail${form.requirements.license.enabled?' is-open':''}`} aria-hidden={!form.requirements.license.enabled} inert={!form.requirements.license.enabled ? '' : undefined}>
                      <label>{t('postJob.licenseTypeRequired')}</label>
                      <select className="pjw-select" value={form.requirements.license.licenseType} onClick={e=>e.stopPropagation()} onChange={e=>setReq('license',{licenseType:e.target.value})}>
                        <option value="">{t('postJob.licenseTypes.select')}</option>
                        <option value="oh-electrician">{t('postJob.licenseTypes.ohElectrician')}</option>
                        <option value="oh-plumber">{t('postJob.licenseTypes.ohPlumber')}</option>
                        <option value="oh-hvac">{t('postJob.licenseTypes.ohHvac')}</option>
                        <option value="contractor">{t('postJob.licenseTypes.generalContractor')}</option>
                        <option value="other">{t('postJob.licenseTypes.other')}</option>
                      </select>
                    </div>
                  </div>

                  {/* Insurance */}
                  <div className={`pjw-req-toggle${form.requirements.insurance.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('insurance',{ enabled:!form.requirements.insurance.enabled })} role="checkbox" aria-checked={form.requirements.insurance.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('insurance',{enabled:!form.requirements.insurance.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.insurance')}</div><div className="pjw-req-desc">{t('postJob.insuranceDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.insurance.enabled && <CheckIcon/>}</div>
                    </div>
                    <div className={`pjw-req-detail${form.requirements.insurance.enabled?' is-open':''}`} aria-hidden={!form.requirements.insurance.enabled} inert={!form.requirements.insurance.enabled ? '' : undefined}>
                      <label>{t('postJob.minimumCoverageAmount')}</label>
                      <select className="pjw-select" value={form.requirements.insurance.minCoverage} onClick={e=>e.stopPropagation()} onChange={e=>setReq('insurance',{minCoverage:e.target.value})}>
                        <option value="300k">$300,000</option>
                        <option value="500k">$500,000</option>
                        <option value="1m">$1,000,000</option>
                        <option value="2m">$2,000,000</option>
                      </select>
                    </div>
                  </div>

                  {/* Skill Level */}
                  <div className={`pjw-req-toggle${form.requirements.skillLevel.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('skillLevel',{ enabled:!form.requirements.skillLevel.enabled })} role="checkbox" aria-checked={form.requirements.skillLevel.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('skillLevel',{enabled:!form.requirements.skillLevel.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.skillLevel')}</div><div className="pjw-req-desc">{t('postJob.skillLevelDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.skillLevel.enabled && <CheckIcon/>}</div>
                    </div>
                    <div className={`pjw-req-detail${form.requirements.skillLevel.enabled?' is-open':''}`} aria-hidden={!form.requirements.skillLevel.enabled} inert={!form.requirements.skillLevel.enabled ? '' : undefined}>
                      <label>{t('postJob.minimumSkillLevel')}</label>
                      <select className="pjw-select" value={form.requirements.skillLevel.minLevel} onClick={e=>e.stopPropagation()} onChange={e=>setReq('skillLevel',{minLevel:e.target.value})}>
                        <option value="beginner">{t('postJob.skillLevels.beginner')}</option>
                        <option value="intermediate">{t('postJob.skillLevels.intermediate')}</option>
                        <option value="advanced">{t('postJob.skillLevels.advanced')}</option>
                        <option value="expert">{t('postJob.skillLevels.expert')}</option>
                      </select>
                    </div>
                  </div>

                  {/* Own Tools */}
                  <div className={`pjw-req-toggle${form.requirements.ownTools.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('ownTools',{ enabled:!form.requirements.ownTools.enabled })} role="checkbox" aria-checked={form.requirements.ownTools.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('ownTools',{enabled:!form.requirements.ownTools.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.ownTools')}</div><div className="pjw-req-desc">{t('postJob.ownToolsDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.ownTools.enabled && <CheckIcon/>}</div>
                    </div>
                    <div className={`pjw-req-detail${form.requirements.ownTools.enabled?' is-open':''}`} aria-hidden={!form.requirements.ownTools.enabled} inert={!form.requirements.ownTools.enabled ? '' : undefined}>
                      <label>{t('postJob.specificToolsNeeded')} <span style={{fontWeight:400}}>({t('postJob.specificToolsNeededHint')})</span></label>
                      <input className="pjw-input" type="text" placeholder={t('postJob.toolsExample')} value={form.requirements.ownTools.toolList} onClick={e=>e.stopPropagation()} onChange={e=>setReq('ownTools',{toolList:e.target.value})} />
                    </div>
                  </div>

                  {/* Crew Size */}
                  <div className={`pjw-req-toggle${form.requirements.crewSize.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('crewSize',{ enabled:!form.requirements.crewSize.enabled })} role="checkbox" aria-checked={form.requirements.crewSize.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('crewSize',{enabled:!form.requirements.crewSize.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.crewSize')}</div><div className="pjw-req-desc">{t('postJob.crewSizeDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.crewSize.enabled && <CheckIcon/>}</div>
                    </div>
                    <div className={`pjw-req-detail${form.requirements.crewSize.enabled?' is-open':''}`} aria-hidden={!form.requirements.crewSize.enabled} inert={!form.requirements.crewSize.enabled ? '' : undefined}>
                      <label>{t('postJob.minimumCrewSize')}</label>
                      <select className="pjw-select" value={form.requirements.crewSize.minCrew} onClick={e=>e.stopPropagation()} onChange={e=>setReq('crewSize',{minCrew:Number(e.target.value)})}>
                        <option value={1}>{t('postJob.crewOptions.solo')}</option>
                        <option value={2}>{t('postJob.crewOptions.two')}</option>
                        <option value={3}>{t('postJob.crewOptions.three')}</option>
                        <option value={4}>{t('postJob.crewOptions.fourPlus')}</option>
                      </select>
                    </div>
                  </div>

                  {/* Background Check */}
                  <div className={`pjw-req-toggle${form.requirements.backgroundCheck.enabled?' is-selected':''}`}>
                    <div className="pjw-req-header" onClick={() => setReq('backgroundCheck',{ enabled:!form.requirements.backgroundCheck.enabled })} role="checkbox" aria-checked={form.requirements.backgroundCheck.enabled} tabIndex={0} onKeyDown={e=>{if(e.key===' '||e.key==='Enter'){e.preventDefault();setReq('backgroundCheck',{enabled:!form.requirements.backgroundCheck.enabled});}}}>
                      <div style={{display:'flex',alignItems:'flex-start',gap:'.5rem'}}>
                        <svg className="pjw-req-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                        <div><div className="pjw-req-name">{t('postJob.backgroundCheck')}</div><div className="pjw-req-desc">{t('postJob.backgroundCheckDesc')}</div></div>
                      </div>
                      <div className="pjw-req-check" aria-hidden="true">{form.requirements.backgroundCheck.enabled && <CheckIcon/>}</div>
                    </div>
                  </div>

                </div>{/* /req-grid */}

                {/* Required Skills Section */}
                <div className="pjw-skills-section" style={{ marginTop: '2rem', paddingTop: '2rem', borderTop: '1px solid var(--border-color)' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', fontWeight: 600, fontSize: '0.9375rem' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                    {t('postJob.skills')}
                  </label>
                  <p style={{ fontSize: '0.875rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>{t('postJob.skillsDesc')}</p>

                  {/* Skill search and add */}
                  <div style={{ marginBottom: '1.5rem' }}>
                    <SkillSearch
                      onAddSkill={(skill) => {
                        if (!form.requiredSkills.find(s => s.id === skill.id)) {
                          set({ requiredSkills: [...form.requiredSkills, skill] });
                        }
                      }}
                    />
                  </div>

                  {/* Selected skills display */}
                  {form.requiredSkills.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                      {form.requiredSkills.map((skill) => (
                        <div key={skill.id} style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '0.5rem',
                          padding: '0.5rem 1rem',
                          backgroundColor: 'var(--card-bg)',
                          border: '1px solid var(--border-color)',
                          borderRadius: '0.375rem',
                          fontSize: '0.875rem'
                        }}>
                          <span>{skill.name}</span>
                          <button
                            type="button"
                            onClick={() => set({ requiredSkills: form.requiredSkills.filter(s => s.id !== skill.id) })}
                            style={{ background: 'none', border: 'none', color: 'var(--muted-text)', cursor: 'pointer', padding: 0, fontSize: '1rem', lineHeight: 1 }}
                            aria-label={t('postJob.removeSkill', { name: skill.name })} data-track="ui.2ed5b810ee.22"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Warning if requirements narrow the field */}
                {activeReqs.length >= 3 && (
                  <div className="pjw-req-warning" role="note">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                    <span>{t('postJob.strictRequirementsWarning')}</span>
                  </div>
                )}
              </div>
            )}

            {/* ═══ STEP 3 - Budget & Timeline ══════════════════════════ */}
            {form.step === 3 && (
              <div className="pjw-card ox-account-panel">
                <div className="pjw-section-label">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>
                  {t('postJob.step3BudgetTimeline')}
                </div>

                {/* Budget type tabs */}
                <div className="pjw-budget-tabs" role="group" aria-label={t('postJob.budgetType')}>
                  {['fixed','hourly','open'].map(type => (
                    <button key={type} type="button" disabled={type!=='open' && !supportsPricedJob(currency)} aria-pressed={form.budgetType===type} className={`pjw-tab-btn${form.budgetType===type?' is-active':''}`}
                      onClick={() => set({ budgetType: type })} data-track="ui.2ed5b810ee.23">
                      {t(`postJob.budgetTabs.${type}`)}
                    </button>
                  ))}
                </div>

                <p className="pjw-sublabel">{t('postJob.budgetCurrency', { currency:currency || t('postJob.notSet') })}</p>
                {!supportsPricedJob(currency)&&<p className="pjw-callout" role="note">{t('postJob.budgetCurrencyUnavailable')}</p>}
                {/* Slider (fixed / hourly) */}
                {form.budgetType !== 'open' && (() => {
                  const cfg = BUDGET_CFG[form.budgetType];
                  const val = form.budgetType === 'hourly' ? form.budgetAmountHourly : form.budgetAmount;
                  const pct = sliderPct(val, cfg.min, cfg.max);
                  return (
                    <div className="pjw-field">
                      <label>{t('postJob.yourBudget')} <span className="req">*</span></label>
                      <div className="pjw-budget-row">
                        <div className="pjw-budget-display">{formatBudgetAmount(form.budgetType, val, currency, t)}</div>
                        <input type="range" className="pjw-slider"
                          min={cfg.min} max={cfg.max} step={cfg.step} value={val}
                          style={{ '--range-pct': `${pct}%` }}
                          aria-label={t('postJob.budgetAmountAria')}
                          onChange={e => {
                            const n = Number(e.target.value);
                            if (form.budgetType === 'hourly') set({ budgetAmountHourly: n });
                            else set({ budgetAmount: n });
                          }}
                        />
                      </div>
                      <div className="pjw-budget-range-labels">
                        <span>{formatBudgetAmount(form.budgetType, cfg.min, currency, t)}</span>
                        <span>{formatBudgetAmount(form.budgetType, cfg.max, currency, t)}</span>
                      </div>
                      <label htmlFor="pjw-budget-exact" className="pjw-sublabel">{t('postJob.budgetAmountAria')}</label>
                      <input id="pjw-budget-exact" inputMode="decimal" type="text" className="pjw-input" value={val} onChange={e=>set(form.budgetType==='hourly'?{budgetAmountHourly:e.target.value}:{budgetAmount:e.target.value})} />
                    </div>
                  );
                })()}

                {/* Open to bids note */}
                {errors.urgency && <p role="alert" className="pjw-field-error">{errors.urgency}</p>}
                {form.budgetType!=='open'&&form.budgetCurrency!==currency&&<div className="pjw-callout">{t('postJob.reviewBudgetCurrency')} <button type="button" className="pjw-btn pjw-btn-secondary" onClick={()=>set({budgetType:form.budgetType})} data-track="ui.2ed5b810ee.52">{t('postJob.confirmBudgetCurrency')}</button></div>}
                {errors.budget && <p role="alert" className="pjw-field-error">{errors.budget}</p>}
                {errors.scheduledDate && <p role="alert" className="pjw-field-error">{errors.scheduledDate}</p>}
                {form.budgetType === 'open' && (
                  <div className="pjw-callout" role="note">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
                    <p>{t('postJob.openBidHelp')}</p>
                  </div>
                )}

                <div className="pjw-hr" />

                {/* Urgency */}
                <div className="pjw-field">
                  <label>{t('postJob.urgency')}</label>
                  <div className="pjw-pill-group" role="group" aria-label={t('postJob.urgency')}>
                    {[['asap','urgencyASAP'],['this_week','urgencyThisWeek'],['this_month','urgencyThisMonth'],['flexible','urgencyFlexible']].map(([val,key]) => (
                      <button key={val} type="button"
                        className={`pjw-pill${form.urgency===val?' is-active':''}`}
                        onClick={() => set({ urgency: val })}
                        aria-pressed={form.urgency===val} data-track="ui.2ed5b810ee.24">
                        {t(`postJob.${key}`)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Additional notes */}
                <div className="pjw-field" style={{ marginBottom: 0 }}>
                  <label htmlFor="pjw-notes">{t('postJob.additionalNotes')} <span className="hint">{t('postJob.optional')}</span></label>
                  <textarea id="pjw-notes" className="pjw-textarea" rows={3}
                    placeholder={t('postJob.notesPlaceholder')}
                    value={form.notes} onChange={e => set({ notes: e.target.value })} />
                </div>

                {/* Scheduling (future date) */}
            <div className="pjw-field">
              <label>{t('postJob.scheduleForLater')} <span className="hint">{t('postJob.optional')}</span></label>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input type="date" className="pjw-input" value={form.scheduledDate}
                  onChange={e => set({ scheduledDate: e.target.value })} />
                <input type="time" className="pjw-input" value={form.scheduledTime}
                  onChange={e => set({ scheduledTime: e.target.value })} />
              </div>
            </div>

            {/* Recurrence */}
            <div className="pjw-field">
              <label>{t('postJob.recurrence')}</label>
              <div className="pjw-pill-group" role="group" aria-label={t('postJob.recurrence')}>
                {[['none','recurrenceOneTime'],['weekly','recurrenceWeekly'],['biweekly','recurrenceBiWeekly'],['monthly','recurrenceMonthly']].map(([val,key]) =>
                  <button key={val} type="button"
                    className={`pjw-pill${form.recurrence===val?' is-active':''}`}
                    onClick={() => set({ recurrence: val })}
                    aria-pressed={form.recurrence===val} data-track="ui.2ed5b810ee.25">
                    {t(`postJob.${key}`)}
                  </button>
                )}
              </div>
            </div>

            {/* Preferred helper */}
            <div className="pjw-field" style={{ position: 'relative' }}>
              <label htmlFor="pjw-preferred-helper">{t('postJob.preferredHelper')} <span className="hint">{t('postJob.optional')}</span></label>
              <input id="pjw-preferred-helper" className="pjw-input"
                placeholder={t('postJob.preferredHelperPlaceholder')}
                value={form.preferredHelperName}
                onChange={e => {
                  const v = e.target.value;
                  set({ preferredHelperName: v, preferredHelperId: '' });
                  searchHelpers(v);
                }}
                onBlur={() => setTimeout(() => setHelperHints([]), 200)} />
              {helperHintsError && (
                <div className="mb-3">
                  <SectionLoadError compact onRetry={() => searchHelpers(form.preferredHelperName)} />
                </div>
              )}
              {helperHints.length > 0 && (
                <ul className="pjw-autocomplete">
                  {helperHints.map(h => (
                    <li key={h.id}
                      onMouseDown={() => {
                        helperGeneration.current++; set({ preferredHelperId: h.id, preferredHelperName: h.ownerName });
                        setHelperHints([]);
                        setHelperHintsError(false);
                      }}>
                      {h.ownerName} {h.rating ? `★ ${h.rating}` : ''}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {/* Private notes */}
            <div className="pjw-field">
              <label htmlFor="pjw-private-notes">{t('postJob.privateNotes')} <span className="hint">{t('postJob.privateNotesHint')}</span></label>
              <textarea id="pjw-private-notes" className="pjw-textarea" rows={2}
                placeholder={t('postJob.privateNotesExample')}
                value={form.privateNotes} onChange={e => set({ privateNotes: e.target.value })} />
            </div>
              </div>
            )}

            {/* ═══ STEP 4 - Review & Post ══════════════════════════════ */}
            {form.step === 4 && (
              <div className="pjw-card ox-account-panel">
                <div className="pjw-section-label">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
                  {t('postJob.stepReviewPostLabel')}
                </div>
                <p className="pjw-section-desc">{t('postJob.reviewHelp')}</p>

                {/* Job Details review */}
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.jobDetailsTitle')}</span>
                  <span className={`pjw-review-value${!form.title?' is-empty':''}`}>{form.title || t('postJob.notSet')}</span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.26">{t('postJob.edit')}</button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.category')}</span>
                  <span className={`pjw-review-value${!form.categoryName?' is-empty':''}`}>{form.categoryName || t('postJob.notSelected')}</span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.27">{t('postJob.edit')}</button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.location')}</span>
                  <span className={`pjw-review-value${!form.locationCity ? ' is-empty' : ''}`}>
                    {form.locationCity
                      ? [form.locationCity, form.locationState, form.locationZip, form.locationCountry].filter(Boolean).join(', ')
                      : t('postJob.notSet')}
                  </span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.28">{t('postJob.edit')}</button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.siteAccess')}</span>
                  <span className="pjw-review-value">{{ easy: t('postJob.siteAccessEasy'), lockbox: t('postJob.siteAccessLockbox'), schedule: t('postJob.siteAccessSchedule') }[form.siteAccess]}</span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.29">{t('postJob.edit')}</button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.jobType')}</span>
                  <span className="pjw-review-value">{{ one_time: t('postJob.jobTypeOneTime'), recurring: t('postJob.jobTypeRecurring') }[form.jobType]}</span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.30">{t('postJob.edit')}</button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.description')}</span>
                  <span className="pjw-review-value" style={{ maxWidth:'360px', whiteSpace:'pre-wrap', wordBreak:'break-word' }}>{form.description || <em style={{color:'var(--pjw-text-faint)'}}>{t('postJob.notSet')}</em>}</span>
                  <button className="pjw-edit-btn" type="button" onClick={() => set({ step:1 })} data-track="ui.2ed5b810ee.31">{t('postJob.edit')}</button>
                </div>

                <div className="pjw-hr" />

                {/* Requirements review */}
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.requirements')}</span>
                  <div className="pjw-review-value">
                    {activeReqs.length === 0
                      ? <span style={{color:'var(--pjw-text-faint)',fontStyle:'italic'}}>{t('postJob.notSelected')}</span>
                      : <div className="pjw-req-badges">{activeReqs.map(k => <span key={k} className="pjw-req-badge">{t(`postJob.${REQ_META[k].key}`)}</span>)}</div>
                    }
                  </div>
                  <button
                    className="pjw-edit-btn"
                    type="button"
                    onClick={() => set({ step:2 })}
                    aria-label={t('postJob.editRequirements')} data-track="ui.2ed5b810ee.32"
                  >
                    {t('postJob.edit')}
                  </button>
                </div>

                {/* Required Skills review - always visible for consistency */}
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.skills')}</span>
                  <div className="pjw-review-value">
                    {form.requiredSkills.length === 0
                      ? <span style={{color:'var(--pjw-text-faint)',fontStyle:'italic'}}>{t('postJob.notSelected')}</span>
                      : <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                          {form.requiredSkills.map((skill) => (
                            <span key={skill.id} className="pjw-req-badge" aria-label={t('postJob.readOnlySkill', { name: skill.name })}>
                              {skill.name}
                            </span>
                          ))}
                        </div>
                    }
                  </div>
                  <button
                    className="pjw-edit-btn"
                    type="button"
                    onClick={() => set({ step:2 })}
                    aria-label={t('postJob.editRequiredSkills')} data-track="ui.2ed5b810ee.33"
                  >
                    {t('postJob.edit')}
                  </button>
                </div>

                <div className="pjw-hr" />

                {/* Budget review */}
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.budget')}</span>
                  <span className="pjw-review-value">{formatBudgetDisplay(form, currency, t)}</span>
                  <button
                    className="pjw-edit-btn"
                    type="button"
                    onClick={() => set({ step:3 })}
                    aria-label={t('postJob.editBudget')} data-track="ui.2ed5b810ee.34"
                  >
                    {t('postJob.edit')}
                  </button>
                </div>
                <div className="pjw-review-row">
                  <span className="pjw-review-label">{t('postJob.urgency')}</span>
                  <span className="pjw-review-value">{{ asap: t('postJob.urgencyASAP'), this_week: t('postJob.urgencyThisWeek'), this_month: t('postJob.urgencyThisMonth'), next_week: t('postJob.urgencyNextWeek'), flexible: t('postJob.urgencyFlexible') }[form.urgency]}</span>
                  <button
                    className="pjw-edit-btn"
                    type="button"
                    onClick={() => set({ step:3 })}
                    aria-label={t('postJob.editUrgency')} data-track="ui.2ed5b810ee.35"
                  >
                    {t('postJob.edit')}
                  </button>
                </div>
                {form.notes && (
                  <div className="pjw-review-row">
                    <span className="pjw-review-label">{t('postJob.notes')}</span>
                    <span className="pjw-review-value" style={{ maxWidth:'360px' }}>{form.notes}</span>
                    <button
                      className="pjw-edit-btn"
                      type="button"
                      onClick={() => set({ step:3 })}
                      aria-label={t('postJob.editNotes')} data-track="ui.2ed5b810ee.36"
                    >
                      {t('postJob.edit')}
                    </button>
                  </div>
                )}

                {form.privateNotes&&<div className="pjw-review-row"><span className="pjw-review-label">{t('postJob.privateNotes')}</span><span className="pjw-review-value">{form.privateNotes}</span><button type="button" className="pjw-edit-btn" onClick={()=>set({step:3})} data-track="ui.2ed5b810ee.53">{t('postJob.edit')}</button></div>}
                {/* Media review */}
                {allSelectedMedia.length > 0 && (
                  <div className="pjw-review-row">
                    <span className="pjw-review-label">{t('postJob.media')}</span>
                    <div className="pjw-review-value">
                      <div className={`pjw-preview-grid${form.mediaTab !== 'photos' ? ' pjw-preview-grid--media' : ''}`} style={{ maxWidth:'300px' }}>
                        {allSelectedMedia.map(({src,tab},i) => (
                          <div key={i} className={`pjw-preview-item${tab === 'video' ? ' pjw-preview-item--video' : tab === 'audio' ? ' pjw-preview-item--audio' : ''}`}>
                            {tab === 'photos' && <img src={src} alt={t('postJob.mediaNumber', { number: i + 1 })} />}
                            {tab === 'video'  && <video src={src} controls playsInline />}
                            {tab === 'audio'  && <audio src={src} controls />}
                          </div>
                        ))}
                      </div>
                    </div>
                    <button
                      className="pjw-edit-btn"
                      type="button"
                      onClick={() => set({ step:1 })}
                      aria-label={t('postJob.editMedia')} data-track="ui.2ed5b810ee.37"
                    >
                      {t('postJob.edit')}
                    </button>
                  </div>
                )}

                {/* UI gaps item 4: server field errors used to be invisible
                    on Review (only terms/submit rendered here). List them
                    with a jump back to step 1, where the fields live. */}
                {Object.entries(errors).some(([k]) => k !== 'terms' && k !== 'submit') && (
                  <div className="pjw-field-error" role="alert" style={{ marginBottom:'.75rem' }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{t('postJob.reviewFixNeeded')}</p>
                    <ul style={{ margin:'.25rem 0 0', paddingLeft:'1.25rem' }}>
                      {Object.entries(errors).filter(([k]) => k !== 'terms' && k !== 'submit').map(([k, msg]) => (
                        <li key={k}>{msg}</li>
                      ))}
                    </ul>
                    <button type="button" className="pjw-btn pjw-btn-ghost" style={{ marginTop:'.5rem' }} onClick={() => { set({ step: 1 }); window.scrollTo({ top: 0, behavior: 'smooth' }); }} data-track="ui.2ed5b810ee.47">
                      {t('postJob.edit')}
                    </button>
                  </div>
                )}

                {/* Terms */}
                <div className="pjw-terms-row">
                  <input type="checkbox" id="pjw-terms" checked={form.termsAccepted} onChange={e => set({ termsAccepted: e.target.checked })} data-track="ui.2ed5b810ee.38" />
                  <label className="pjw-terms-label" htmlFor="pjw-terms">
                    {t('postJob.termsPrefix')} <Link to="/terms">{t('postJob.termsOfService')}</Link> {t('postJob.termsAnd')} <Link to="/privacy">{t('postJob.privacyPolicy')}</Link>. {t('postJob.termsConfirm')}
                  </label>
                </div>
                {errors.terms  && <div className="pjw-field-error" style={{ marginTop:'.5rem' }}>{errors.terms}</div>}
                {errors.submit && <div className="pjw-field-error" style={{ marginTop:'.5rem' }}>{errors.submit}</div>}
              </div>
            )}

            {/* ── Form Actions ─────────────────────────────────────────── */}
            <div className="pjw-form-actions">
              <button type="button" className="pjw-btn pjw-btn-ghost"
                onClick={form.step === 1 ? () => navigate('/dashboard') : prevStep} data-track="ui.2ed5b810ee.39">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
                {form.step === 1 ? t('postJob.cancel') : t('postJob.back')}
              </button>
              <div className="pjw-form-actions-right">
                <button type="button" className="pjw-btn pjw-btn-ghost"
                  disabled={form.draftSaving||form.submitting||uncertainPublish} onClick={() => saveDraftManually(true)} data-track="ui.2ed5b810ee.40">
                  {t('postJob.saveDraft')}
                </button>
                {form.step < 4
                  ? <button type="button" className="pjw-btn pjw-btn-primary" onClick={nextStep} data-track="ui.2ed5b810ee.41">
                      {t('postJob.nextStep')}
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                  : <button type="button" className="pjw-btn pjw-btn-primary" disabled={form.submitting || !form.termsAccepted || uncertainPublish || form.draftSaving} onClick={handleSubmit} data-track="ui.2ed5b810ee.42">
                      {form.submitting ? t('postJob.submitting') : t('postJob.postAndInvite')}
                      {!form.submitting && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>}
                    </button>
                }
              </div>
            </div>

          </div>{/* /steps column */}

          {/* ── Sidebar ───────────────────────────────────────────────── */}
          <aside className="pjw-sidebar" aria-label={t('postJob.jobPostingSummary')}>
            <div className="pjw-summary-card">
              <div className="pjw-summary-header">
                <h3>{t('postJob.jobSummary')}</h3>
                <span className={`pjw-summary-status ${isReady ? 'pjw-status-ready' : 'pjw-status-draft'}`}>
                  {isReady ? t('postJob.ready') : t('postJob.draft')}
                </span>
              </div>
              <div className="pjw-summary-body">
                <div className="pjw-sum-row">
                  <span className="pjw-sum-label">{t('postJob.jobDetailsTitle')}</span>
                  <span className={`pjw-sum-value${!form.title?' is-empty':''}`}>{form.title || t('postJob.notSet')}</span>
                </div>
                <div className="pjw-sum-row">
                  <span className="pjw-sum-label">{t('postJob.category')}</span>
                  <span className={`pjw-sum-value${!form.categoryName?' is-empty':''}`}>{form.categoryName || t('postJob.notSelected')}</span>
                </div>
                <div className="pjw-sum-row">
                  <span className="pjw-sum-label">{t('postJob.location')}</span>
                  <span className={`pjw-sum-value${!locationDisplay ? ' is-empty' : ''}`}>{locationDisplay || t('postJob.notSet')}</span>
                </div>
                <div className="pjw-sum-row">
                  <span className="pjw-sum-label">{t('postJob.budgetType')}</span>
                  <span className="pjw-sum-value">{formatBudgetDisplay(form, currency, t)}</span>
                </div>
                <div className="pjw-sum-row">
                  <span className="pjw-sum-label">{t('postJob.requirements')}</span>
                  <div className="pjw-sum-reqs">
                    {activeReqs.length === 0
                      ? <span className="pjw-sum-badge is-empty">{t('postJob.notSelected')}</span>
                      : activeReqs.map(k => <span key={k} className="pjw-sum-badge">{t(`postJob.${REQ_META[k].key}`)}</span>)
                    }
                  </div>
                </div>
              </div>
              <div className="pjw-summary-footer">
                <p className="pjw-summary-note">
                  {t('postJob.requirementsToConfirm', { count: activeReqs.length })}
                </p>
                <button type="button" className="pjw-btn pjw-btn-primary pjw-btn-full"
                  onClick={sidebarSubmit}
                  disabled={form.submitting || uncertainPublish || form.draftSaving} data-track="ui.2ed5b810ee.43">
                  {form.submitting ? t('postJob.submitting') : t('postJob.submitJob')}
                  {!form.submitting && <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>}
                </button>
                <button type="button" className="pjw-btn pjw-btn-secondary pjw-btn-full"
                  style={{ fontSize:'.8rem' }}
                  disabled={form.draftSaving||form.submitting||uncertainPublish} onClick={() => saveDraftManually(false)} data-track="ui.2ed5b810ee.44">
                  {t('postJob.saveDraft')}
                </button>
                {form.draftSaving && <p className="pjw-draft-saving">{t('postJob.savingDraft')}</p>}
              </div>
            </div>

            <div className="pjw-side-note-card">
              <div className="pjw-side-note-kicker">{t('postJob.beforePost')}</div>
              <h4>{t('postJob.easierToPrice')}</h4>
              <ul className="pjw-side-note-list">
                <li>{t('postJob.beforePostTips.details')}</li>
                <li>{t('postJob.beforePostTips.dates')}</li>
                <li>{t('postJob.beforePostTips.tools')}</li>
              </ul>
            </div>

            <div className="pjw-side-note-card">
              <div className="pjw-side-note-kicker">{t('postJob.whatHappensNext')}</div>
              <p className="pjw-side-note-copy">
                {t('postJob.whatHappensNextBody')}
              </p>
            </div>
          </aside>

          </div>{/* /two-col */}
        </main>

        {/* ── Live Capture Modal ───────────────────────────────────────────── */}
        {liveCapture && (
          <LiveCaptureModal
            mode={liveCapture}
            onCapture={file => handleMediaFiles([file])}
            onClose={() => setLiveCapture(null)}
          />
        )}

        {successOverlay}
      </div>
    </PageShell>
  );
}
