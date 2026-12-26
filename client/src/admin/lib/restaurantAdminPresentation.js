export function restaurantCaseStatusLabel(t, value) {
  return value ? t(`adminRestaurantSupport.statusLabels.${value}`, { defaultValue: String(value).replace(/_/g, ' ') }) : '—';
}

export function restaurantOwnerLabel(t, value) {
  return value ? t(`adminRestaurantSupport.ownerLabels.${value}`, { defaultValue: String(value).replace(/_/g, ' ') }) : '—';
}

export function restaurantMediaStatusLabel(t, value) {
  return value ? t(`adminRestaurantMediaFlags.statusLabels.${value}`, { defaultValue: String(value).replace(/_/g, ' ') }) : '—';
}

export function restaurantCaseStatusTone(value) {
  if (['resolved', 'closed'].includes(value)) return 'ok';
  if (['escalated', 'reopened'].includes(value)) return 'error';
  if (String(value).startsWith('awaiting_') || ['investigating','resolution_offered'].includes(value)) return 'pending';
  return 'info';
}
