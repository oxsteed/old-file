import test from 'node:test';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { routePageReferences } from './growthRouteReferences.mjs';

const pages = source => routePageReferences(ts.createSourceFile('fixture.jsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JSX));

test('instrumentation follows lazy pages through a mode route component', () => {
  const refs = pages('<Route element={<Guarded>{isStatusHost ? <StatusPage /> : <ModeHomeRoute DiscoveryPage={HomePage} DashboardPage={SmartDashboard} LoadingState={Loading} />}</Guarded>} />');
  for (const page of ['StatusPage','HomePage','SmartDashboard','ModeHomeRoute']) assert.ok(refs.has(page), page);
  assert.equal(refs.has('isStatusHost'), false);
});

test('instrumentation ignores capitalized text and string attribute values', () => {
  const refs = pages('<Route element={<PublicPage title="PrivatePage">HiddenPage</PublicPage>} />');
  assert.ok(refs.has('PublicPage'));
  assert.equal(refs.has('PrivatePage'), false);
  assert.equal(refs.has('HiddenPage'), false);
});

import { lazyRoutePageImports } from './growthRouteReferences.mjs';

test('only selected route imports are seeded through a literal deferred registry', () => {
  const app = [
    "const PublicPage = lazyWithRetry(() => import('./pages/PublicPage'));",
    "const deferredDiscoveryRoute = name => () => import('./utils/deferredDiscoveryRoutes').then(module => module.routes[name]());",
    "const BlogPage = lazyWithRetry(deferredDiscoveryRoute('BlogPage'));",
    "const PrivatePage = lazyWithRetry(deferredDiscoveryRoute('PrivatePage'));",
  ].join('\n');
  const source = "// fixture\nexport const routes = Object.freeze({\n  BlogPage: () => import('../pages/BlogPage'),\n  PrivatePage: () => import('../pages/PrivatePage'),\n});\n";
  const selected = new Set(['PublicPage','BlogPage']);
  const read = name => { assert.equal(name,'./utils/deferredDiscoveryRoutes'); return source; };
  assert.deepEqual(lazyRoutePageImports(app,selected,read),[
    { importPath:'./pages/PublicPage' },
    { registry:'./utils/deferredDiscoveryRoutes',importPath:'../pages/BlogPage' },
  ]);
  assert.throws(()=>lazyRoutePageImports(app.replace("('BlogPage')","('PrivatePage')"),selected,read),/Invalid deferred route mapping/);
  assert.throws(()=>lazyRoutePageImports(app, selected, ()=>source.replace('BlogPage:', 'OtherPage:')),/Missing deferred route entry/);
  assert.throws(()=>lazyRoutePageImports(app, selected, ()=>source.replace('PrivatePage:', 'BlogPage:')),/Invalid deferred route entry/);
  assert.throws(()=>lazyRoutePageImports(app, selected, ()=>source.replace("import('../pages/BlogPage')","import(variable)")),/Invalid deferred route entry/);
  assert.throws(()=>lazyRoutePageImports(app.replace('module.routes[name]()','module.unknown[name]()'),selected,read),/Invalid deferred route mapping/);
});

test('selected logistics operator route resolves its literal admin page without admitting siblings or arbitrary admin imports', () => {
  const app = [
    "const deferredLogisticsRoute = name => () => import('./utils/deferredLogisticsRoutes').then(module => module.routes[name]());",
    "const WarehouseOpsDashboard = lazyWithRetry(deferredLogisticsRoute('WarehouseOpsDashboard'));",
    "const CustomsAdmin = lazyWithRetry(deferredLogisticsRoute('CustomsAdmin'));",
  ].join('\n');
  const source = "export const routes = Object.freeze({\n  WarehouseOpsDashboard: () => import('../admin/pages/logistics/WarehouseOpsDashboard'),\n  CustomsAdmin: () => import('../admin/pages/logistics/CustomsAdmin'),\n});\n";
  const selected = new Set(['WarehouseOpsDashboard']);
  assert.deepEqual(lazyRoutePageImports(app,selected,()=>source),[
    {registry:'./utils/deferredLogisticsRoutes',importPath:'../admin/pages/logistics/WarehouseOpsDashboard'},
  ]);
  assert.throws(()=>lazyRoutePageImports(app,selected,()=>source.replace('../admin/pages/logistics/CustomsAdmin','../admin/pages/super/CustomsAdmin')),/Invalid deferred route entry/);
  assert.throws(()=>lazyRoutePageImports(app.replaceAll('deferredLogistics','deferredDiscovery'),selected,()=>source),/Invalid deferred route entry/);
  assert.throws(()=>lazyRoutePageImports(app,selected,()=>source.replace('../admin/pages/logistics/CustomsAdmin','../admin/pages/logistics/../CustomsAdmin')),/Invalid deferred route entry/);
});
