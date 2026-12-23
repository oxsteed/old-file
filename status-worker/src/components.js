// Component registry: thresholds are data (admin-tunable, audit logged),
// never constants scattered through probes. Probe URLs come from env so the
// same build runs on workers.dev preview and status.oxsteed.com.
export const COMPONENTS = [
  { id: 'web', name: 'Web app', description: 'Public website and application shell', probe: 'http', envUrl: 'PROBE_WEB_URL', defaultUrl: 'https://oxsteed.com/', expect: 'OxSteed', degradedP95Ms: 2000, dependencies: [] },
  { id: 'api', name: 'Core API', description: 'Authentication, accounts, marketplace, and restaurant APIs', probe: 'http', envUrl: 'PROBE_API_URL', defaultUrl: 'https://oxsteed.com/api/health', degradedP95Ms: 1000, dependencies: ['database'] },
  { id: 'payments', name: 'Payments', description: 'Card payments and checkout', probe: 'provider', envUrl: 'PROBE_PAYMENTS_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/payments', degradedP95Ms: 3000, dependencies: [], money: true },
  { id: 'email-sms', name: 'Email and SMS', description: 'Transactional email and text messages', probe: 'heartbeat', heartbeatIntervalSec: 300, degradedP95Ms: null, dependencies: [] },
  { id: 'uploads', name: 'Uploads and media', description: 'Photo and file uploads', probe: 'heartbeat', heartbeatIntervalSec: 300, degradedP95Ms: 5000, dependencies: [] },
  { id: 'jobs', name: 'Background jobs', description: 'Scheduled and queued background work', probe: 'heartbeat', heartbeatIntervalSec: 300, degradedP95Ms: null, dependencies: ['database'] },
  { id: 'credit', name: 'OxSteed Credit', description: 'Credit balances, top-ups, and cash-out', probe: 'http', envUrl: 'PROBE_CREDIT_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/credit', degradedP95Ms: 1000, dependencies: ['database'], money: true },
  { id: 'verify', name: 'OxSteed Verify', description: 'Identity verification', probe: 'provider', envUrl: 'PROBE_VERIFY_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/verify', degradedP95Ms: 3000, dependencies: [] },
  { id: 'logistics', name: 'OxSteed Logistics', description: 'Dispatch and deliveries', probe: 'heartbeat', heartbeatIntervalSec: 300, degradedP95Ms: 2000, dependencies: ['database'] },
  { id: 'database', name: 'Database and cache', description: 'Database connectivity and cache signal, summarized', probe: 'http', envUrl: 'PROBE_DATABASE_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/database', degradedP95Ms: 1000, dependencies: [] },
  { id: 'search-maps', name: 'Search and maps', description: 'Search results and geocoding', probe: 'http', envUrl: 'PROBE_SEARCH_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/search-maps', degradedP95Ms: 2000, dependencies: [] },
  { id: 'disk', name: 'Disk capacity', description: 'Server disk usage, warning at 70 percent and critical at 85 percent', probe: 'http', envUrl: 'PROBE_DISK_URL', defaultUrl: 'https://oxsteed.com/api/health/probes/disk', degradedP95Ms: 1000, dependencies: [] },
  { id: 'support', name: 'Support', description: 'Help center and support escalation', probe: 'http', envUrl: 'PROBE_SUPPORT_URL', defaultUrl: 'https://oxsteed.com/support', expect: 'OxSteed', degradedP95Ms: 2000, dependencies: [] },
];

export const STATES = ['operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance', 'unknown'];
export const STALE_AFTER_MS = 3 * 60 * 1000;
export const CONFIRM_CHECKS = 3; // flap damping both directions
