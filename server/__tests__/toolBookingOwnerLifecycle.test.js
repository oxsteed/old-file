'use strict';

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/toolBookingsController');

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

beforeEach(() => resetMocks());

describe('tool booking owner lifecycle', () => {
  test('does not book a tool whose owner is inactive or soft-deleted', async () => {
    // G11-A14 (D-626): createBooking now loads the renter first, so the
    // owner gate lives in the SECOND query (the tool join). The renter
    // must pass first (verified, active, not deleted); then an
    // inactive/soft-deleted owner makes the join return no row.
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'renter-1', email_verified: true, is_active: true, deleted_at: null }] })
      .mockResolvedValueOnce({ rows: [] });
    const next = jest.fn();

    await controller.createBooking(
      {
        user: { id: 'renter-1' },
        body: {
          toolId: 'tool-1',
          startDate: '2099-12-01',
          endDate: '2099-12-03',
          renterAgreementAccepted: true,
        },
      },
      response(),
      next,
    );

    expect(mockQuery.mock.calls[0][0]).toContain('FROM users WHERE id = $1');
    expect(mockQuery.mock.calls[1][0]).toContain('owner.deleted_at IS NULL');
    expect(mockQuery.mock.calls[1][0]).toContain('owner.is_active = TRUE');
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'not_found' }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO tool_rentals_bookings/.test(sql))).toBe(false);
  });
});

describe('return reschedule revision guards (TR31–TR34)', () => {
  const proposalId = 'd62e39e4-3ca1-4e26-8063-97c20a3a9aea';
  const date = days => new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  const booking = () => ({
    id: '123', tool_id:'tool-1', owner_id:'owner-1', customer_id:'renter-1',
    status:'payment_confirmed', start_date:date(1), end_date:date(3),
    return_reschedule_status:'proposed', return_reschedule_proposal_id:proposalId,
    return_reschedule_proposed_end_date:date(5), return_reschedule_proposed_time:'15:00:00',
  });
  const req = (user, body) => ({ params:{bookingId:'123'}, user:{id:user}, body });
  test('competing proposals issue a guarded write and losing update returns conflict', async () => {
    mockQuery
      .mockResolvedValueOnce({rows:[{...booking(),return_reschedule_status:'none'}]})
      .mockResolvedValueOnce({rows:[{return_window_start:'08:00:00',return_window_end:'16:00:00'}]})
      .mockResolvedValueOnce({rows:[]})
      .mockResolvedValueOnce({rows:[]});
    const next=jest.fn(), res=response();
    await controller.proposeReturnReschedule(req('renter-1',{proposedEndDate:date(5),proposedTime:'15:00'}),res,next);
    const [sql, params]=mockQuery.mock.calls.at(-1);
    expect(sql).toContain("AND status = 'payment_confirmed'");
    expect(sql).toContain("return_reschedule_status IS DISTINCT FROM 'proposed'");
    expect(params[4]).toMatch(/^[0-9a-f-]{36}$/);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'state_conflict'}));
    expect(res.json).not.toHaveBeenCalled();
  });
  test.each(['approveReturnReschedule','declineReturnReschedule'])('old revision cannot %s', async name => {
    mockQuery.mockResolvedValueOnce({rows:[booking()]});
    if (name === 'approveReturnReschedule') {
      mockQuery.mockResolvedValueOnce({rows:[]}) // BEGIN
        .mockResolvedValueOnce({rows:[]}) // tool advisory lock
        .mockResolvedValueOnce({rows:[booking()]}) // owner-scoped locked read
        .mockResolvedValueOnce({rows:[]}); // ROLLBACK
    }
    const next=jest.fn();
    await controller[name](req('owner-1',{proposalId:'old',reason:'fixture'}), response(),next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'return_proposal_changed'}));
    expect(mockQuery).toHaveBeenCalledTimes(name === 'approveReturnReschedule' ? 5 : 1);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('UPDATE tool_rentals_bookings'))).toBe(false);
    if (name === 'approveReturnReschedule') {
      expect(mockQuery.mock.calls[2][0]).toContain('pg_advisory_xact_lock');
      expect(mockQuery.mock.calls[3][0]).toContain('FOR UPDATE');
      expect(mockQuery.mock.calls[4][0]).toBe('ROLLBACK');
    }
  });
  test('approval rechecks live state, exact proposal and time window in the write', async () => {
    mockQuery.mockResolvedValueOnce({rows:[booking()]}) // preflight
      .mockResolvedValueOnce({rows:[]}) // BEGIN
      .mockResolvedValueOnce({rows:[]}) // advisory lock
      .mockResolvedValueOnce({rows:[booking()]}) // locked owner booking
      .mockResolvedValueOnce({rows:[]}) // maintenance overlap
      .mockResolvedValueOnce({rows:[{overlap_count:'0'}]})
      .mockResolvedValueOnce({rows:[]}) // guarded update loses
      .mockResolvedValueOnce({rows:[]}); // ROLLBACK
    const next=jest.fn();
    await controller.approveReturnReschedule(req('owner-1',{proposalId}),response(),next);
    const [sql,params]=mockQuery.mock.calls.find(([q])=>q.includes('UPDATE tool_rentals_bookings b'));
    expect(mockQuery.mock.calls[2][0]).toContain('pg_advisory_xact_lock');
    expect(mockQuery.mock.calls[3][0]).toContain('FOR UPDATE');
    expect(mockQuery.mock.calls.at(-1)[0]).toBe('ROLLBACK');
    expect(sql).toContain("b.status = 'payment_confirmed'");
    expect(sql).toContain("b.return_reschedule_proposal_id = $2");
    expect(sql).toContain('FOR SHARE');
    expect(sql).toContain('BETWEEN t.return_window_start AND t.return_window_end');
    expect(params[1]).toBe(proposalId);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'return_proposal_changed'}));
  });
  test('decline guards against return or replacement after the read', async () => {
    mockQuery.mockResolvedValueOnce({rows:[booking()]}).mockResolvedValueOnce({rows:[]});
    const next=jest.fn();
    await controller.declineReturnReschedule(req('owner-1',{proposalId,reason:'fixture'}),response(),next);
    const [sql,params]=mockQuery.mock.calls.at(-1);
    expect(sql).toContain("AND status = 'payment_confirmed'");
    expect(sql).toContain("return_reschedule_proposal_id = $3");
    expect(params[2]).toBe(proposalId);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'state_conflict'}));
  });
});
