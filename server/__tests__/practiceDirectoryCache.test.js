'use strict';

const { directoryCacheKey, sendDirectoryResponse } = require('../controllers/helpersController');

describe('practice directory isolation', () => {
  test('keeps in-memory and Redis directory entries separate by practice world', () => {
    const request = {
      query: { page: '1', sort: 'best_match' },
      headers: { 'accept-language': 'en' },
      practiceWorldId: '89abcdef-0123-4567-89ab-cdef01234567',
    };
    const first = directoryCacheKey(request);
    expect(directoryCacheKey({ ...request, practiceWorldId: 'fedcba98-7654-4321-89ab-cdef01234567' }))
      .not.toBe(first);
    expect(directoryCacheKey({ ...request, practiceWorldId: null })).not.toBe(first);
  });

  test('prevents browser and reverse-proxy caching of practice directory responses', () => {
    const previousMode = process.env.OXSTEED_APP_MODE;
    process.env.OXSTEED_APP_MODE = 'practice';
    const res = {
      set: jest.fn(),
      vary: jest.fn().mockReturnThis(),
      json: jest.fn((payload) => payload),
    };
    try {
      expect(sendDirectoryResponse(res, { helpers: [] })).toEqual({ helpers: [] });
      expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    } finally {
      if (previousMode == null) delete process.env.OXSTEED_APP_MODE;
      else process.env.OXSTEED_APP_MODE = previousMode;
    }
  });
});
