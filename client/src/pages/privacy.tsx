import { Shield } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ensureLanguageLoaded } from '../i18n';
import enPrivacy from '../locales/privacy/en.content.json';
import LegalPolicyPage, { type LegalContentFile } from './LegalPolicyPage';

const SECTION_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
const NEXT_SECTION_IDS = [...SECTION_IDS, 14] as const;
const POLICY_STATES = new Set(['draft', 'notice_scheduled', 'notice_sending', 'notice_complete', 'effective', 'paused']);
type Policy = {state: string; effective_at?: string | null; planned_effective_at?: string | null};
const nextPolicies = import.meta.glob('../locales/privacy/next/*.content.json');

function validPolicy(value: unknown): value is Policy {
  if (!value || typeof value !== 'object') return false;
  const policy = value as Policy;
  return POLICY_STATES.has(policy.state)
    && [policy.effective_at, policy.planned_effective_at].every(date => date == null || (typeof date === 'string' && Number.isFinite(Date.parse(date))));
}

export default function PrivacyPolicy({ embedded = false, upcoming = false }: { embedded?: boolean; upcoming?: boolean }) {
  const { t, i18n } = useTranslation();
  const [retry, setRetry] = useState(0);
  const [policyRead, setPolicyRead] = useState<{ request: number; policy?: Policy; error?: true } | null>(null);
  const [contentRead, setContentRead] = useState<{ scope: string; content?: LegalContentFile; error?: true } | null>(null);
  useEffect(() => {
    const locale = new URLSearchParams(window.location.search).get('lang');
    if (!locale || !nextPolicies[`../locales/privacy/next/${locale}.content.json`]) return;
    let active = true;
    void ensureLanguageLoaded(locale).then(() => {
      if (active && new URLSearchParams(window.location.search).get('lang') === locale) {
        return i18n.changeLanguage(locale);
      }
    }).catch(() => { /* retain the currently verified language */ });
    return () => { active = false; };
  }, [i18n]);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/activity/policy', {credentials:'same-origin',cache:'no-store',signal:controller.signal})
      .then(async response => {
        if (!response.ok) throw new Error('Policy unavailable');
        const value: unknown = await response.json();
        if (!validPolicy(value)) throw new Error('Invalid policy state');
        if (!controller.signal.aborted) setPolicyRead({request: retry, policy: value});
      })
      .catch(() => { if (!controller.signal.aborted) setPolicyRead({request: retry, error: true}); });
    return () => controller.abort();
  }, [retry]);

  const currentRead = policyRead?.request === retry ? policyRead : null;
  const policy = currentRead?.policy;
  // Existing publication and effective-date gate, unchanged.
  const showNext = policy?.state !== 'draft' && Boolean(policy) && (upcoming || (Boolean(policy?.effective_at) && new Date(policy!.effective_at!).getTime() <= Date.now()));
  const lang = (i18n.resolvedLanguage || i18n.language || 'en').split(/[-_]/)[0].toLowerCase();
  const scope = `${retry}:${lang}`;
  useEffect(() => {
    if (!showNext) return;
    let active = true;
    const loader = nextPolicies[`../locales/privacy/next/${lang}.content.json`];
    Promise.resolve()
      .then(() => {
        if (!loader) throw new Error('Policy locale unavailable');
        return loader();
      })
      .then(module => {
        const content = (module as {default: LegalContentFile}).default;
        if (!content?.sections || !NEXT_SECTION_IDS.every(id => Array.isArray(content.sections[String(id)]?.blocks) && content.sections[String(id)].blocks.length > 0)) {
          throw new Error('Policy content unavailable');
        }
        if (active) setContentRead({scope, content});
      })
      .catch(() => { if (active) setContentRead({scope, error: true}); });
    return () => { active = false; };
  }, [showNext, lang, scope]);

  const currentContent = contentRead?.scope === scope ? contentRead : null;
  const status = !currentRead ? 'loading'
    : currentRead.error ? 'error'
    : upcoming && !showNext ? 'empty'
    : showNext && !currentContent ? 'loading'
    : showNext && currentContent?.error ? 'error'
    : undefined;
  const date = policy?.effective_at || policy?.planned_effective_at;
  return (
    <LegalPolicyPage
      HeroIcon={Shield}
      contentKey="privacyContent"
      fallbackContent={enPrivacy as LegalContentFile}
      sectionIds={showNext ? NEXT_SECTION_IDS : SECTION_IDS}
      sectionAnchorPrefix="privacy-section"
      i18nPrefix="privacyPage"
      embedded={embedded}
      titleOverride={upcoming ? t('growthInsights.upcoming') : undefined}
      statusOverride={status}
      statusMessage={status === 'empty' ? t('growthInsights.noPolicy') : status === 'error' ? t('growthInsights.error') : undefined}
      onRetry={() => setRetry(n => n + 1)}
      contentOverride={showNext ? currentContent?.content || null : null}
      updatedLabel={showNext && date ? t(upcoming ? 'growthInsights.changesOn' : 'growthInsights.changedOn', {date: new Date(date).toLocaleDateString(i18n.resolvedLanguage)}) : null}
    />
  );
}
