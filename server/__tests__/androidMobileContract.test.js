'use strict';

// Mobile/PWA audit HIGH3/HIGH6 contract gates over the Android sources:
// no invented USD currency defaults, and the session refresh token is
// destroyed only on a 401, never on network/5xx failures.
const fs = require('fs');
const path = require('path');

const mainJava = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'java');
function ktFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return ktFiles(p);
    return e.name.endsWith('.kt') ? [p] : [];
  });
}

test('HIGH6: Android never defaults a missing currency to USD', () => {
  for (const file of ktFiles(mainJava)) {
    const src = fs.readFileSync(file, 'utf8');
    expect(src).not.toMatch(/ifBlank\s*\{\s*"USD"\s*\}/);
    expect(src).not.toMatch(/\?:\s*"USD"/);
  }
  const models = fs.readFileSync(path.join(mainJava, 'com/oxsteed/core/Models.kt'), 'utf8');
  expect(models).toMatch(/currencyCode\.isBlank\(\)/);
});

test('HIGH3: session token clears only on unauthorized refresh', () => {
  const src = fs.readFileSync(path.join(mainJava, 'com/oxsteed/auth/SessionManager.kt'), 'utf8');
  expect(src).toMatch(/RestorePending/);
  const clears = src.match(/tokenStore\.clear\(\)/g) || [];
  // logout + restore-401 + refresh-401; no unconditional catch-all clear.
  expect(clears.length).toBe(3);
  expect(src).not.toMatch(/catch \(_: Exception\) \{\s*\/\/ Expired\/revoked refresh or offline/);
});

test('HIGH5: server push payload carries the deep_link/channel Android reads', () => {
  const { normalizeData, channelForType } = require('../services/mobilePushService');
  const data = normalizeData({}, '/wallet', 42, 'payment_received');
  expect(data.deep_link).toBe('/wallet');
  expect(data.url).toBe('/wallet');
  expect(data.channel).toBe('money');
  expect(data.type).toBe('payment_received');
  expect(channelForType('food_order_ready')).toBe('orders');
  expect(channelForType('new_message')).toBe('messages');
  expect(channelForType('job_bid')).toBe('jobs');
  expect(channelForType('system_notice')).toBe('system');
  const kt = fs.readFileSync(path.join(__dirname, '..', '..', 'android/app/src/fcm/java/com/oxsteed/push/OxSteedMessagingService.kt'), 'utf8');
  expect(kt).toMatch(/data\["deep_link"\]/);
  expect(kt).toMatch(/data\["channel"\]/);
});

test('HIGH4: LE savings uses major-unit entry with confirm, never raw minor units', () => {
  const kt = fs.readFileSync(path.join(mainJava, 'com/oxsteed/ui/LocalEconomyScreens.kt'), 'utf8');
  expect(kt).toMatch(/parseTipToMinor\(amounts\[plan\.id\]/);
  expect(kt).not.toMatch(/amounts\[plan\.id\]\?\.toLongOrNull\(\)/);
  for (const dir of ['values', 'values-es', 'values-fr', 'values-ht', 'values-ar']) {
    const strings = fs.readFileSync(path.join(__dirname, '..', '..', 'android/app/src/main/res', dir, 'strings.xml'), 'utf8');
    expect(strings).toMatch(/name="le_confirm_amount"/);
    expect(strings).not.toMatch(/minor units|unidades menores|unités mineures|ti inite|وحدات صغرى/);
  }
});

test('HIGH7/HIGH8: version aligned with server min, release build is minified', () => {
  const gradle = fs.readFileSync(path.join(__dirname, '..', '..', 'android/app/build.gradle.kts'), 'utf8');
  expect(gradle).toMatch(/versionName = "1\.0\.0"/);
  expect(gradle).toMatch(/isMinifyEnabled = true/);
  expect(gradle).toMatch(/isShrinkResources = true/);
  const main = fs.readFileSync(path.join(mainJava, 'com/oxsteed/MainActivity.kt'), 'utf8');
  expect(main).toMatch(/checkAppVersion\(\)/);
});
