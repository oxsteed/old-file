/** Enter/Escape during an IME candidate selection belongs to the input
 * method, not the messenger. Safari and some WebViews report code 229
 * even when isComposing has already become false. */
export function isImeComposing(event) {
  return Boolean(event?.isComposing || event?.nativeEvent?.isComposing
    || event?.keyCode === 229 || event?.nativeEvent?.keyCode === 229);
}
