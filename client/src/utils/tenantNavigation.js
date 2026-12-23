// Tenant navigation identity (D-2780): a per-tenant destination carries
// the tenant's real identity as data, never as a translation key. The
// old model stuffed the raw business name into labelKey, so renderers
// either translated it by accident (account menu, palette: t(rawName)
// echoes the key) or replaced it with one generic label (footer strip:
// two businesses both read "Your business workspace"). Every surface
// reads the same fields: tenantName (verbatim, owner-set, never
// title-cased or hidden for looking test-like; these are private
// owner/member surfaces, so an unlisted business still shows its real
// name to its own people and nothing claims it is public) and
// tenantLogoUrl. labelKey always stays a real catalog key: the generic
// workspace or portal label, as context and as the fallback when a
// tenant has no name on record. Nothing is invented for a missing name.

export const normalizeTenantName = (name) =>
  String(name || '').trim().replace(/\s+/g, ' ') || null;

export const tenantNavInitial = (name) =>
  (Array.from(normalizeTenantName(name) || '')[0] || '').toUpperCase();

// Identity for one tenant scope from the access projection
// ({ name, logoUrl } organizations, { businessName, logoUrl }
// locations) or a switcher row ({ business_name, logo_url }).
export function tenantNavIdentity(scope, name) {
  const logo = scope?.logoUrl ?? scope?.logo_url;
  return {
    tenantName: normalizeTenantName(name ?? scope?.name ?? scope?.business_name ?? scope?.businessName),
    tenantLogoUrl: typeof logo === 'string' && logo.trim() ? logo.trim() : null,
  };
}

// Visible label: tenant name leads; a portal link keeps its context
// (labelParams) so one tenant's workspace and portal never duplicate.
// Unnamed tenants fall back to the translated generic label.
export function navItemDisplayLabel(item, t) {
  if (!item?.tenantName) return t(item.labelKey, item.labelParams);
  const base = item.labelParams ? t(item.labelKey, item.labelParams) : item.tenantName;
  return item.tenantDisambiguator ? `${base} (${item.tenantDisambiguator})` : base;
}

// Accessible name: tenant name plus translated context.
export function navItemAccessibleLabel(item, t) {
  if (!item?.tenantName || !item.workspace) return navItemDisplayLabel(item, t);
  const named = t('nav.businessWorkspaceNamed', { name: item.tenantName });
  return item.tenantDisambiguator ? `${named} (${item.tenantDisambiguator})` : named;
}

// Same-named tenants are real (two locations, a re-registered
// business). Only then does the stable scope id join the label, so
// the two controls stay distinguishable without inventing a name.
export function annotateTenantDuplicates(items) {
  const counts = {};
  const key = (item) => `${item.labelKey}:${item.tenantName.toLowerCase()}`;
  for (const item of items || []) {
    if (item?.tenantName) counts[key(item)] = (counts[key(item)] || 0) + 1;
  }
  for (const item of items || []) {
    if (item?.tenantName && item.scopeId != null && counts[key(item)] > 1) {
      item.tenantDisambiguator = String(item.scopeId);
    }
  }
  return items;
}
