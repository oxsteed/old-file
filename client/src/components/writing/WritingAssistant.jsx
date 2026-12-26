import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, PenLine, Sparkles, X } from 'lucide-react';
import api from '../../api/axios';
import { useCapabilities } from '../../hooks/useCapabilities';
import { useAuth } from '../../context/AuthContext';
import './WritingAssistant.css';

/**
 * The one Writing Assistant control for every writing surface
 * (Messages, listings, menus, support, Learn, profiles, jobs).
 * Surfaces pass value + onChange(text) + a surface key; everything
 * else lives here and in /api/writing-assistant.
 *
 * Honesty contract:
 * - renders nothing for guests, when the admin kill switch is off, or
 *   while status is unknown (no option that cannot complete);
 * - no text leaves the field until the user opts in;
 * - AI actions (rewrite/tone/clarity/translation) render only while
 *   Ollama is verified available (aiSupport capability + status);
 * - the style-guide editor renders only for Pro/business accounts;
 *   everyone else gets the free basic check with no dead upsell button.
 */

let statusCache = null;
let statusRequest = null;

function loadStatus(userId, force = false) {
  // Keyed by account: an opt-in must never carry across a sign-out /
  // sign-in on a shared device.
  if (!force && statusCache && statusCache.userId === userId
    && Date.now() - statusCache.at < 30_000) {
    return Promise.resolve(statusCache.data);
  }
  if (!statusRequest) {
    statusRequest = api.get('/writing-assistant/status')
      .then(({ data }) => {
        statusCache = { at: Date.now(), data, userId };
        return data;
      })
      .catch(() => null)
      .finally(() => { statusRequest = null; });
  }
  return statusRequest;
}

const LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const TONES = ['friendly', 'professional', 'concise', 'confident', 'warm'];

