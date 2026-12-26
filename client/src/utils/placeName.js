// Display casing for place names (approved footer mockup, 2026-12-22):
// stored profile and reverse-geocode values can arrive lowercase
// ("springfield"), and the footer must read "Springfield, Ohio". Only
// all-lowercase or all-uppercase words are recased, so a name that
// already carries deliberate casing (McAllen, Port-au-Prince segments,
// mixed-case spellings) passes through untouched.
export function displayPlaceName(value) {
  return (typeof value === 'string' ? value.trim() : '').replace(/[^\s-]+/g, (word) => {
    if (word !== word.toLowerCase() && word !== word.toUpperCase()) return word;
    const lower = word.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}
