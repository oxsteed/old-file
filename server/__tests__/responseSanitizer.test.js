const { addAdditionalSecurityHeaders } = require('../middleware/responseSanitizer');

describe('additional security headers', () => {
  test('allows same-origin geolocation for Media while denying unrelated capabilities', () => {
    const headers = {};
    const response = {
      set(name, value) { headers[name] = value; },
      getHeader(name) { return headers[name]; },
    };
    const next = jest.fn();

    addAdditionalSecurityHeaders({ path: '/media', protocol: 'https' }, response, next);

    expect(headers['Permissions-Policy']).toBe('geolocation=(self), microphone=(), camera=(), payment=()');
    expect(next).toHaveBeenCalledTimes(1);
  });
});

test.each([['/messages', '(self)'], ['/dashboard', '(self)'], ['/api/messages', '()'], ['/uploads/example', '()'], ['/admin', '()']])(
  'limits camera and microphone access to application documents at %s', (path, devices) => {
    const response = { set: jest.fn() };
    addAdditionalSecurityHeaders({ path, method: 'GET', headers: { accept: 'text/html' } }, response, jest.fn());
    expect(response.set).toHaveBeenCalledWith('Permissions-Policy',
      `geolocation=(self), microphone=${devices}, camera=${devices}, payment=()`);
  },
);
