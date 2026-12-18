// App-side heartbeat sender: run from the app host cron every minute for
// heartbeat components (email-sms, uploads, jobs, logistics).
// Env: STATUS_HEARTBEAT_SECRET, STATUS_URL (default https://status.oxsteed.com)
import { createHmac } from 'node:crypto';
const secret = process.env.STATUS_HEARTBEAT_SECRET;
const base = process.env.STATUS_URL || 'https://status.oxsteed.com';
if (!secret) { console.error('STATUS_HEARTBEAT_SECRET required'); process.exit(1); }
for (const id of process.argv.slice(2).length ? process.argv.slice(2) : ['email-sms', 'uploads', 'jobs', 'logistics']) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', secret).update(`${id}.${ts}`).digest('hex');
  const res = await fetch(`${base}/api/heartbeat/${id}`, { method: 'POST', headers: { 'x-oxsteed-heartbeat': sig, 'x-oxsteed-timestamp': String(ts) } });
  console.log(id, res.status);
  if (!res.ok) process.exitCode = 1;
}
