// Assisted-mode speech language and voice choice (D-2374).
// Haitian Creole is ht-HT. The old fr-HT substitution spoke Creole
// text with a French voice and called it Creole; now a matching
// device voice is picked when one exists and the page says honestly
// when the device has no Creole voice instead of faking it.
export function speechLangFor(language) {
  const lang = String(language || 'en').toLowerCase();
  if (lang === 'ht' || lang.startsWith('ht-')) return 'ht-HT';
  return language || 'en';
}

export function pickVoice(voices, language) {
  const target = speechLangFor(language).toLowerCase();
  const primary = target.split('-')[0];
  const list = Array.isArray(voices) ? voices : [];
  return list.find((v) => String(v.lang || '').toLowerCase() === target)
    || list.find((v) => String(v.lang || '').toLowerCase().split('-')[0] === primary)
    || null;
}

// True only when Creole speech was asked for and the device cannot
// actually speak it. Other languages keep the device default voice.
export function creoleVoiceMissing(voices, language) {
  if (speechLangFor(language) !== 'ht-HT') return false;
  return !pickVoice(voices, language);
}
