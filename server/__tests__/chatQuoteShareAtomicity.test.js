'use strict';

// Exercise the actual transaction wrapper using two explicitly simulated
// PostgreSQL connections. No provider calls, network, or real records.
jest.unmock('../utils/transaction');
jest.mock('../services/messageNotificationService', () => ({
  enqueueConversationMessageNotifications: jest.fn(async ({ dbClient }) => dbClient.query('FIXTURE OUTBOX')),
}));
jest.mock('../services/businessConversationSync', () => ({ mirrorLegacyMessage: jest.fn() }));
const { Pool } = require('pg');
const { resetMocks } = require('./setup');
const controller = require('../controllers/chatQuotesController');
const sockets = require('../services/socketService');
const mirror = require('../services/businessConversationSync').mirrorLegacyMessage;
const KEY = '55555555-5555-4555-8555-555555555555';
const actor = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function fixture({ failAudit = false } = {}) {
  let winner;
  let lockTail = Promise.resolve();
  const executions = [];
  const connection = () => {
    const writes = [];
    let unlock;
    const queries = [];
    const api = {release: jest.fn(), query: jest.fn(async (sql, params) => {
      queries.push(sql);
      if (sql === 'BEGIN') return { rows:[] };
      if (sql.includes('pg_advisory_xact_lock')) {
        expect(params).toEqual([`chat-quote-share:${actor}:${KEY}`]);
        const held = lockTail;
        lockTail = new Promise(resolve => { unlock = resolve; });
        await held; return {rows:[]};
      }
      if (sql === 'COMMIT') {
        for (const w of writes) if (w.share) winner = w.share;
        unlock?.(); return {rows:[]};
      }
      if (sql === 'ROLLBACK') { writes.length=0; unlock?.(); return {rows:[]};}
      if (sql.includes('FROM conversations c')) return {rows:[{id:params[0],customer_id:'customer',helper_id:actor,business_id:null,job_id:null}]};
      if (sql.includes('FROM chat_quote_shares')) return {rows:winner?[winner]:[]};
      if (sql.includes("SELECT 'helper' AS kind") || sql.includes('FROM helper_quotes WHERE helper_id')) return {rows:[]};
      const quote = id => ({id:'q1',helper_id:actor,conversation_id:id,status:'sent',currency_code:'USD',title:'Fixture',total_cents:1000, token:'token',line_items:[], version:1});
      if (sql.includes('SELECT * FROM helper_quotes WHERE id')) return {rows:[quote(winner.conversation_id)]};
      if (sql.includes('INSERT INTO helper_quotes')) {writes.push({quote:1});return {rows:[quote(params[9])]}};
      if (sql.includes('UPDATE helper_quotes')) return {rows:[quote(params[1])]};
      if (sql.includes('INSERT INTO messages')) {writes.push({message:1});return {rows:[{id:'m1',sender_id:actor,content:params[2]}]}};
      if (sql.includes('INSERT INTO chat_quote_shares')) {
        if (failAudit) {
          failAudit = false;
          throw Error('fixture audit failure');
        }
        const share={quote_kind:params[0],quote_id:params[1],conversation_id:params[2],guest_session_id:params[3],message_id:params[4],shared_by:params[5]};
        writes.push({share});return {rows:[{id:'s1'}]};
      }
      return {rows:[]};
    })};
    executions.push({queries,writes});
    return api;
  };
  Pool.mockConnect.mockImplementation(async () => connection());
  return {executions, getWinner:()=>winner};
}
async function share(conversationId) {
  const req={user:{id:actor,first_name:'Fixture'},body:{kind:'helper',conversationId,clientRequestId:KEY,
    line_items:[{description:'Fixture',quantity:1,unit_price:10}]}};
  const res={status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()};
  const next=jest.fn();
  await controller.shareQuote(req,res,next);
  return {res,next};
}
beforeEach(()=>{resetMocks();jest.clearAllMocks();});

test('concurrent same key across different threads: only winning transaction commits a card',async()=>{
  const f=fixture();
  const [a,b]=await Promise.all([share('a'),share('b')]);
  expect([a.res.status.mock.calls[0][0],b.res.status.mock.calls[0][0]].sort()).toEqual([201,409]);
  expect(f.executions.filter(x=>x.queries.includes('COMMIT'))).toHaveLength(1);
  expect(f.executions.filter(x=>x.queries.includes('ROLLBACK'))).toHaveLength(1);
  expect(f.executions.flatMap(x=>x.writes).filter(x=>x.message)).toHaveLength(1);
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(2);
  expect(mirror).toHaveBeenCalledTimes(1);
  const retry=await share(f.getWinner().conversation_id);
  expect(retry.res.status).toHaveBeenCalledWith(200);
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(2);
});
test('audit insert failure rolls back quote, message and never emits before commit',async()=>{
  const f=fixture({failAudit:true});
  const a=await share('a');
  expect(a.next).toHaveBeenCalledWith(expect.any(Error));
  expect(f.executions[0].queries).toContain('FIXTURE OUTBOX');
  expect(f.executions[0].queries).toContain('ROLLBACK');
  expect(f.executions[0].queries).not.toContain('COMMIT');
  expect(f.executions[0].writes).toEqual([]);
  expect(sockets.broadcastToConversation).not.toHaveBeenCalled();
  expect(mirror).not.toHaveBeenCalled();
});


test('same-thread concurrent retries return the same durable message and publish only once', async () => {
  const f = fixture();
  const attempts = await Promise.all([share('a'), share('a')]);
  expect(attempts.map(({ res }) => res.status.mock.calls[0][0]).sort()).toEqual([200, 201]);
  for (const { res, next } of attempts) {
    expect(next).not.toHaveBeenCalled();
    expect(res.json.mock.calls[0][0]).toMatchObject({ quote: { id: 'q1' }, message: { id: 'm1' } });
  }
  const writes = f.executions.flatMap(entry => entry.writes);
  for (const field of ['quote', 'message', 'share']) {
    expect(writes.filter(write => write[field])).toHaveLength(1);
  }
  expect(f.executions.flatMap(entry => entry.queries).filter(sql => sql === 'FIXTURE OUTBOX')).toHaveLength(1);
  // One delivery on each of the two existing socket channels.
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(2);
  expect(mirror).toHaveBeenCalledTimes(1);
});

test('a failed share releases the key for a clean retry and subsequent replay', async () => {
  const f = fixture({ failAudit: true });
  const failed = await share('a');
  expect(failed.next).toHaveBeenCalledWith(expect.any(Error));
  expect(f.getWinner()).toBeUndefined();
  expect(f.executions[0].writes).toEqual([]);
  expect(sockets.broadcastToConversation).not.toHaveBeenCalled();
  const retry = await share('a');
  expect(retry.res.status).toHaveBeenCalledWith(201);
  expect(f.getWinner()).toMatchObject({ conversation_id: 'a', message_id: 'm1', quote_id: 'q1' });
  const replay = await share('a');
  expect(replay.res.status).toHaveBeenCalledWith(200);
  expect(replay.res.json.mock.calls[0][0]).toMatchObject({ idempotent: true, message: { id: 'm1' } });
  expect(f.executions[2].writes).toEqual([]);
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(2);
  expect(mirror).toHaveBeenCalledTimes(1);
});
