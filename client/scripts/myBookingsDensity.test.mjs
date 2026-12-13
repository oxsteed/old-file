import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Item 25 (design-system bookings reference): compact banner, stat
// tiles in one row, pill tabs, full-width row cards, honest states.
const css = await readFile(new URL('../src/pages/MyBookingsPage.css', import.meta.url), 'utf8');
const tsx = await readFile(new URL('../src/pages/MyBookingsPage.tsx', import.meta.url), 'utf8');

test('banner and title are compact, not a hero', () => {
  assert.match(css, /\.my-bookings-title \{[^}]*font-size: 2rem;/s);
  assert.doesNotMatch(css, /4\.25rem/);
  assert.match(css, /\.my-bookings-summary \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/s);
});

test('booking cards are full-width rows with pill tabs', () => {
  assert.match(css, /\.my-bookings-list \{[^}]*grid-template-columns: minmax\(0, 1fr\);[^}]*gap: 12px;/s);
  assert.match(css, /\.booking-card \{[^}]*border-radius: 16px;[^}]*padding: 16px 20px;[^}]*gap: 8px;/s);
  assert.match(css, /\.my-bookings-tab \{[^}]*border-radius: 999px;/s);
  assert.doesNotMatch(css, /minmax\(400px/);
});

test('empty and loading states do not reserve oversized space', () => {
  assert.match(css, /\.my-bookings-empty-v2 \{[^}]*min-height: 0;/s);
  assert.doesNotMatch(css, /min-height: 360px/);
});

test('helper booking status is honest for completed and unknown', () => {
  assert.match(tsx, /completed:\s+\{ icon: CheckCircle,[^}]*t\('booking\.statusCompleted'\)/);
  assert.match(tsx, /label: t\('jobDetail\.statusUnknown'\)/);
  assert.doesNotMatch(tsx, /\?\? helperBookingStatusConfig\.pending/);
});
