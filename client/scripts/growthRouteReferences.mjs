import ts from 'typescript';

// Capitalized references include both JSX tags and lazy pages supplied as
// component props. The caller resolves them against actual lazy imports.
export function routePageReferences(element) {
  const references = new Set();
  const collect = node => {
    if (ts.isIdentifier(node) && /^[A-Z]/.test(node.text)) references.add(node.text);
    ts.forEachChild(node, collect);
  };
  collect(element);
  return references;
}

// Match only the pure, literal deferred-route registry contract. Seed the
// selected page, never the registry module: traversing the entire registry
// would silently widen the analytics allowlist to unrelated private routes.
export function lazyRoutePageImports(appText, components, readRegistry) {
  const direct = [...appText.matchAll(/const (\w+) = lazyWithRetry\(\(\) => import\('([^']+)'\)/g)];
  const result = direct.filter(match => components.has(match[1])).map(match => ({ importPath: match[2] }));
  const factories = new Map();
  for (const [, factory, file] of appText.matchAll(/^const (deferred\w+Route) = name => \(\) => import\('(\.\/utils\/deferred\w+Routes)'\)\.then\(module => module\.routes\[name\]\(\)\);$/gm)) {
    if (factories.has(factory)) throw new Error('Duplicate deferred route factory: '+factory);
    factories.set(factory, file);
  }
  const registries = new Map();
  for (const [, component, factory, key] of appText.matchAll(/^const (\w+) = lazyWithRetry\((deferred\w+Route)\('(\w+)'\)\);$/gm)) {
    if (!components.has(component)) continue;
    const registry = factories.get(factory);
    if (!registry || key !== component) throw new Error('Invalid deferred route mapping: '+component);
    if (!registries.has(registry)) {
      const text = readRegistry(registry);
      // The registry may contain leading comments, but every executable
      // member must be an identifier and a literal relative page import.
      // The logistics operator routes intentionally resolve a few existing
      // admin logistics screens; accept only that exact scoped directory.
      const body = /^(?:\/\/[^\n]*\n)*export const routes = Object\.freeze\(\{\n([\s\S]*)\n\}\);\n?$/.exec(text)?.[1];
      if (body == null) throw new Error('Invalid deferred route registry: '+registry);
      const entries = new Map();
      for (const line of body.split('\n')) {
        const entry = /^  (\w+): \(\) => import\('(\.\.\/(?:pages\/[\w/]+|admin\/pages\/logistics\/[\w]+))'\),$/.exec(line);
        if (!entry || entries.has(entry[1]) || (entry[2].startsWith('../admin/') && registry !== './utils/deferredLogisticsRoutes')) throw new Error('Invalid deferred route entry: '+registry);
        entries.set(entry[1], entry[2]);
      }
      registries.set(registry, entries);
    }
    const importPath = registries.get(registry).get(key);
    if (!importPath) throw new Error('Missing deferred route entry: '+component);
    result.push({ registry, importPath });
  }
  return result;
}
