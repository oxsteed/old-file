'use strict';

const { mockQuery, resetMocks } = require('./setup');
const shifts = require('../controllers/agentShiftsController');

const shiftId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const breakId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const req = { params: { businessId: '42', agentId: 'a' }, user: { id: 'u' }, body: {} };
const agent = { id: 'a', business_id: 42, user_id: 'u' };
const shift = { id: shiftId, break_id: breakId, actual_clock_in: '2026-12-29T23:45:00Z' };
function setup(active, available = true) {
  mockQuery.mockResolvedValueOnce({ rows: [agent] })
    .mockResolvedValueOnce({ rows: [{ id: 'a', is_available: available, local_date: '2026-12-29' }] })
    .mockResolvedValueOnce({ rows: active ? [active] : [] });
}
const invoke = async (handler) => {
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  await handler({ ...req, body: handler === shifts.clockOut || handler === shifts.endBreak ? { shiftId, breakId } : {} }, res);
  return res;
};
beforeEach(resetMocks);

test('clock-in retry locks the agent before looking across date boundaries', async () => {
  setup(shift);
  const res = await invoke(shifts.clockIn);
  expect(res.json).toHaveBeenCalledWith({ success: true, data: shift });
  expect(mockQuery.mock.calls[1][0]).toContain('FOR UPDATE OF sa');
  expect(mockQuery.mock.calls[2][0]).toContain('actual_clock_out IS NULL');
  expect(mockQuery.mock.calls[2][0]).not.toContain('shift_date =');
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

test('clock-in reconciles interrupted availability without inserting another punch', async () => {
  setup(shift, false);
  mockQuery.mockResolvedValue({ rows: [] });
  await invoke(shifts.clockIn);
  expect(mockQuery.mock.calls[3][0]).toContain('UPDATE support_agents');
  expect(mockQuery.mock.calls[3][1]).toEqual(['a', true]);
  expect(mockQuery.mock.calls[4][0]).toContain('agent_availability_log');
});

test('clock-in after finished shift schedules a new punch on the business local date', async () => {
  setup(null);
  mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [shift] })
    .mockResolvedValue({ rows: [] });
  const res = await invoke(shifts.clockIn);
  expect(mockQuery.mock.calls[3][0]).toContain('actual_clock_in IS NULL');
  expect(mockQuery.mock.calls[4][0]).toContain('INSERT INTO agent_shifts');
  expect(mockQuery.mock.calls[4][1]).toEqual(['a', 42, '2026-12-29']);
  expect(res.json).toHaveBeenCalledWith({ success: true, data: shift });
});

test('clock-out retry returns the original time and does not write history again', async () => {
  setup(null, false);
  const completed = { ...shift, actual_clock_out: '2026-12-30T01:45:00Z', total_worked_minutes: 120 };
  mockQuery.mockResolvedValueOnce({ rows: [completed] });
  const res = await invoke(shifts.clockOut);
  expect(res.json).toHaveBeenCalledWith({ success: true, data: completed });
  expect(mockQuery).toHaveBeenCalledTimes(4);
});

test('cross-midnight clock-out also deducts open breaks and sets offline', async () => {
  setup({ ...shift, break_start: '2026-12-30T01:30:00Z' }, false);
  mockQuery.mockResolvedValueOnce({ rows: [{ ...shift, total_worked_minutes: 105 }] }).mockResolvedValue({ rows: [] });
  await invoke(shifts.clockOut);
  const sql = mockQuery.mock.calls[3][0];
  expect(sql).toContain('actual_clock_out IS NULL RETURNING');
  expect(sql).toContain('break_start IS NOT NULL AND break_end IS NULL');
  expect(sql).toContain('total_worked_minutes');
  expect(mockQuery.mock.calls[4][1]).toEqual(['a', false]);
});

test('ending an already completed break is idempotent and another break clears its old end', async () => {
  const ended = { ...shift, break_start: '2026-12-30T00:00:00Z', break_end: '2026-12-30T00:15:00Z' };
  setup(ended);
  const res = await invoke(shifts.endBreak);
  expect(res.json).toHaveBeenCalledWith({ success: true, data: ended });
  expect(mockQuery).toHaveBeenCalledTimes(3);
  resetMocks();
  setup(ended);
  mockQuery.mockResolvedValueOnce({ rows: [shift] }).mockResolvedValue({ rows: [] });
  await invoke(shifts.startBreak);
  expect(mockQuery.mock.calls[3][0]).toContain('break_end = NULL');
  expect(mockQuery.mock.calls[4][1]).toEqual(['a', false]);
});
