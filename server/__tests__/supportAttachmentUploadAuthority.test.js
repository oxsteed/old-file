'use strict';

jest.mock('../db', () => ({query: jest.fn()}));
jest.mock('../utils/storage', () => ({
  ...jest.requireActual('../utils/storage'),
  generateKey: jest.fn(() => 'restaurant-support-cases/fixture.png'),
  uploadFile: jest.fn(), deleteFile: jest.fn(),
  getSignedDownloadUrl: jest.fn(async () => '/fixture-signed'),
}));
jest.mock('../utils/transaction', () => ({withTransaction: jest.fn()}));
const db = require('../db');
const storage = require('../utils/storage');
const {withTransaction} = require('../utils/transaction');
const {addAttachment} = require('../controllers/restaurantSupportController');
const {processStorageDeletionQueue,refreshStagedUploadReservation} = require('../services/storageCleanupService');

const key = 'restaurant-support-cases/fixture.png';
const subject = {id:42,customer_user_id:'fixture-owner',restaurant_id:7};
const req = () => ({params:{caseId:'42'},user:{id:'fixture-owner'},body:{attachmentType:'proof'},file:{buffer:Buffer.from('synthetic'),originalname:'fixture.png',detectedMime:'image/png',mimetype:'image/png',size:9}});
const response = () => ({status:jest.fn().mockReturnThis(),json:jest.fn()});

