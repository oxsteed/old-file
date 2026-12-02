'use strict';

// Dec 1 audit batch (B2, D-1133): the Careers openings title/business
// search escapes LIKE wildcards.
const { mockQuery, resetMocks } = require('./setup');

const adminController = require('../controllers/careers/adminController');

function responseDouble() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

test('listOpenings escapes the title/business search term', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  const res = responseDouble();
  await adminController.listOpenings(
    { query: { q: '100%_x' }, user: { id: 'a1' } },
    res,
    jest.fn(),
  );
  const call = mockQuery.mock.calls.find(([sql]) =>
    String(sql).includes('FROM career_openings o'));
  expect(call).toBeDefined();
  expect(call[0]).toContain("ESCAPE '\\'");
  expect(call[1][0]).toBe('%100\\%\\_x%');
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ openings: [] }));
});
