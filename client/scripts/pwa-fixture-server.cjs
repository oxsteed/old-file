// Isolated, synthetic API + production client fixture. No real server or provider.
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const client = path.resolve(__dirname, '..');
const demoUser = {
  id: '30000000-0000-4000-8000-000000000003',
  name: 'Demo customer',
  first_name: 'Demo',
  email: 'demo@example.invalid',
  role: 'customer',
  email_verified: true,
  didit_status: 'verified',
  country: 'US',
  preferred_language: 'en',
  preferred_currency: 'USD',
  onboarding_completed: true,
};
exports.startPwaFixture = async ({ distDirectory = path.join(client, 'dist'), compressAssets = false, publicStartupPreview = false, initialDocuments = {}, enforceCsp = publicStartupPreview } = {}) => {
  distDirectory = path.resolve(distDirectory);
  const previewData=publicStartupPreview?JSON.parse(fs.readFileSync(path.join(distDirectory,'.vite/public-startup.json'),'utf8')):null;
  const startupSources=enforceCsp?require('../../server/utils/startupScriptPolicy').startupScriptSources(distDirectory).join(' '):null;
  const state = {
    user: demoUser,
    release: 1,
    draft: null,
    requests: [],
    writes: [],
    readResponses: {},
    readHandlers: {},
    writeHandlers: {},
    failures: {},
    readOutage: false,
  };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    state.requests.push({ method: req.method, path: url.pathname, search: url.search });
    res.setHeader('Cache-Control', 'no-store');
    if(startupSources)res.setHeader('Content-Security-Policy',`default-src 'self';script-src ${startupSources};script-src-elem ${startupSources};script-src-attr 'none';style-src 'self' 'unsafe-inline';img-src 'self' data: blob:;font-src 'self';connect-src 'self';object-src 'none';base-uri 'self';form-action 'self'`);
    const json = (data, status = 200) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    };
    if (url.pathname.startsWith('/api/')) {
      if (state.failures[url.pathname]) return json({ error: 'Synthetic API unavailable' }, state.failures[url.pathname]);
      if (state.readOutage && req.method === 'GET') return json({ error: 'Synthetic API unavailable' }, 503);
      if (req.method === 'GET' && Object.hasOwn(state.readHandlers, url.pathname))
        return json(state.readHandlers[url.pathname](url));
      if (req.method === 'GET' && Object.hasOwn(state.readResponses, url.pathname))
        return json(state.readResponses[url.pathname]);
      if (!['GET', 'HEAD'].includes(req.method)) {
        let body = '';
        for await (const part of req) body += part;
        state.writes.push(url.pathname);
        if (Object.hasOwn(state.writeHandlers,url.pathname)) {
          const result=await state.writeHandlers[url.pathname]({method:req.method,body:body?JSON.parse(body):{},url});
          return json(result.data,result.status??200);
        }
        if (url.pathname === '/api/jobs/draft' && req.method === 'PUT') {
          state.draft = JSON.parse(body);
          return json({ id: 'draft-demo' });
        }
        if (url.pathname === '/api/jobs/draft' && req.method === 'DELETE') {
          state.draft = null;
          return json({});
        }
        if (url.pathname === '/api/auth/refresh')
          return json(
            state.user ? { user: state.user } : { error: 'expired', code: 'token_expired' },
            state.user ? 200 : 401,
          );
        if (url.pathname === '/api/auth/logout') {
          state.user = null;
          return json({});
        }
        return json({});
      }
      if (url.pathname === '/api/auth/me')
        return json(
          state.user ? { user: state.user } : { error: 'expired', code: 'token_expired' },
          state.user ? 200 : 401,
        );
      if (url.pathname === '/api/jobs/draft') return json(state.draft);
      if (url.pathname === '/api/config/capabilities')
        return json({ capabilities: { aiSupport: { available: false } } });
      if (url.pathname === '/api/notifications')
        return json({ notifications: [], unread_count: 0 });
      if (url.pathname === '/api/messages/conversations')
        return json({ conversations: [], hasMore: false });
      if (url.pathname === '/api/helpers')
        return json({
          helpers: [],
          businesses: [],
          restaurants: [],
          total: 0,
          page: 1,
        });
      if (url.pathname === '/api/jobs')
        return json({
          jobs: [],
          total: 0,
          page: Number(url.searchParams.get('page') || 1),
          limit: 12,
        });
      if (url.pathname === '/api/food/restaurants/42')
        return json({
          restaurant: {
            id: 42,
            name: 'Demo Kitchen',
            display_name: 'Demo Kitchen',
            status: 'active',
            currency: 'USD',
            cuisine_tags: ['caribbean'],
            accepting_orders: true,
            is_open: true,
          },
          menu: [
            {
              id: 1,
              name: 'Meals',
              items: [
                {
                  id: 12,
                  name: 'Roast chicken',
                  description: 'Freshly prepared with rice',
                  price_cents: 1650,
                  is_available: true,
                },
              ],
            },
          ],
          uncategorizedItems: [],
          locations: [],
        });
      if (url.pathname === '/api/food/restaurants')
        return json({ restaurants: [], pagination: { hasMore: false } });
      if (url.pathname === '/api/food/my/orders') return json({ orders: [] });
      if (url.pathname.includes('favorites'))
        return json({ restaurants: [], favoriteItemIds: [] });
      if (url.pathname.includes('promotions')) return json({ promotions: [] });
      if (url.pathname.includes('wallets')) return json({ wallets: [] });
      if (url.pathname === '/api/oxsteed-credit/accounts')
        return json({ accounts: [] });
      if (url.pathname === '/api/oxsteed-credit/account')
        return json({ account: null });
      return json({});
    }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, ''),
      file = path.resolve(distDirectory, relative || 'index.html');
    if (!file.startsWith(distDirectory + path.sep))
      return json({}, 404);
    let target = file;
    if (!fs.existsSync(target) || !fs.statSync(target).isFile())
      target = url.pathname.startsWith('/assets/')
        ? null
        : path.join(distDirectory, 'index.html');
    if (!target) return json({}, 404);
    const ext = path.extname(target),
      mime = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.woff2': 'font/woff2',
      };
    res.setHeader('Content-Type', mime[ext] || 'application/octet-stream');
    if (url.pathname.startsWith('/assets/'))
      res.setHeader('Cache-Control', 'public,max-age=0');
    if (url.pathname === '/sw.js')
      return res.end(
        fs.readFileSync(target, 'utf8') +
          '\n// isolated test release ' +
          state.release,
      );
    if (ext==='.html' && initialDocuments[url.pathname]) {
      const html=initialDocuments[url.pathname];
      if(compressAssets&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){
        res.setHeader('Content-Encoding','gzip');return res.end(require('node:zlib').gzipSync(html));
      }
      return res.end(html);
    }
    if (previewData && ext==='.html' && ['/', '/login', '/join'].includes(url.pathname)) {
      const {decoratePublicStartup}=require('../../server/middleware/publicStartupPreview');
      const html=decoratePublicStartup(fs.readFileSync(target,'utf8'),url.pathname,{headers:req.headers,hostname:'127.0.0.1',query:Object.fromEntries(url.searchParams)},
        {set:(key,value)=>res.setHeader(key,value)},previewData);
      if(compressAssets&&/\bgzip\b/.test(req.headers['accept-encoding']||'')){
        res.setHeader('Content-Encoding','gzip');
        return res.end(require('node:zlib').gzipSync(html));
      }
      return res.end(html);
    }
    if (compressAssets && ['.html', '.js', '.css', '.json', '.svg'].includes(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.setHeader('Content-Encoding', 'gzip');
      fs.createReadStream(target).pipe(require('node:zlib').createGzip()).pipe(res);
    } else fs.createReadStream(target).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    state,
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

function setWorkspaceAccess(fixture, businesses) {
  fixture.state.readHandlers['/api/me/access'] = () => ({
    accountId: String(fixture.state.user.id),
    access: {
      personal: ['customer'],
      organizations: businesses.map(business => ({
        type: 'business', id: String(business.id), name: business.business_name, role: business.role,
      })),
    },
    flags: { accessRequests: true, accessProjection: true },
  });
}

module.exports.setWorkspaceAccess = setWorkspaceAccess;

// Summarize the on-device job draft without creating its IndexedDB database:
// opening a missing database here would create version 1 with no object
// store and break the app's own draft store. indexedDB.databases() lets the
// poll wait until the app has created it.
async function readJobDraftSummary(page) {
  return page.evaluate(async () => {
    const mirror = Object.keys(localStorage)
      .filter((key) => key.startsWith('oxsteed:job-draft:'))
      .map((key) => {
        try {
          const record = JSON.parse(localStorage.getItem(key));
          return {
            title: record?.payload?.title ?? null,
            photoCount: record?.photoCount ?? null,
            savedAt: record?.savedAt ?? null,
          };
        } catch {
          return { title: null, photoCount: null, savedAt: null };
        }
      });
    let records = null;
    if (typeof indexedDB.databases === 'function') {
      const databases = await indexedDB.databases();
      if (!databases.some((db) => db.name === 'oxsteed-job-drafts'))
        return { mirror, records };
    }
    records = await new Promise((resolve) => {
      const request = indexedDB.open('oxsteed-job-drafts', 1);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('drafts')) {
          db.close();
          resolve([]);
          return;
        }
        const getAll = db.transaction('drafts').objectStore('drafts').getAll();
        getAll.onsuccess = () => {
          db.close();
          resolve(
            getAll.result.map((record) => ({
              title: record?.payload?.title ?? null,
              photoCount: record?.photoCount ?? null,
              files: Array.isArray(record?.files) ? record.files.length : null,
              savedAt: record?.savedAt ?? null,
            })),
          );
        };
        getAll.onerror = () => {
          db.close();
          resolve(null);
        };
      };
      request.onerror = () => resolve(null);
    });
    return { mirror, records };
  });
}

// Draft photo persistence is asynchronous (file bytes, then an IndexedDB
// transaction) and a reload's pagehide save supersedes an in-flight save,
// so a fixed sleep before reloading loses the photo whenever a loaded CI
// shard runs slower than the sleep. Wait for the committed record instead.
async function waitForJobDraft(page, { title, photos, timeoutMs = 20000 }) {
  const deadline = Date.now() + timeoutMs;
  let summary = null;
  while (Date.now() < deadline) {
    summary = await readJobDraftSummary(page).catch(() => null);
    if (
      summary?.records?.some(
        (record) =>
          record.title === title &&
          record.files === photos &&
          record.photoCount === photos,
      )
    )
      return summary;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `job draft not persisted within ${timeoutMs}ms ` +
      `(wanted title=${JSON.stringify(title)} photos=${photos}): ` +
      JSON.stringify(summary),
  );
}

module.exports.readJobDraftSummary = readJobDraftSummary;
module.exports.waitForJobDraft = waitForJobDraft;
