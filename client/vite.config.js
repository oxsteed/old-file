import { buildPublicStartup } from './scripts/buildPublicStartup.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { execSync } from 'child_process';
import { englishLocalePreloadScript } from './scripts/englishLocalePreload.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Resolve the actual hashed URLs at build time. A modulepreload prepares
// code without evaluating the module, starting effects or calling an API.
function publicStartupAssets() {
  let client, outDir;
  return {
    name:'oxsteed-static-public-startup',
    apply:'build',
    configResolved(config) {
      client=config.root; outDir=resolve(client,config.build.outDir);
    },
    async closeBundle() { await buildPublicStartup(client,outDir); },
  };
}

function pageAssets() {
  const pages = {
    SmartDashboard: 'dashboard', BusinessHubPage: 'businessWorkspace',
    MessagesPage: 'messages', HelperInboxPage: 'helperMessages',
    LogisticsHomePage: 'logistics', FoodHomePage: 'restaurants',
    DirectCatalogLanding: 'direct', CareersPage: 'careers', JobListPage: 'jobs',
    QRCodeGeneratorPage: 'qrGenerator', ClientManagementPage: 'clientManagement',
  };
  return {
    name: 'oxsteed-page-assets',
    apply: 'build',
    transformIndexHtml(_html, { bundle, filename }) {
      if (!filename.endsWith('index.html')) return [];
      const tags = [];
      const englishLocaleHrefs = [];
      const homepageLocaleHrefs = {};
      const homepageHrefs = [];
      const authLocaleHrefs = {};
      const routeStyles = {};
      const authRouteHrefs = { '/login': [], '/join': [] };
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        const id = chunk.facadeModuleId?.replaceAll('\\', '/') || '';
        const href = '/' + chunk.fileName;
        const route = /\/src\/pages\/HomePage\.[jt]sx?$/.test(id) ? '/'
          : /\/src\/pages\/Login\.[jt]sx?$/.test(id) ? '/login'
          : /\/src\/pages\/JoinPage\.[jt]sx?$/.test(id) ? '/join' : null;
        // Preload only the selected route's own CSS; it is still applied by
        // Vite when the real route imports, never on unrelated pages.
        if (route) routeStyles[route] = [...(chunk.viteMetadata?.importedCss || [])].map(file => '/' + file);
        // Only English bootstrap consumes the complete English shards.
        // A universal preload would negate non-English compact fallback.
        if (/\/locales\/generated\/en-\d+\.json$/.test(id)) englishLocaleHrefs.push(href);
        const homeLocale = id.match(/\/locales\/generated\/home-([a-z]+)\.json$/)?.[1];
        if (homeLocale) homepageLocaleHrefs[homeLocale] = href;
        const authLocale = id.match(/\/locales\/generated\/auth-([a-z]+)\.json$/)?.[1];
        if (authLocale) authLocaleHrefs[authLocale] = href;
        if (/\/src\/pages\/Login\.[jt]sx?$/.test(id)) authRouteHrefs['/login'].push(href);
        if (/\/src\/pages\/JoinPage\.[jt]sx?$/.test(id)) authRouteHrefs['/join'].push(href);
        // These route guards are real critical lazy dependencies. Prepare
        // their code in parallel; imports still evaluate only after normal
        // locale, launch visibility and identity gates.
        if (/\/src\/(?:components\/(?:HomepageLocaleGate|HiddenPageRouteGate)|i18n\/homepageLocaleLoader)\.[jt]sx?$/.test(id)) {
          Object.values(authRouteHrefs).forEach(list => list.push(href));
          homepageHrefs.push(href);
        }
        if (/\/src\/pages\/HomePage\.[jt]sx?$/.test(id)) homepageHrefs.push(href);
        const page = id.match(/\/src\/pages\/(?:food\/|logistics\/)?(\w+)\.[jt]sx?$/)?.[1];
        if (page && Object.hasOwn(pages, page)) {
          tags.push({ tag: 'meta', attrs: { name: 'oxs-route-' + pages[page], content: href } });
        }
      }
      // Post-interactive guest intent warming needs the actual target's
      // static dependency graph, not just its facade (Vite otherwise waits
      // to discover account styles/country data until the clicked import).
      const entryAssets=new Set();
      const visit=(file,files,css)=>{
        if(files.has(file))return;
        files.add(file);
        const chunk=bundle[file];
        if(chunk?.type!=='chunk')return;
        for(const name of chunk.viteMetadata?.importedCss||[])css.add(name);
        for(const child of chunk.imports||[])visit(child,files,css);
      };
      const entryCss=new Set();
      for(const chunk of Object.values(bundle))if(chunk.type==='chunk'&&chunk.isEntry&&chunk.facadeModuleId?.replaceAll('\\','/').endsWith('/index.html'))visit(chunk.fileName,entryAssets,entryCss);
      const publicAssets=Object.fromEntries(Object.entries({'/':homepageHrefs,...authRouteHrefs}).map(([route,js])=>{
        const files=new Set(),css=new Set();
        for(const href of js)visit(href.slice(1),files,css);
        return [route,{js:[...files].filter(file=>!entryAssets.has(file)).map(file=>'/'+file),css:[...css].filter(file=>!entryCss.has(file)).map(file=>'/'+file)}];
      }));
      tags.push({tag:'meta',attrs:{name:'oxs-public-route-assets',content:JSON.stringify(publicAssets)}});
      tags.push({tag:'meta',attrs:{name:'oxs-public-locale-assets',content:JSON.stringify({home:homepageLocaleHrefs,auth:authLocaleHrefs})}});
      if (englishLocaleHrefs.length) tags.push({ tag: 'script', attrs: {id:'oxs-startup-locale'}, children: englishLocalePreloadScript(englishLocaleHrefs, homepageLocaleHrefs, homepageHrefs, authLocaleHrefs, authRouteHrefs, routeStyles), injectTo: 'head-prepend' });
      return tags;
    },
  };
}

