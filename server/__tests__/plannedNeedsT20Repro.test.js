'use strict';

/**
 * Reproduction tests for audit findings T20-F01 and T20-F02.
 *
 * T20-F01: cancelAutopublish moved activating_soon back to planned but did not
 * set is_paused, so the scheduler re-promoted the need on the next run. The
 * admin's "don't auto-publish" intent was not durable.
 *
 * T20-F02: the scheduler selected publish candidates, then in the per-row
 * transaction re-checked only published_job_id under FOR UPDATE. A need
 * cancelled (or paused) after candidate selection but before the lock was
 * still published. The fix revalidates status + pause under the lock.
 */

const { mockQuery, resetMocks } = require('./setup');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

function makeRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe('T20-F01: cancelAutopublish establishes a durable pause', () => {
  test('cancelling auto-publish sets is_paused', async () => {
    const moderation = require('../controllers/businessModerationController');
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'n1', title: 'Fix sink', status: 'activating_soon' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'n1' }] })   // UPDATE ... RETURNING id
      .mockResolvedValueOnce({ rows: [] });              // logAdminAction insert

    const res = makeRes();
    await moderation.cancelAutopublish(
      { params: { id: 'n1' }, body: { reason: 'customer asked' }, user: { id: 9 } },
      res
    );

    const updateCall = mockQuery.mock.calls.find(c => c[0].includes('UPDATE planned_needs'));
    expect(updateCall).toBeDefined();
    expect(updateCall[0]).toMatch(/is_paused\s*=\s*TRUE/i);
    expect(updateCall[0]).toMatch(/status\s*=\s*'planned'/i);
  });
});

describe('T20-F02: scheduler revalidates eligibility under lock', () => {
  // The scheduler module exposes tryPublishPlannedNeed for testing.
  const { tryPublishPlannedNeed } = require('../jobs/plannedNeedsScheduler');

  test('a need cancelled after selection is not published', async () => {
    // FOR UPDATE re-read sees status='cancelled' (admin cancelled between
    // candidate selection and the row lock).
    mockQuery
      .mockResolvedValueOnce({ rows: [] })  // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: 'n2', published_job_id: null, status: 'cancelled', is_paused: false }],
      });

    const result = await tryPublishPlannedNeed({
      id: 'n2', user_id: 'u1', title: 'Mow lawn', category: 'other',
      estimated_cost: 50, due_date: '2026-10-10', preferred_helper_id: null,
    });

    expect(result.published).toBe(false);
    expect(result.reason).toMatch(/not eligible/i);
    // No job INSERT may have happened.
    const inserts = mockQuery.mock.calls.filter(c => c[0].includes('INSERT INTO jobs'));
    expect(inserts).toHaveLength(0);
  });

  test('a need paused after selection is not published', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })  // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id: 'n3', published_job_id: null, status: 'planned', is_paused: true }],
      });

    const result = await tryPublishPlannedNeed({
      id: 'n3', user_id: 'u1', title: 'Fix fence', category: 'other',
      estimated_cost: 80, due_date: '2026-10-10', preferred_helper_id: null,
    });

    expect(result.published).toBe(false);
    const inserts = mockQuery.mock.calls.filter(c => c[0].includes('INSERT INTO jobs'));
    expect(inserts).toHaveLength(0);
  });

  test('an eligible need is still published', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })  // BEGIN
      .mockResolvedValueOnce({
        rows: [{ id:'n4',user_id:'u1',title:'Current title',category:'other', estimated_cost:100,due_date:'2026-10-10',preferred_helper_id:null,location_city:'Columbus',location_state:'OH',location_zip:'43085',published_job_id:null,status:'planned',is_paused:false,lead_eligible:true }],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'job-1' }] })  // INSERT job
      .mockResolvedValueOnce({ rows: [] });                // UPDATE planned_needs

    const result = await tryPublishPlannedNeed({
      id: 'n4', user_id: 'u1', title: 'Paint room', category: 'other',
      estimated_cost: 100, due_date: '2026-10-10', preferred_helper_id: null,
      location_city: 'Columbus', location_state: 'OH', location_zip: '43085',
    });

    expect(result.published).toBe(true);
    expect(result.jobId).toBe('job-1');
    expect(mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO jobs'))[1][1]).toBe('Current title');
  });
});

