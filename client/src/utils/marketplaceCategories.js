// MK-06: marketplace category ids are stable filter values; their
// labels are localized. A category value with no known key is owner
// data and renders as stored, never invented.
export const MARKETPLACE_CATEGORY_IDS = [
  'tools',
  'safety',
  'hardware',
  'materials',
  'power',
  'hand-tools',
  'measuring',
  'fasteners',
  'paint',
  'lumber',
  'supplies',
  'equipment',
  'other',
];

const KNOWN = new Set(MARKETPLACE_CATEGORY_IDS);

export function marketplaceCategoryLabel(t, categoryId) {
  if (!categoryId) return '';
  const id = String(categoryId).trim().toLowerCase();
  if (!KNOWN.has(id)) return String(categoryId);
  return t(`marketplace.categories.${id}`);
}