function largeChunkAudit() {
  const warningLimitBytes = 500 * 1024;

  return {
    name: 'oxsteed-large-chunk-audit',
    generateBundle(_options, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue;

        const isMapLibreVendor = output.name === 'maplibre-vendor';
        const size = Buffer.byteLength(output.code);

        // MapLibre ships as one prebuilt engine; it is route-lazy-loaded and
        // about 285 kB gzipped, so keep it as the sole documented exception.
        if (size > warningLimitBytes && !isMapLibreVendor) {
          this.warn(`Large chunk ${output.fileName}: ${(size / 1024).toFixed(1)} KiB minified (500 KiB target).`);
        }
      }
    },
  };
}

/**
 * One deterministic id per build for the service-worker URL. It must not be
 * derived from the DOM at runtime: Vite injects route-specific modulepreload
 * links, so a DOM fingerprint differs per landing route and tab and makes the
 * browser treat the same deployment as a new worker.
 */
export function resolveBuildId(env = process.env, readGitSha = gitHeadSha) {
  const configured = [env.VITE_APP_VERSION, env.VITE_SENTRY_RELEASE, env.SENTRY_RELEASE, env.COMMIT_SHA, env.SOURCE_COMMIT, env.GIT_SHA]
    .map((value) => String(value || '').trim())
    .find(Boolean);
  return configured || readGitSha() || '';
}

function gitHeadSha() {
  try {
    return execSync('git rev-parse HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

export default defineConfig(({ mode }) => {
  const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
  const sentryOrg = process.env.SENTRY_ORG;
  const sentryProject = process.env.SENTRY_PROJECT;
  const sentryUpload =
    mode === 'production' && sentryAuthToken && sentryOrg && sentryProject;

  return {
  define: {
    // Empty in dev/test without a release; the client then falls back to a
    // single constant (FALLBACK_RELEASE_ID), so main and admin always
    // register the same worker URL. Production resolves a real id from the
    // release env or git HEAD (see resolveBuildId).
    'import.meta.env.VITE_APP_BUILD_ID': JSON.stringify(mode === 'production' ? resolveBuildId() : ''),
  },
  plugins: [
    react(),
    pageAssets(),
    publicStartupAssets(),
    largeChunkAudit(),
    ...(sentryUpload
      ? [
          sentryVitePlugin({
            org: sentryOrg,
            project: sentryProject,
            authToken: sentryAuthToken,
            release: process.env.SENTRY_RELEASE || process.env.COMMIT_SHA || process.env.SOURCE_COMMIT || undefined,
          }),
        ]
      : []),
  ],

  // Catalogs are consumed through default exports. Avoid generating named
  // exports and a large Rollup AST for every key across all 20 languages.
  json: { namedExports: false, stringify: true },

  // Strip most console.* calls from the production bundle so internal paths
  // and API shapes aren't visible in browser DevTools.
  // console.error is intentionally kept - ErrorBoundary relies on it to
  // surface uncaught render errors, and it carries no sensitive internals.
  // esbuild must be a TOP-LEVEL key; build.esbuild is not recognised by Vite.
  esbuild: mode === 'production'
    ? {
        drop: ['debugger'],
        pure: ['console.log', 'console.warn', 'console.debug', 'console.info', 'console.trace'],
      }
    : {},

  server: {
    port: 3000,
    proxy: {
      '/api': {
        // Isolated Credit browser runs publish the API on a disposable port;
        // production builds do not use this dev-server proxy.
        target: process.env.VITE_DEV_API_PROXY_TARGET || 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },

  build: {
    outDir: 'dist',
    manifest: true,
    // MapLibre's prebuilt engine is the only bundle allowed above 500 KiB;
    // largeChunkAudit keeps the original target active for every other chunk.
    chunkSizeWarningLimit: 1100,
    sourcemap: sentryUpload ? 'hidden' : mode === 'production' ? false : true,
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        admin: resolve(__dirname, 'admin.html'),
      },
      output: {
        manualChunks(id) {
          if (id.replaceAll('\\', '/').includes('/node_modules/maplibre-gl/')) {
            return 'maplibre-vendor';
          }
        },
      },
    },
  },
};
});
