import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('useLiveRefresh listens for socket events, matching notifications, reconnects and tab focus', () => {
  const source = read('../src/hooks/useLiveRefresh.js');
  assert.match(source, /socket\?\.on\(name, trigger\)/);
  assert.match(source, /socket\?\.on\('notification:new', onNotification\)/);
  assert.match(source, /subscribeSocketReconnect\(trigger\)/);
  assert.match(source, /visibilitychange/);
  assert.match(source, /pattern\.endsWith\('\*'\)/);
});

test('C-10 / H-7: customer and helper pages refresh live without flashing the spinner', () => {
  for (const [file, fetcher] of [
    ['../src/pages/MyBidsPage.jsx', 'fetchBids({ silent: true })'],
    ['../src/pages/BidDetailPage.jsx', 'loadBid({ silent: true })'],
    ['../src/pages/MyJobsPage.jsx', 'fetchJobs({ silent: true })'],
  ]) {
    const source = read(file);
    assert.match(source, /import useLiveRefresh from '..\/hooks\/useLiveRefresh'/, file);
    assert.ok(source.includes(fetcher), `${file} refreshes silently`);
  }
  assert.match(read('../src/pages/MyQuotesPage.jsx'), /useLiveRefresh\(/);
});

test('the server nudges bidders after a hire and a withdrawal', () => {
  const jobs = fs.readFileSync(new URL('../../server/controllers/jobController.js', import.meta.url), 'utf8');
  assert.match(jobs, /broadcastToUser\(nudge\.helperId, 'bid:updated'/);
  assert.match(jobs, /status: 'rejected'/);
  const bids = fs.readFileSync(new URL('../../server/controllers/bidController.js', import.meta.url), 'utf8');
  assert.match(bids, /nudgeHelper\(result\.helper_id \|\| bid\.helper_id, BID_UPDATED_EVENT/);
});