export default function WritingAssistant({
  value, onChange, surface = 'other', businessId = null, disabled = false,
}) {
  const { t, i18n } = useTranslation();
  const { isAvailable } = useCapabilities();
  const { user } = useAuth();
  const [status, setStatus] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [aiText, setAiText] = useState('');
  const [tone, setTone] = useState('professional');
  const [targetLocale, setTargetLocale] = useState('en');
  const [guideText, setGuideText] = useState('');
  const [guideLoaded, setGuideLoaded] = useState(false);
  const checkedFor = useRef('');

  const locale = LOCALES.includes((i18n.language || 'en').split('-')[0])
    ? i18n.language.split('-')[0] : 'en';
  const text = typeof value === 'string' ? value : '';
  const aiAvailable = status?.aiAvailable === true && isAvailable('aiSupport');

  useEffect(() => {
    let active = true;
    setStatus(null);
    if (!user?.id) return undefined;
    loadStatus(user.id).then((data) => { if (active) setStatus(data); });
    return () => { active = false; };
  }, [user?.id]);

  const runCheck = useCallback(async (forText) => {
    if (!forText.trim()) { setResult(null); return; }
    setBusy('check');
    setError('');
    try {
      const { data } = await api.post('/writing-assistant/check', {
        text: forText, locale, surface, businessId,
      });
      setResult(data);
      checkedFor.current = forText;
    } catch (err) {
      if (err?.response?.data?.code === 'writing_opt_in_required') {
        setStatus((s) => (s ? { ...s, optedIn: false } : s));
      } else {
        setError(t('writingAssistant.error'));
      }
    } finally {
      setBusy('');
    }
  }, [locale, surface, businessId, t]);

  useEffect(() => {
    if (open && status?.optedIn && text.trim() && checkedFor.current !== text) {
      runCheck(text);
    }
  }, [open, status?.optedIn, text, runCheck]);

  if (!status?.available) return null;

  const enable = async () => {
    setBusy('enable');
    setError('');
    try {
      await api.put('/writing-assistant/preferences', { enabled: true });
      const fresh = await loadStatus(user.id, true);
      setStatus(fresh);
      checkedFor.current = '';
      if (text.trim()) runCheck(text);
    } catch {
      setError(t('writingAssistant.error'));
    } finally {
      setBusy('');
    }
  };

  const disable = async () => {
    setBusy('disable');
    try {
      await api.put('/writing-assistant/preferences', { enabled: false });
      setStatus(await loadStatus(user.id, true));
      setResult(null);
      setAiText('');
      setOpen(false);
    } catch {
      setError(t('writingAssistant.error'));
    } finally {
      setBusy('');
    }
  };

  const applyIssue = (issue) => {
    const next = text.slice(0, issue.start) + issue.suggestion + text.slice(issue.end);
    onChange(next);
    checkedFor.current = '';
  };

  const runAi = async (mode) => {
    setBusy(mode);
    setError('');
    setAiText('');
    try {
      const { data } = await api.post('/writing-assistant/rewrite', {
        text, mode, tone, locale, targetLocale, surface, businessId,
      });
      setAiText(data.text || '');
    } catch (err) {
      if (err?.response?.data?.code === 'ai_unavailable') {
        // Provider went down mid-session: hide AI actions at once.
        setStatus((s) => (s ? { ...s, aiAvailable: false } : s));
      } else {
        setError(t('writingAssistant.error'));
      }
    } finally {
      setBusy('');
    }
  };

  const loadGuide = async () => {
    if (guideLoaded || !status.styleGuideEntitled) return;
    try {
      const { data } = await api.get('/writing-assistant/style-guide', {
        params: businessId ? { businessId } : {},
      });
      const terms = data.guide?.terms || [];
      setGuideText(terms.map((term) => `${term.avoid} = ${term.use}`).join('\n'));
      setGuideLoaded(true);
    } catch {
      setError(t('writingAssistant.error'));
    }
  };

  const saveGuide = async () => {
    setBusy('guide');
    setError('');
    try {
      const terms = guideText.split('\n')
        .map((line) => line.split('='))
        .filter((parts) => parts.length >= 2)
        .map((parts) => ({
          avoid: parts[0].trim(),
          use: parts.slice(1).join('=').trim(),
        }))
        .filter((term) => term.avoid && term.use);
      await api.put('/writing-assistant/style-guide', { terms, businessId });
      checkedFor.current = '';
      if (text.trim()) runCheck(text);
    } catch {
      setError(t('writingAssistant.error'));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="wa-root">
      <button
        type="button"
        className="wa-toggle"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => { setOpen((v) => !v); loadGuide(); }} data-track="ui.dfd4ac3fb3.1"
      >
        <PenLine size={14} aria-hidden />
        {t('writingAssistant.open')}
        {result && result.issues.length > 0 && (
          <span className="wa-badge">{result.issues.length}</span>
        )}
      </button>

      {open && (
        <section className="wa-panel" aria-label={t('writingAssistant.title')}>
          <header className="wa-head">
            <strong>{t('writingAssistant.title')}</strong>
            <button
              type="button"
              className="wa-icon-btn"
              aria-label={t('writingAssistant.close')}
              onClick={() => setOpen(false)} data-track="ui.dfd4ac3fb3.2"
            >
              <X size={16} aria-hidden />
            </button>
          </header>

          {!status.optedIn ? (
            <div className="wa-optin">
              <p>{t('writingAssistant.privacy')}</p>
              <button
                type="button"
                className="wa-primary"
                disabled={busy === 'enable'}
                onClick={enable} data-track="ui.dfd4ac3fb3.3"
              >
                {busy === 'enable'
                  ? <Loader2 size={14} className="wa-spin" aria-hidden />
                  : null}
                {t('writingAssistant.enable')}
              </button>
            </div>
          ) : (
            <>
              {!text.trim() && <p className="wa-muted">{t('writingAssistant.empty')}</p>}

              {busy === 'check' && (
                <p className="wa-muted" role="status">
                  <Loader2 size={14} className="wa-spin" aria-hidden />
                  {' '}{t('writingAssistant.checking')}
                </p>
              )}

              {result && busy !== 'check' && (
                result.issues.length === 0 ? (
                  <p className="wa-ok" role="status">
                    <Check size={14} aria-hidden /> {t('writingAssistant.noIssues')}
                  </p>
                ) : (
                  <>
                    <ul className="wa-issues">
                      {result.issues.map((issue) => (
                        <li key={issue.id}>
                          <span>
                            {t(issue.messageKey, {
                              original: issue.original,
                              suggestion: issue.suggestion,
                            })}
                          </span>
                          <button
                            type="button"
                            className="wa-apply"
                            onClick={() => applyIssue(issue)} data-track="ui.dfd4ac3fb3.4"
                          >
                            {t('writingAssistant.apply')}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="wa-primary"
                      onClick={() => { onChange(result.correctedText); checkedFor.current = ''; }} data-track="ui.dfd4ac3fb3.5"
                    >
                      {t('writingAssistant.applyAll')}
                    </button>
                  </>
                )
              )}

              {aiAvailable && text.trim() && (
                <div className="wa-ai">
                  <div className="wa-row">
                    <button type="button" disabled={Boolean(busy)} onClick={() => runAi('rewrite')} data-track="ui.dfd4ac3fb3.6">
                      <Sparkles size={14} aria-hidden /> {t('writingAssistant.rewrite')}
                    </button>
                    <button type="button" disabled={Boolean(busy)} onClick={() => runAi('clarity')} data-track="ui.dfd4ac3fb3.7">
                      {t('writingAssistant.clarity')}
                    </button>
                  </div>
                  <div className="wa-row">
                    <label>
                      {t('writingAssistant.tone')}
                      <select value={tone} onChange={(e) => setTone(e.target.value)}>
                        {TONES.map((name) => (
                          <option key={name} value={name}>
                            {t(`writingAssistant.tones.${name}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" disabled={Boolean(busy)} onClick={() => runAi('tone')} data-track="ui.dfd4ac3fb3.8">
                      {t('writingAssistant.applyTone')}
                    </button>
                  </div>
                  <div className="wa-row">
                    <label>
                      {t('writingAssistant.translateTo')}
                      <select
                        value={targetLocale}
                        onChange={(e) => setTargetLocale(e.target.value)}
                      >
                        {LOCALES.filter((code) => code !== locale).map((code) => (
                          <option key={code} value={code}>
                            {t(`writingAssistant.locales.${code}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" disabled={Boolean(busy)} onClick={() => runAi('translate')} data-track="ui.dfd4ac3fb3.9">
                      {t('writingAssistant.translate')}
                    </button>
                  </div>
                  {busy && busy !== 'check' && (
                    <p className="wa-muted" role="status">
                      <Loader2 size={14} className="wa-spin" aria-hidden />
                      {' '}{t('writingAssistant.working')}
                    </p>
                  )}
                  {aiText && (
                    <div className="wa-ai-result">
                      <p>{aiText}</p>
                      <div className="wa-row">
                        <button
                          type="button"
                          className="wa-primary"
                          onClick={() => { onChange(aiText); setAiText(''); checkedFor.current = ''; }} data-track="ui.dfd4ac3fb3.10"
                        >
                          {t('writingAssistant.useThis')}
                        </button>
                        <button type="button" onClick={() => setAiText('')} data-track="ui.dfd4ac3fb3.11">
                          {t('writingAssistant.dismiss')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {status.styleGuideEntitled ? (
                <details className="wa-guide">
                  <summary>{t('writingAssistant.styleGuide')}</summary>
                  <p className="wa-muted">{t('writingAssistant.styleGuideHint')}</p>
                  <textarea
                    value={guideText}
                    rows={3}
                    onChange={(e) => setGuideText(e.target.value)}
                    placeholder={t('writingAssistant.styleGuidePlaceholder')}
                    aria-label={t('writingAssistant.styleGuide')}
                  />
                  <button
                    type="button"
                    disabled={busy === 'guide'}
                    onClick={saveGuide} data-track="ui.dfd4ac3fb3.12"
                  >
                    {t('writingAssistant.saveGuide')}
                  </button>
                </details>
              ) : (
                <p className="wa-muted">{t('writingAssistant.styleGuidePro')}</p>
              )}

              <footer className="wa-foot">
                <span className="wa-muted">{t('writingAssistant.privacyShort')}</span>
                <button type="button" className="wa-link" onClick={disable} data-track="ui.dfd4ac3fb3.13">
                  {t('writingAssistant.turnOff')}
                </button>
              </footer>
            </>
          )}

          {error && <p className="wa-error" role="alert">{error}</p>}
        </section>
      )}
    </div>
  );
}
