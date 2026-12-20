import assert from 'node:assert/strict';
import { test } from 'node:test';
import { speechLangFor, pickVoice, creoleVoiceMissing } from './creditVoice.js';

test('Haitian Creole speech is ht-HT, never fr-HT', () => {
  assert.equal(speechLangFor('ht'), 'ht-HT');
  assert.equal(speechLangFor('ht-HT'), 'ht-HT');
  assert.equal(speechLangFor('fr'), 'fr');
  assert.equal(speechLangFor('es'), 'es');
});

test('pickVoice prefers an exact Creole voice, then any Creole voice', () => {
  const voices = [
    { lang: 'fr-FR', name: 'French' },
    { lang: 'ht', name: 'Creole generic' },
    { lang: 'ht-HT', name: 'Creole Haiti' },
  ];
  assert.equal(pickVoice(voices, 'ht').name, 'Creole Haiti');
  assert.equal(pickVoice(voices.slice(0, 2), 'ht').name, 'Creole generic');
  assert.equal(pickVoice(voices.slice(0, 1), 'ht'), null);
});

test('missing Creole voice is reported honestly, other languages unaffected', () => {
  assert.equal(creoleVoiceMissing([{ lang: 'fr-HT' }], 'ht'), true);
  assert.equal(creoleVoiceMissing([{ lang: 'ht-HT' }], 'ht'), false);
  assert.equal(creoleVoiceMissing([], 'en'), false);
  assert.equal(creoleVoiceMissing(null, 'ht'), true);
});
