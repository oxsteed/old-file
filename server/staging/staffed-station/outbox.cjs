'use strict';

// Durable synthetic device for the private harness. Never shipped to a browser.
// Scope partitions local recovery. Only desk.review authenticates at ingestion.
const {validateSubmission}=require('./submission');
const {review}=require('./desk');
const {join}=require('node:path');
const states=new Set(['pending','needs_review','stale_desk','missing_evidence','source_changed','conflict']);
const outcomes=new Set(['needs_review','stale_desk','missing_evidence','source_changed']);
const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
function assertStored(row) {
  if (!row || !uuid(row.request) || !states.has(row.state))
    throw Object.assign(new Error('Invalid local outbox evidence'),{code:'outbox_corrupt'});
  return row;
}
function partition(actor) {
  return JSON.stringify([actor.businessId,actor.linkId,actor.userId,actor.dutyId,
    actor.bindingId,actor.deviceId,actor.sourceDeviceId]);
}
function openOutbox(actor) {
  const dir=process.env.STATION_TEST_SOCKET;
  if (process.env.NODE_ENV!=='test' || !/^\/tmp\/oxsteed-staffed\.[a-zA-Z0-9]{8}$/.test(dir))
    throw Error('Disposable harness only');
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(join(dir,'outbox.sqlite'));
  const scope=partition(actor);
  db.exec(`CREATE TABLE IF NOT EXISTS pending (
    scope TEXT NOT NULL, request TEXT NOT NULL, desk TEXT NOT NULL,
    kind TEXT NOT NULL, value TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'pending'
      CHECK(state IN ('pending','needs_review','stale_desk','missing_evidence','source_changed','conflict')),
    PRIMARY KEY(scope,request)
  ) STRICT`);
  const get=db.prepare('SELECT * FROM pending WHERE scope=? AND request=?');
  const statuses=()=>db.prepare('SELECT request,state FROM pending WHERE scope=? ORDER BY rowid')
    .all(scope).map(row=>({...assertStored(row)}));
  function enqueue(input) {
    const c={...input};
    validateSubmission(c);
    const value=c.reason??c.parcelId;
    db.prepare(`INSERT INTO pending(scope,request,desk,kind,value) VALUES (?,?,?,?,?)
      ON CONFLICT(scope,request) DO NOTHING`).run(scope,c.requestId,c.deskId,c.action,value);
    const existing=assertStored(get.get(scope,c.requestId));
    if (existing.desk!==c.deskId || existing.kind!==c.action || existing.value!==value)
      throw Object.assign(new Error('Submission ID already used'),{code:'conflict'});
    return existing.state;
  }
  async function reconnect(pool,freshActor) {
    const who={...freshActor};
    if (partition(who)!==scope) throw Object.assign(new Error('Different desk'),{code:'scope'});
    for (const item of statuses()) {
      if (item.state!=='pending') continue;
      const row=assertStored(get.get(scope,item.request));
      const command={action:row.kind,deskId:row.desk,requestId:row.request,
        [row.kind==='draft'?'reason':'parcelId']:row.value};
      // Validate persisted data again. Storage is not a trusted command source.
      let state;
      try {
        validateSubmission(command);
        const result=await review(pool,who,command);
        if (!result || result.recorded!==item.request || typeof result.replay!=='boolean' || !outcomes.has(result.outcome))
          throw Object.assign(new Error('Invalid server acknowledgement'),{code:'outbox_corrupt'});
        state=result.outcome;
      } catch(error) {
        if (error.code==='conflict' || error.code==='input') state='conflict';
        else throw error; // Keep pending on transport failure or lost authorization.
      }
      db.prepare("UPDATE pending SET state=? WHERE scope=? AND request=? AND state='pending'")
        .run(state,scope,row.request);
    }
    return statuses();
  }
  return {enqueue,statuses,reconnect,close:()=>db.close()};
}
module.exports={openOutbox};
