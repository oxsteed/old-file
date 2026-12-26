// Fixture stub for react-i18next (workList.browser-check.cjs only).
const labels = {
  'workList.empty': 'Nothing here yet.',
  'workList.each': 'each',
  'workList.increase': 'Increase quantity',
  'workList.decrease': 'Decrease quantity',
  'workList.remove': 'Remove',
  'workList.undo': 'Undo',
  'workList.summary': 'Summary',
  'workList.unknown': 'Not known yet',
};
export function useTranslation() {
  return { t: (key) => labels[key] || key, i18n: { language: 'en' } };
}
export default { useTranslation };