describe('Planned need edit and preferred offer regressions (PN01–04)', () => {
  const ctrl=require('../controllers/plannedNeedsController');
  const scheduler=require('../jobs/plannedNeedsScheduler');
  const plan={id:'n1',user_id:'owner',status:'planned',lead_time_days:7,due_date:'2099-10-10',recurrence_type:'none',preferred_helper_id:'old',vehicle_id:'19',home_id:'77',title:'Fixture',is_paused:false};
  test('clears all three nullable relationships and keeps omitted links on partial patch', async()=>{
    const next=jest.fn(),res=makeRes();
    mockQuery.mockResolvedValueOnce({rows:[plan]}).mockResolvedValueOnce({rows:[{...plan,vehicle_id:null,home_id:null,preferred_helper_id:null}]});
    await ctrl.updatePlannedNeed({params:{id:'n1'},user:{id:'owner'},body:{preferred_helper_id:null,vehicle_id:null,home_id:null}},res,next);
    expect(next).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
    expect(mockQuery.mock.calls[1][1].filter((_,i)=>[11,13,14].includes(i))).toEqual([null,null,null]);
    mockQuery.mockClear();
    mockQuery.mockResolvedValueOnce({rows:[plan]}).mockResolvedValueOnce({rows:[plan]});
    await ctrl.updatePlannedNeed({params:{id:'n1'},user:{id:'owner'},body:{title:'Edited'}},res,next);
    expect(mockQuery.mock.calls[1][1].filter((_,i)=>[11,13,14].includes(i))).toEqual(['old','19','77']);
  });
  test('postponing beyond lead time while scheduler waits prevents publication', async()=>{
    mockQuery.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{...plan,lead_eligible:false,published_job_id:null}]});
    const result=await scheduler.tryPublishPlannedNeed({...plan,lead_eligible:true});
    expect(result.published).toBe(false);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO jobs'))).toBe(false);
  });
  const offer={...plan,status:'published',published_job_id:'j1',preferred_helper_status:'pending'};
  test('overdue hold cannot be accepted even with stale pending card',async()=>{
    mockQuery.mockResolvedValueOnce({rows:[offer]}).mockResolvedValueOnce({rows:[]});
    const res=makeRes();
    await ctrl.helperAccept({user:{id:'old'},params:{id:'n1'},body:{jobId:'j1'}},res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(mockQuery.mock.calls[1][0]).toContain('hold_expires_at > clock_timestamp()');
    expect(mockQuery.mock.calls).toHaveLength(2);
  });
  test.each(['accepted', 'declined'])('a %s offer notifies the owning customer with the published job link',async decision=>{
    const send=jest.spyOn(require('../services/notificationService'),'sendNotification').mockResolvedValue({success:true});
    try {
      mockQuery.mockResolvedValueOnce({rows:[offer]})
        .mockResolvedValueOnce({rows:[{id:'j1'}]})
        .mockResolvedValueOnce({rows:[{...offer,preferred_helper_status:decision}]});
      const res=makeRes();
      const respond=decision==='accepted'?ctrl.helperAccept:ctrl.helperDecline;
      await respond({user:{id:'old'},params:{id:'n1'},body:{jobId:'j1'}},res);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({status:decision}));
      expect(send).toHaveBeenCalledWith(expect.objectContaining({
        userId:'owner',type:`preferred_helper_${decision}`,action_url:'/jobs/j1',
        data:{planned_need_id:'n1',job_id:'j1'},
      }));
    } finally { send.mockRestore(); }
  });
  test('expiry releases accepted offer hold without misreporting as unanswered',async()=>{
    mockQuery.mockResolvedValueOnce({rows:[{...offer,preferred_helper_status:'accepted'}]}).mockResolvedValueOnce({rowCount:1,rows:[]});
    const expired=await scheduler.expirePreferredHold({pn_id:'n1',job_id:'j1',held_for_helper_id:'old'});
    expect(expired).toBeNull();
    expect(mockQuery.mock.calls[1][0]).toContain('hold_expires_at<=clock_timestamp()');
    expect(mockQuery.mock.calls).toHaveLength(2);
  });
  test('only winning expiry transition emits unanswered result; duplicate sweep is no-op',async()=>{
    mockQuery.mockResolvedValueOnce({rows:[offer]}).mockResolvedValueOnce({rowCount:1}).mockResolvedValueOnce({rows:[{...offer,preferred_helper_status:'expired'}]});
    expect(await scheduler.expirePreferredHold({pn_id:'n1',job_id:'j1',held_for_helper_id:'old'})).toMatchObject({preferred_helper_status:'expired'});
    mockQuery.mockClear();
    mockQuery.mockResolvedValueOnce({rows:[{...offer,preferred_helper_status:'expired'}]}).mockResolvedValueOnce({rowCount:0});
    expect(await scheduler.expirePreferredHold({pn_id:'n1',job_id:'j1',held_for_helper_id:'old'})).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });
});
