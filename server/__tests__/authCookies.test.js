'use strict';

const {
  setSessionCookies,
  setAccessTokenCookie,
  ACCESS_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} = require('../utils/authCookies');

function mockRes() {
  const cookies = [];
  return {
    cookies,
    cookie(name, value, opts) {
      cookies.push({ name, value, opts });
    },
  };
}

describe('authCookies session issuance', () => {
  test('setSessionCookies sets access and refresh cookies', () => {
    const res = mockRes();
    setSessionCookies(res, {
      accessToken: 'access.jwt',
      refreshToken: 'refresh.jwt',
    }, { rememberMe: true });
    expect(res.cookies).toHaveLength(2);
    expect(res.cookies.map((c) => c.name)).toEqual([ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME]);
    expect(res.cookies[0].opts.httpOnly).toBe(true);
    expect(res.cookies[1].opts.httpOnly).toBe(true);
  });

  test('setAccessTokenCookie sets only the access cookie', () => {
    const res = mockRes();
    setAccessTokenCookie(res, 'only-access');
    expect(res.cookies).toHaveLength(1);
    expect(res.cookies[0].name).toBe(ACCESS_COOKIE_NAME);
    expect(res.cookies[0].value).toBe('only-access');
  });
});

describe('session cookie posture matches API production default',()=>{
  const originalEnv=process.env.NODE_ENV,originalSecure=process.env.COOKIE_SECURE;
  afterEach(()=>{
    if(originalEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=originalEnv;
    if(originalSecure===undefined)delete process.env.COOKIE_SECURE;else process.env.COOKIE_SECURE=originalSecure;
  });
  test.each([undefined,'','production'])('omitted or production NODE_ENV %s requires Secure even with override false',nodeEnv=>{
    if(nodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=nodeEnv;
    process.env.COOKIE_SECURE='false';
    const result=mockRes();
    setSessionCookies(result,{accessToken:'fixture.access',refreshToken:'fixture.refresh'});
    expect(result.cookies).toHaveLength(2);
    for(const cookie of result.cookies)expect(cookie.opts).toMatchObject({secure:true,httpOnly:true,path:'/'});
    const res={clearCookie:jest.fn()};
    require('../utils/authCookies').clearRefreshTokenCookie(res);
    expect(res.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME,expect.objectContaining({secure:true,httpOnly:true,path:'/'}));
  });
  test.each(['development','test'])('explicit %s retains localhost compatibility and Secure override',nodeEnv=>{
    process.env.NODE_ENV=nodeEnv;delete process.env.COOKIE_SECURE;
    let res=mockRes();setSessionCookies(res,{accessToken:'fixture.access',refreshToken:'fixture.refresh'});
    expect(res.cookies.every(c=>c.opts.secure===false)).toBe(true);
    process.env.COOKIE_SECURE='true';res=mockRes();setSessionCookies(res,{accessToken:'fixture.access',refreshToken:'fixture.refresh'});
    expect(res.cookies.every(c=>c.opts.secure===true)).toBe(true);
  });
});
