'use strict';

const {
  readAccessCookie,
  isCookieAuthOriginAllowed,
  resolveSocketAccessToken,
} = require('../utils/accessCookie');

describe('accessCookie helpers', () => {
  test('readAccessCookie returns null for malformed percent-encoding', () => {
    expect(readAccessCookie('oxsteed_access=%E0')).toBeNull();
    expect(readAccessCookie('session=abc; oxsteed_access=%ZZ')).toBeNull();
  });

  test('readAccessCookie decodes a valid access cookie', () => {
    const token = 'eyJ.test.token';
    expect(readAccessCookie(`oxsteed_access=${encodeURIComponent(token)}`)).toBe(token);
  });

  test('resolveSocketAccessToken rejects cookie auth from disallowed origins', () => {
    const socket = {
      handshake: {
        auth: {},
        headers: {
          cookie: 'oxsteed_access=abc123',
          origin: 'https://evil.example',
        },
      },
    };
    const result = resolveSocketAccessToken(socket, {
      allowedOrigins: ['https://oxsteed.com'],
    });
    expect(result.token).toBeNull();
    expect(result.rejected).toBe('origin_not_allowed');
  });

  test('resolveSocketAccessToken honours cookie from an allowed origin', () => {
    const socket = {
      handshake: {
        auth: {},
        headers: {
          cookie: 'oxsteed_access=allowed-token',
          origin: 'https://oxsteed.com',
        },
      },
    };
    const result = resolveSocketAccessToken(socket, {
      allowedOrigins: ['https://oxsteed.com'],
    });
    expect(result.token).toBe('allowed-token');
    expect(result.source).toBe('cookie');
  });

  test('isCookieAuthOriginAllowed allows missing Origin', () => {
    expect(isCookieAuthOriginAllowed(undefined, ['https://oxsteed.com'])).toBe(true);
  });
});

describe('cookie-origin posture follows production default',()=>{
  const savedEnv=process.env.NODE_ENV;
  afterEach(()=>{if(savedEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=savedEnv;});
  test.each([undefined,'','production'])('omitted/production NODE_ENV %s requires wired origins and rejects unlisted loopback',nodeEnv=>{
    if(nodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=nodeEnv;
    const allowed=['https://fixture.example.invalid'];
    expect(isCookieAuthOriginAllowed('http://localhost:3000',allowed)).toBe(false);
    expect(isCookieAuthOriginAllowed('http://localhost:3000',['http://localhost:3000'])).toBe(false);
    expect(isCookieAuthOriginAllowed('https://fixture.example.invalid',allowed)).toBe(true);
    expect(isCookieAuthOriginAllowed('https://fixture.example.invalid',undefined)).toBe(false);
    expect(isCookieAuthOriginAllowed(undefined,allowed)).toBe(true);
    // Explicit non-cookie session credential retains the existing behavior.
    expect(resolveSocketAccessToken({handshake:{auth:{token:'fixture.token'},headers:{origin:'http://localhost:3000'}}},{allowedOrigins:allowed}))
      .toEqual({token:'fixture.token',source:'auth'});
  });
  test.each(['development','test'])('explicit %s keeps loopback and fixture compatibility',nodeEnv=>{
    process.env.NODE_ENV=nodeEnv;
    expect(isCookieAuthOriginAllowed('http://localhost:3000',['https://fixture.example.invalid'])).toBe(true);
    expect(isCookieAuthOriginAllowed('https://fixture.example.invalid',undefined)).toBe(true);
  });
});
