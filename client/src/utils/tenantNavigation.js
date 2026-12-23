// Tenant navigation identity (D-2780): a per-tenant destination carries
// the tenant's real identity as data, never as a translation key. The
// old model stuffed the raw business name into labelKey, so renderers
// either translated it by accident (account menu, palette: t(rawName)
// echoes the key) or replaced it with one generic label (footer strip:
// two businesses both read "Your business workspace" and were
// indistinguishable). Every surface now reads the same fields:
// tenantName (verbatim, owner-set, never title-cased or hidden for
// looking test-like; these are private owner/member surfaces, so an
// unlisted business still shows its real name to its own people and
// nothing here claims it is public), tenantLogoUrl, tenantInitial.
// labelKey always stays a real catalog key: the generic workspace or
// portal label, used as context and as the fallback when a tenant has
// no name on record. Nothing is invented for a missing name.

export function normalizeTenantName(name) {
  const trimmed = String(name || '').trim().replace(/\s+/g, ' ');
  return trimmed || null;
}

export function tenantNavInitial(name) {
  const normalized = normalizeTenantName(name);
  if (!normalized) return '';
  return (Array.from(normalized)[0] || '').toUpperCase();
}

// Identity fields for one tenant scope from the access projection
// ({ id, name, logoUrl } organizations, { businessName, logoUrl }
// locations) or a switcher row ({ business_name, logo_url }).
export function tenantNavIdentity(scope, { id = null, name = null, logoUrl = null } = {}) {
  const tenantName = normalizeTenantName(name ?? scope?.name ?? scope?.business_name ?? scope?.businessName);
  const rawLogo = logoUrl ?? scope?.logoUrl ?? scope?.logo_url ?? null;
  const tenantLogoUrl = typeof rawLogo === 'string' && rawLogo.trim() ? rawLogo.trim() : null;
  return {
    tenantId: id ?? scope?.id ?? scope?.business_id ?? null,
    tenantName,
    tenantLogoUrl,
    tenantInitial: tenantNavInitial(tenantName),
  };
}

// Visible label: the tenant's own name leads (tenant identity
// contract); a portal link keeps its context so the same tenant's
// workspace and portal never read as duplicates. Unnamed tenants fall
// back to the translated generic label, once per surface (callers
// dedupe by navItemLabelIdentity).
export function navItemDisplayLabel(item, t) {
  if (!item) return '';
  if (item.tenantName) {
    const base = item.labelParams
      ? t(item.labelKey, item.labelParams)
      : item.tenantName;
    return item.tenantDisambiguator ? `${base} (${item.tenantDisambiguator})` : base;
  }
  return t(item.labelKey, item.labelParams || undefined);
}

// Accessible name: tenant name plus translated context, so a screen
// reader hears which workspace, not just a bare business name.
export function navItemAccessibleLabel(item, t) {
  if (!item?.tenantName) return navItemDisplayLabel(item, t);
  if (item.workspace) {
    const named = t('nav.businessWorkspaceNamed', { name: item.tenantName });
    return item.tenantDisambiguator ? `${named} (${item.tenantDisambiguator})` : named;
  }
  return navItemDisplayLabel(item, t);
}

// One home per control, per surface: two links with the same visible
// label are duplicates even when destinations differ (the footer bug).
// Tenant links key on name plus context; generic links on their key.
export function navItemLabelIdentity(item) {
  if (!item) return '';
  if (item.tenantName) {
    return `tenant:${item.labelKey}:${item.tenantName.toLowerCase()}:${item.tenantDisambiguator || ''}`;
  }
  return `key:${item.labelKey}`;
}

// Same-named tenants are real (two locations, a re-registered
// business). Only then does the stable tenant id join the label, so
// the two controls stay distinguishable without inventing a name.
export function annotateTenantDuplicates(items) {
  const counts = new Map();
  for (const item of items || []) {
    if (!item?.tenantName) continue;
    const key = `${item.labelKey}:${item.tenantName.toLowerCase()}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const item of items || []) {
    if (!item?.tenantName) continue;
    const key = `${item.labelKey}:${item.tenantName.toLowerCase()}`;
    if (counts.get(key) > 1 && item.tenantId != null) {
      item.tenantDisambiguator = String(item.tenantId);
    }
  }
  return items;
}
