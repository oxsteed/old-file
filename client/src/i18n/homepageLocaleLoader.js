// Kept outside the static entry graph: these route-only assets must not increase
// the baseline startup cost of other routes or the separate admin shell.
export async function loadHomepageLanguage(code, route) {
  const { default: resources } = await (route === 'auth' ? import(`../locales/generated/auth-${code}.json`) : import(`../locales/generated/home-${code}.json`));
  return {
    ...resources,
    translator: {}, credit: {}, attention: {}, statements: {},
    support: resources.translation.support || {}, adminQuoteRequests: {},
  };
}