describe('restaurant support evidence upload authorization and durable compensation', () => {
  let trace;
  beforeEach(() => {
    jest.clearAllMocks();
    trace=[];
    storage.generateKey.mockReturnValue(key);
    storage.uploadFile.mockImplementation(async () => { trace.push('put'); return key; });
    db.query.mockImplementation(async (sql,params) => {
      if (String(sql).includes('FROM restaurant_support_cases rsc')) { trace.push(String(sql).includes('FOR SHARE OF rsc') ? 'lock' : 'preflight'); return {rows:[subject]}; }
      if (String(sql).includes('INSERT INTO storage_deletion_queue')) { trace.push('reserve'); return {rows:[],rowCount:1}; }
      if (String(sql).includes('WHERE storage_key=$1 AND reason=$2 RETURNING id')) { trace.push('refresh'); return {rows:[{id:1}]}; }
      if (String(sql).includes('SELECT id FROM storage_deletion_queue')) { trace.push('reservation-lock'); return {rows:[{id:1}]}; }
      if (String(sql).includes('INSERT INTO restaurant_support_case_attachments')) { trace.push('insert'); return {rows:[{id:9,case_id:42,file_key:params[2],file_url:params[3]}]}; }
      return {rows:[],rowCount:1};
    });
    withTransaction.mockImplementation(async (_pool, operation) => operation(db));
  });

  test('foreign customer fails before object allocation, queue or put', async () => {
    db.query.mockResolvedValue({rows:[{...subject,customer_user_id:'another-user'}]});
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(next.mock.calls[0][0]).toMatchObject({statusCode:404});
    expect(storage.generateKey).not.toHaveBeenCalled();
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(withTransaction).not.toHaveBeenCalled();
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  test('reserve durable delayed cleanup before put, then lock/recheck owner and insert', async () => {
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(next).not.toHaveBeenCalled();
    expect(trace).toEqual(['preflight','reserve','put','reservation-lock','lock','insert']);
    const reserve=db.query.mock.calls.find(([sql])=>String(sql).includes('INSERT INTO storage_deletion_queue'));
    expect(reserve[1]).toEqual([key,'restaurant-support-attachment-staged',24]);
    expect(storage.uploadFile).toHaveBeenCalledWith(key,expect.any(Buffer),'image/png',{originalName:'fixture.png'});
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0].attachment.file_url).toBe('/fixture-signed');
  });

  test('queue failure blocks provider put', async () => {
    db.query.mockImplementation(async sql=>{
      if(String(sql).includes('FROM restaurant_support_cases rsc')) return {rows:[subject]};
      if(String(sql).includes('INSERT INTO storage_deletion_queue')) throw Error('synthetic queue unavailable');
      return {rows:[]};
    });
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(next.mock.calls[0][0]).toMatchObject({statusCode:503});
    expect(storage.uploadFile).not.toHaveBeenCalled();
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  test('ambiguous transaction completion leaves reserved key for reference-aware cleanup', async () => {
    withTransaction.mockImplementation(async (_pool, operation) => { await operation(db); throw Error('synthetic ambiguous commit'); });
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(trace).toEqual(['preflight','reserve','put','reservation-lock','lock','insert','refresh']);
    expect(next.mock.calls[0][0].message).toBe('synthetic ambiguous commit');
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  });

  test('lost authorization on locked recheck prevents insert and leaves delayed cleanup', async () => {
    let reads=0;
    db.query.mockImplementation(async sql=>{
      if(String(sql).includes('FROM restaurant_support_cases rsc')) return {rows:[++reads===1?subject:{...subject,customer_user_id:'changed'}]};
      if(String(sql).includes('INSERT INTO storage_deletion_queue')) return {rows:[],rowCount:1};
      if(String(sql).includes('SELECT id FROM storage_deletion_queue')) return {rows:[{id:1}]};
      return {rows:[]};
    });
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(next.mock.calls[0][0]).toMatchObject({statusCode:404});
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO restaurant_support_case_attachments'))).toBe(false);
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  test('an expired or processed reservation cannot commit a potentially missing object', async () => {
    db.query.mockImplementation(async sql=>{
      if(String(sql).includes('FROM restaurant_support_cases rsc')) return {rows:[subject]};
      if(String(sql).includes('INSERT INTO storage_deletion_queue')) return {rows:[],rowCount:1};
      if(String(sql).includes('SELECT id FROM storage_deletion_queue')) {
        expect(sql).toContain('not_before > clock_timestamp()');
        expect(sql).toContain('reason = $2');
        expect(sql).toContain('FOR UPDATE');
        return {rows:[]};
      }
      return {rows:[]};
    });
    const next=jest.fn(),res=response();
    await addAttachment(req(),res,next);
    expect(next.mock.calls[0][0]).toMatchObject({statusCode:503});
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls.filter(([sql])=>String(sql).includes('INSERT INTO storage_deletion_queue'))).toHaveLength(1);
    expect(db.query.mock.calls.some(([sql,params])=>String(sql).includes('WHERE storage_key=$1 AND reason=$2 RETURNING id') && params[1]==='restaurant-support-attachment-staged')).toBe(true);
    expect(db.query.mock.calls.some(([sql])=>String(sql).includes('INSERT INTO restaurant_support_case_attachments'))).toBe(false);
    expect(storage.deleteFile).not.toHaveBeenCalled();
  });

  test('cleanup retains a committed support attachment and deletes only an unreferenced key', async () => {
    const orphan='restaurant-support-cases/fixture-orphan.png';
    db.query.mockImplementation(async (sql,params) => {
      if(String(sql).includes('SELECT id, storage_key, attempts')) return {rows:[{id:1,storage_key:key},{id:2,storage_key:orphan}]};
      if(String(sql).includes('SELECT id, storage_key, reason FROM storage_deletion_queue')) {
        expect(sql).toContain('not_before <= clock_timestamp()');
        expect(sql).toContain('FOR UPDATE');
        return {rows:[{id:params[0],storage_key:params[1]}]};
      }
      if(String(sql).includes('FROM restaurant_support_case_attachments')) return {rows:params[0]===key?[{}]:[]};
      return {rows:[]};
    });
    const result=await processStorageDeletionQueue();
    expect(result).toEqual({scanned:2,kept:1,deleted:1,failed:0});
    expect(storage.deleteFile).toHaveBeenCalledTimes(1);
    expect(storage.deleteFile).toHaveBeenCalledWith(orphan);
  });
});

const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual PostgreSQL: committed attachment survives uncertain response, rolled-back attachment is reclaimed', async () => {
  const { PGlite } = require(modulePath);
  const fixture = new PGlite();
  const fs=require('fs'), path=require('path');
  const user='00000000-0000-4000-8000-000000000111';
  const committed='restaurant-support-cases/fixture-committed.png';
  const rolledBack='restaurant-support-cases/fixture-rollback.png';
  const late='restaurant-support-cases/fixture-late.png';
  try {
    await fixture.exec(`CREATE TABLE users(id uuid PRIMARY KEY,profile_photo_url text);
      CREATE TABLE food_restaurants(id bigint PRIMARY KEY,display_name text,business_id bigint);
      CREATE TABLE restaurant_support_cases(id bigint PRIMARY KEY, customer_user_id uuid NOT NULL REFERENCES users(id),restaurant_id bigint NOT NULL REFERENCES food_restaurants(id),archived_at timestamptz);
      CREATE TABLE restaurant_support_case_events(case_id bigint,actor_user_id uuid,actor_type text,event_type text,old_value text,new_value text,metadata jsonb);
      CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
      CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
      CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
      CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
      CREATE TABLE marketplace_products(product_image_url text);
      CREATE TABLE qr_codes(logo_url text);
      CREATE TABLE support_conversation_messages(attachment_url text);`);
    const supportDDL=fs.readFileSync(path.join(__dirname,'../migrations/320_restaurant_support_cases.sql'),'utf8');
    await fixture.exec(supportDDL.match(/CREATE TABLE IF NOT EXISTS restaurant_support_case_attachments \([\s\S]*?\n\);/)[0]);
    for(const migration of ['20261031085628_restaurant_support_case_attachment_file_key.sql','779_storage_deletion_queue.sql']){
      await fixture.exec(fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8'));
    }
    await fixture.query('INSERT INTO users(id) VALUES ($1)',[user]);
    await fixture.query("INSERT INTO food_restaurants VALUES (7,'fixture',1)");
    await fixture.query('INSERT INTO restaurant_support_cases(id,customer_user_id,restaurant_id) VALUES (42,$1,7)',[user]);
    db.query.mockImplementation((sql,params=[])=>fixture.query(sql,params));
    storage.uploadFile.mockImplementation(async objectKey=>objectKey);
    storage.deleteFile.mockClear();
    storage.getSignedDownloadUrl.mockClear();
    const request={...req(),user:{id:user}};
    storage.generateKey.mockReturnValue(committed);
    withTransaction.mockImplementation(async (_pool,operation)=>{
      await fixture.exec('BEGIN');
      await operation(db);
      await fixture.exec('COMMIT');
      throw Error('synthetic lost acknowledgement');
    });
    const committedNext=jest.fn();
    await addAttachment(request,response(),committedNext);
    expect(committedNext.mock.calls[0][0].message).toBe('synthetic lost acknowledgement');
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect((await fixture.query('SELECT file_key,file_url FROM restaurant_support_case_attachments')).rows)
      .toEqual([{file_key:committed,file_url:'private://'+committed}]);

    storage.generateKey.mockReturnValue(rolledBack);
    withTransaction.mockImplementation(async (_pool,operation)=>{
      await fixture.exec('BEGIN');
      await operation(db);
      await fixture.exec('ROLLBACK');
      throw Error('synthetic rollback');
    });
    const rolledBackNext=jest.fn();
    await addAttachment(request,response(),rolledBackNext);
    expect(rolledBackNext.mock.calls[0][0].message).toBe('synthetic rollback');
    expect(storage.deleteFile).not.toHaveBeenCalled();
    expect((await fixture.query('SELECT COUNT(*)::int AS count FROM restaurant_support_case_attachments')).rows[0].count).toBe(1);
    expect((await fixture.query('SELECT COUNT(*)::int AS count FROM storage_deletion_queue')).rows[0].count).toBe(2);

    // A late put cannot commit after its reservation becomes due. The
    // handler refreshes only cleanup, never inserts potentially missing evidence.
    storage.generateKey.mockReturnValue(late);
    storage.uploadFile.mockImplementation(async objectKey=>{
      await fixture.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=$1",[objectKey]);
      return objectKey;
    });
    withTransaction.mockImplementation(async (_pool,operation)=>{
      await fixture.exec('BEGIN');
      try { const result=await operation(db); await fixture.exec('COMMIT'); return result; }
      catch(error){ await fixture.exec('ROLLBACK'); throw error; }
    });
    const lateNext=jest.fn();
    await addAttachment(request,response(),lateNext);
    expect(lateNext.mock.calls[0][0]).toMatchObject({statusCode:503});
    expect((await fixture.query('SELECT COUNT(*)::int AS count FROM restaurant_support_case_attachments')).rows[0].count).toBe(1);
    expect((await fixture.query("SELECT not_before>NOW() AS active FROM storage_deletion_queue WHERE storage_key=$1",[late])).rows[0].active).toBe(true);
    // A concurrent explicit retention instruction must not be postponed
    // or replaced by a stale uploader's compensation refresh.
    await fixture.query("UPDATE storage_deletion_queue SET reason='explicit-retention',not_before=NOW()-INTERVAL '1 hour' WHERE storage_key=$1",[late]);
    expect(await refreshStagedUploadReservation(late,'restaurant-support-attachment-staged')).toBe(false);
    expect((await fixture.query("SELECT reason,not_before<NOW() AS due FROM storage_deletion_queue WHERE storage_key=$1",[late])).rows[0])
      .toEqual({reason:'explicit-retention',due:true});
    // Advance only this disposable fixture, not any wall clock or real DB.
    await fixture.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
    await fixture.exec('UPDATE restaurant_support_cases SET archived_at=NOW() WHERE id=42');
    withTransaction.mockImplementation(async (_pool,operation)=>{
      await fixture.exec('BEGIN');
      try { const result=await operation(db); await fixture.exec('COMMIT'); return result; }
      catch(error){ await fixture.exec('ROLLBACK'); throw error; }
    });
    const drained=await processStorageDeletionQueue();
    expect(drained).toEqual({scanned:3,kept:1,deleted:2,failed:0});
    expect(storage.deleteFile.mock.calls.map(([objectKey])=>objectKey).sort()).toEqual([late,rolledBack].sort());
    expect((await fixture.query('SELECT file_key FROM restaurant_support_case_attachments')).rows)
      .toEqual([{file_key:committed}]);
  } finally { await fixture.close(); }
},20000);
