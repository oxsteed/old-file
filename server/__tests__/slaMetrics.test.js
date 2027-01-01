'use strict';

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/slaMetricsController');

const USER_ID = '00000000-0000-4000-8000-000000000994';

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

function requestFor(role = 'support_agent') {
  return {
    params: { businessId: '42', conversationId: 'conversation-7' },
    query: { days: '9999', hours: '9999' },
    user: { id: USER_ID, role },
  };
}

beforeEach(() => resetMocks());

describe('SLA metrics business boundaries', () => {
  test('blocks an unrelated support agent from reading SLA data', async () => {
    const req = requestFor();
    const res = response();

    await controller.getSLADashboard(req, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockQuery.mock.calls.some(([sql]) => /FROM support_conversations/.test(sql))).toBe(false);
  });

  test('bounds reporting windows for authorized reads', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ total_conversations: '1' }] });
    const req = requestFor('super_admin');
    const res = response();

    await controller.getSLADashboard(req, res);

    expect(res.json).toHaveBeenCalledWith({ success: true, data: { total_conversations: '1' } });
    expect(mockQuery.mock.calls[0][1]).toEqual(['42', 365]);
  });


  test('upcoming breach read has an exact business scope and only future incomplete obligations', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'one', hours_to_first_response_breach:null, hours_to_resolution_breach:'1' }] });
    const req=requestFor('super_admin'),res=response();
    await controller.getUpcomingBreaches(req,res);
    const [sql,params]=mockQuery.mock.calls[0];
    expect(params).toEqual(['42',168]);
    expect(sql).toMatch(/sc.first_response_at IS NULL[\s\S]*?sc.sla_first_response_target AT TIME ZONE 'UTC' > CURRENT_TIMESTAMP/);
    expect(sql).toMatch(/sc.resolved_at IS NULL[\s\S]*?sc.sla_resolution_target AT TIME ZONE 'UTC' > CURRENT_TIMESTAMP/);
    expect(sql).toContain('sc.business_id = $1');
    expect(sql).toContain('WHERE sc.response_due IS NOT NULL OR sc.resolution_due IS NOT NULL');
    expect(res.json).toHaveBeenCalledWith({success:true,data:[{id:'one',hours_to_first_response_breach:null,hours_to_resolution_breach:'1'}]});
  });
  test('upcoming breach read denies unrelated staff without querying rows', async()=>{
    const req=requestFor(),res=response();
    await controller.getUpcomingBreaches(req,res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockQuery.mock.calls.some(([sql])=>/FROM support_conversations/.test(sql))).toBe(false);
  });
  test('does not update a conversation outside the requested business', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const req = requestFor('super_admin');
    const res = response();

    await controller.updateSLAStatus(req, res);

    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE support_conversations/.test(sql))).toBe(false);
  });
  test('manual SLA calculation never overwrites delivery acknowledgement flags', async ()=>{
    mockQuery.mockResolvedValueOnce({rows:[{id:'conversation-7',business_id:42,
      status:'open',first_response_outcome:'pending',resolution_outcome:'violated'}]});
    const req=requestFor('super_admin'),res=response();
    await controller.updateSLAStatus(req,res);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls[0][1]).toEqual(['conversation-7','42']);
    expect(mockQuery.mock.calls[0][0]).not.toMatch(/UPDATE support_conversations/);
    expect(res.json).toHaveBeenCalledWith({success:true,data:expect.objectContaining({
      first_response_outcome:'pending',resolution_outcome:'violated',
      sla_first_response_breached:null,sla_resolution_breached:true,
    })});
  });

});
