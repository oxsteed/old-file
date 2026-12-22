// D-2474: one prerequisite truth for password and passkey sign-in, and a
// Unicode signature name rule shared with the server copy. Names in any
// script (Arabic, Haitian Creole, accented Latin, CJK) are accepted;
// digits and symbols are not a signature.
export const LOGIN_NAME_WORD = /^[\p{L}\p{M}][\p{L}\p{M}'’-]*$/u;

export function isValidSignatureName(name) {
  const trimmed = String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ');
  const words = trimmed.split(' ').filter(Boolean);
  return [...trimmed].length >= 5 && words.length >= 2 && words.every((w) => LOGIN_NAME_WORD.test(w));
}

export function loginPrerequisites({ email, termsAgreed, signatureName, password = null, requirePassword = false }) {
  const missing = [];
  if (!String(email || '').trim()) missing.push('email');
  if (requirePassword && !password) missing.push('password');
  if (!termsAgreed) missing.push('terms');
  if (!isValidSignatureName(signatureName)) missing.push('signature');
  return { ok: missing.length === 0, missing };
}
