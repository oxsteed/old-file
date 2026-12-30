const DEFAULT_AUTH_RETURN_PATH = '/dashboard';

function isSafeLocalPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return false;
  try { return new URL(value, 'https://return.invalid').origin === 'https://return.invalid'; } catch { return false; }
}

export function resolveAuthReturnPath(from, fallback = DEFAULT_AUTH_RETURN_PATH) {
  if (isSafeLocalPath(from)) return from;

  if (from && typeof from === 'object' && isSafeLocalPath(from.pathname)) {
    const search = typeof from.search === 'string' ? from.search : '';
    const hash = typeof from.hash === 'string' ? from.hash : '';
    const candidate = `${from.pathname}${search}${hash}`;
    if (isSafeLocalPath(candidate)) return candidate;
  }

  return isSafeLocalPath(fallback) ? fallback : DEFAULT_AUTH_RETURN_PATH;
}

export { DEFAULT_AUTH_RETURN_PATH };
