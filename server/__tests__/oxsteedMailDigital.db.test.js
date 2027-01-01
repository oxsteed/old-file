'use strict';
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {Readable}=require('node:stream');
const schema='mail_digital_'+crypto.randomBytes(6).toString('hex');
const raw=process.env.STATEMENT_TEST_DATABASE_URL;
if(raw){
  const url=new URL(raw);
  if(!['127.0.0.1','localhost'].includes(url.hostname)||url.pathname!=='/credit_statement_test')throw new Error('Disposable Mail digital DB required');
  url.searchParams.set('options',`-c search_path=${schema},public`);process.env.DATABASE_URL=url.toString();
}
jest.unmock('pg');jest.unmock('../db');
jest.mock('../services/oxsteedMailCapabilities',()=>({requireCapability:jest.fn(),getCapabilities:jest.fn()}),{virtual:true});
jest.mock('../services/fileScanService',()=>({isConfigured:jest.fn(),scanBuffer:jest.fn()}));
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),uploadFile:jest.fn(),getObjectStream:jest.fn(),deleteFile:jest.fn()}));
const db=require('../db');
const svc=require('../services/oxsteedMailDigitalService');
const storage=require('../utils/storage');
const scanner=require('../services/fileScanService');
const cap=require('../services/oxsteedMailCapabilities');
const ring=require('../utils/encryptionKeyring');
const recipient=crypto.randomUUID(),stationOwner=crypto.randomUUID(),outsider=crypto.randomUUID(),admin=crypto.randomUUID(),station=crypto.randomUUID();
const objects=new Map();
const pdf=Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
const describeDb=raw?describe:describe.skip;
describeDb('recipient-consented encrypted Mail digital scans',()=>{
  beforeAll(async()=>{
    process.env.OXSTEED_KEK='2'.repeat(64);
    process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'mailfixture'}));
    await db.query(`CREATE SCHEMA ${schema};
      CREATE TABLE ${schema}.users(id UUID PRIMARY KEY,deleted_at timestamptz,is_active boolean DEFAULT true,is_banned boolean DEFAULT false);
      CREATE TABLE ${schema}.credit_stations(id UUID PRIMARY KEY,owner_user_id UUID NOT NULL,name text,status text,country_code char(2),training_completed_at timestamptz,identity_verified_at timestamptz,latitude float,longitude float);
      -- Match the nullable UNIQUE FK added to actual shipments by migration
      -- 20261231193021_hub_marketplace_station_orders.sql. This isolated
      -- test only needs the referenced order identity, not unrelated commerce data.
      CREATE TABLE ${schema}.hub_marketplace_orders(id UUID PRIMARY KEY);
      CREATE TABLE ${schema}.logistics_shipments(id UUID PRIMARY KEY,mail_box_id UUID,recipient_user_id UUID NOT NULL,dest_station_id UUID,currency char(3),tracking_code text,status text,escrow_state text,arrived_dest_at timestamptz,hub_marketplace_order_id UUID UNIQUE REFERENCES ${schema}.hub_marketplace_orders(id));
      CREATE TABLE ${schema}.storage_deletion_queue(id bigserial PRIMARY KEY,storage_key text UNIQUE,reason text,not_before timestamptz,deleted_at timestamptz,attempts int DEFAULT 0,last_error text);`);
    const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261231171600_oxsteed_mail_digital_scans.sql'),'utf8');
    await db.query(migration);
    for(const u of [recipient,stationOwner,outsider,admin])await db.query('INSERT INTO users(id) VALUES($1)',[u]);
    await db.query("INSERT INTO credit_stations VALUES($1,$2,'Fixture Station','active','HT',NOW(),NOW(),18.5,-72.3)",[station,stationOwner]);
  });
  beforeEach(async()=>{
    await db.query('DELETE FROM oxsteed_mail_digital_events;DELETE FROM oxsteed_mail_digital_tickets;DELETE FROM oxsteed_mail_digital_scans;DELETE FROM logistics_shipments;DELETE FROM hub_marketplace_orders;DELETE FROM storage_deletion_queue');
    objects.clear();jest.clearAllMocks();
    cap.requireCapability.mockResolvedValue({enabled:true,revision:1});cap.getCapabilities.mockResolvedValue({capabilities:[{key:'digital',enabled:true}]});
    scanner.isConfigured.mockReturnValue(true);scanner.scanBuffer.mockResolvedValue({clean:true,provider:'clamav',skipped:false});
    storage.deleteFile.mockImplementation(async key=>{objects.delete(key);});
    storage.uploadFile.mockImplementation(async(key,buffer)=>{objects.set(key,Buffer.from(buffer));return key;});
    storage.getObjectStream.mockImplementation(async key=>objects.has(key)?Readable.from([objects.get(key)]):null);
  });
  afterAll(async()=>{await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.end();delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;});
  async function piece(status='at_dest_station',mail=true,hub=false){
    const id=crypto.randomUUID();
    const hubOrder=hub?crypto.randomUUID():null;
    if(hubOrder)await db.query('INSERT INTO hub_marketplace_orders(id) VALUES($1)',[hubOrder]);
    await db.query("INSERT INTO logistics_shipments(id,mail_box_id,recipient_user_id,dest_station_id,currency,tracking_code,status,escrow_state,arrived_dest_at,hub_marketplace_order_id) VALUES($1,$2,$3,$4,'HTG','TEST-RECEIPT',$5,'held',NOW(),$6)",[id,mail?crypto.randomUUID():null,recipient,station,status,hubOrder]);return id;
  }
  async function consent(shipmentId){
    const quote=await svc.quote({userId:recipient,shipmentId});
    return svc.consent({userId:recipient,shipmentId,accepted:true,revision:quote.revision,amountMinor:quote.amountMinor,currency:quote.currency,consentVersion:quote.consentVersion});
  }
  const file=()=>({buffer:Buffer.from(pdf),originalname:'private-secret.pdf'});
  async function ready(){
    const shipmentId=await piece(),scan=await consent(shipmentId);
    await svc.upload({userId:stationOwner,scanId:scan.id,file:file()});
    const {rows:[row]}=await db.query('SELECT * FROM oxsteed_mail_digital_scans WHERE id=$1',[scan.id]);
    return {shipmentId,scanId:scan.id,row};
  }
  test('explicit recipient-only zero quote and same shipment Station consent, capability disabled and noncustody fail closed',async()=>{
    const shipmentId=await piece();
    await expect(svc.quote({userId:outsider,shipmentId})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await svc.stationQueue(stationOwner)).scans).toHaveLength(0);
    const q=await svc.quote({userId:recipient,shipmentId});expect(q).toMatchObject({amountMinor:0,retentionDays:30,currency:'HTG'});
    await expect(svc.consent({userId:recipient,shipmentId,accepted:false,revision:1,amountMinor:0,currency:'HTG',consentVersion:q.consentVersion})).rejects.toMatchObject({code:'mail_digital_consent_required'});
    await expect(svc.consent({userId:recipient,shipmentId,accepted:true,revision:0,amountMinor:0,currency:'HTG',consentVersion:q.consentVersion})).rejects.toMatchObject({code:'mail_digital_quote_changed'});
    const scan=await consent(shipmentId);expect((await consentReplay(shipmentId)).id).toBe(scan.id);
    expect((await svc.stationQueue(stationOwner)).scans.map(x=>x.id)).toEqual([scan.id]);
    expect((await svc.stationQueue(outsider)).scans).toEqual([]);
    await expect(svc.upload({userId:outsider,scanId:scan.id,file:file()})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect(scanner.scanBuffer).not.toHaveBeenCalled();
    const absent=await piece('in_transit');
    await expect(svc.quote({userId:recipient,shipmentId:absent})).rejects.toMatchObject({code:'mail_digital_not_found'});
    cap.requireCapability.mockRejectedValueOnce(Object.assign(new Error('paused'),{code:'mail_capability_unavailable'}));
    await expect(svc.quote({userId:recipient,shipmentId})).rejects.toMatchObject({code:'mail_capability_unavailable'});
  });
  test('Hub retail Mail delivery is not eligible for separate digital scan or Station upload',async()=>{
    const ordinary=await piece(),hubShipment=await piece('at_dest_station',true,true);
    expect((await svc.mine(recipient)).eligible.map(x=>x.shipmentId)).toEqual([ordinary]);
    await expect(svc.quote({userId:recipient,shipmentId:hubShipment})).rejects.toMatchObject({code:'mail_digital_not_found'});
    await expect(svc.consent({userId:recipient,shipmentId:hubShipment,accepted:true,revision:1,amountMinor:0,currency:'HTG',consentVersion:'mail-digital-v1'})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await db.query('SELECT id FROM oxsteed_mail_digital_scans')).rows).toEqual([]);
    // A stale consent from an earlier image does not grant a second
    // Station custody action for a Hub-linked shipment.
    const {rows:[stale]}=await db.query(`INSERT INTO oxsteed_mail_digital_scans(shipment_id,recipient_user_id,station_id,capability_revision,currency,consent_version,consent_expires_at)
      VALUES($1,$2,$3,1,'HTG','mail-digital-v1',NOW()+INTERVAL '24 hours') RETURNING id`,[hubShipment,recipient,station]);
    expect((await svc.stationQueue(stationOwner)).scans).toEqual([]);
    await expect(svc.upload({userId:stationOwner,scanId:stale.id,file:file()})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect(scanner.scanBuffer).not.toHaveBeenCalled();expect(storage.uploadFile).not.toHaveBeenCalled();
  });
  async function consentReplay(shipmentId){return svc.consent({userId:recipient,shipmentId,accepted:true,revision:1,amountMinor:0,currency:'HTG',consentVersion:'mail-digital-v1'});}
  test('object encrypted at rest, no operator/admin content, one-use owner ticket and audit',async()=>{
    const {scanId,row}=await ready();
    expect(row.state).toBe('ready');expect(row.encrypted_storage_key).toMatch(/^private\/encrypted-mail-scans\/[a-f0-9]{64}\.enc$/);
    expect(objects.get(row.encrypted_storage_key).toString().startsWith('v2.')).toBe(true);
    expect(objects.get(row.encrypted_storage_key).includes(pdf)).toBe(false);
    expect(storage.uploadFile.mock.calls[0][2]).toBe('application/octet-stream');
    expect(storage.uploadFile.mock.calls[0][3]).not.toHaveProperty('originalName');
    const {rows:[queued]}=await db.query('SELECT reason,not_before FROM storage_deletion_queue WHERE storage_key=$1',[row.encrypted_storage_key]);
    expect(queued.reason).toBe('mail-digital-scan-retention');expect(queued.not_before).toEqual(row.retain_until);
    const review=await svc.reviewQueue();expect(JSON.stringify(review)).not.toContain(row.encrypted_storage_key);
    expect(review.scans[0]).not.toHaveProperty('downloadable');
    await expect(svc.issueTicket({userId:stationOwner,scanId})).rejects.toMatchObject({code:'mail_digital_not_found'});
    await expect(svc.issueTicket({userId:admin,scanId})).rejects.toMatchObject({code:'mail_digital_not_found'});
    const ticket=await svc.issueTicket({userId:recipient,scanId});
    expect(ticket.token).toMatch(/^[a-f0-9]{64}$/);expect((await db.query('SELECT token_hash FROM oxsteed_mail_digital_tickets')).rows[0].token_hash).not.toBe(ticket.token);
    await expect(svc.download({userId:outsider,scanId,token:ticket.token})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect(storage.getObjectStream).not.toHaveBeenCalled();
    expect((await svc.download({userId:recipient,scanId,token:ticket.token})).buffer).toEqual(pdf);
    await expect(svc.download({userId:recipient,scanId,token:ticket.token})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await svc.ownerAudit({userId:recipient,scanId})).events.map(e=>e.action)).toEqual(expect.arrayContaining(['consented','uploaded','ticket_issued','download_started','downloaded']));
    await expect(svc.ownerAudit({userId:outsider,scanId})).rejects.toMatchObject({code:'mail_digital_not_found'});
  });
  test('malware or missing scanner fails before storage; custody loss during upload retains staging cleanup only',async()=>{
    const shipmentId=await piece(),scan=await consent(shipmentId);
    scanner.isConfigured.mockReturnValueOnce(false);
    await expect(svc.upload({userId:stationOwner,scanId:scan.id,file:file()})).rejects.toMatchObject({code:'mail_digital_unavailable'});
    scanner.scanBuffer.mockResolvedValueOnce({clean:false,provider:'clamav',skipped:false});
    await expect(svc.upload({userId:stationOwner,scanId:scan.id,file:file()})).rejects.toMatchObject({code:'mail_digital_file_rejected'});
    scanner.scanBuffer.mockResolvedValueOnce({clean:true,provider:'static',skipped:true});
    await expect(svc.upload({userId:stationOwner,scanId:scan.id,file:file()})).rejects.toMatchObject({code:'mail_digital_unavailable'});
    expect(storage.uploadFile).not.toHaveBeenCalled();
    storage.uploadFile.mockImplementationOnce(async(key,buffer)=>{objects.set(key,Buffer.from(buffer));await db.query("UPDATE logistics_shipments SET status='delivered' WHERE id=$1",[shipmentId]);return key;});
    await expect(svc.upload({userId:stationOwner,scanId:scan.id,file:file()})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await db.query('SELECT encrypted_storage_key,state FROM oxsteed_mail_digital_scans')).rows[0]).toEqual({encrypted_storage_key:null,state:'consented'});
    expect((await db.query('SELECT reason FROM storage_deletion_queue')).rows[0].reason).toBe('mail-digital-scan-staging');
  });
  test('hold, revoked consent, retention and token expiry deny retrieval; deletion is queued not falsely confirmed',async()=>{
    const {scanId,row}=await ready();
    const ticket=await svc.issueTicket({userId:recipient,scanId});
    await svc.review({adminId:admin,scanId,decision:'held'});
    await expect(svc.download({userId:recipient,scanId,token:ticket.token})).rejects.toMatchObject({code:'mail_digital_not_found'});
    await svc.review({adminId:admin,scanId,decision:'reviewed'});
    const stale=await svc.issueTicket({userId:recipient,scanId});
    await db.query("UPDATE oxsteed_mail_digital_tickets SET issued_at=NOW()-INTERVAL '120 seconds',expires_at=NOW()-INTERVAL '60 seconds'");
    await expect(svc.download({userId:recipient,scanId,token:stale.token})).rejects.toMatchObject({code:'mail_digital_not_found'});
    await db.query("UPDATE oxsteed_mail_digital_scans SET uploaded_at=NOW()-INTERVAL '31 days',retain_until=NOW()-INTERVAL '1 day' WHERE id=$1",[scanId]);
    await expect(svc.issueTicket({userId:recipient,scanId})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await svc.mine(recipient)).scans[0].state).toBe('expired');
    expect(await svc.revoke({userId:recipient,scanId})).toMatchObject({deletionPending:true});
    const queue=(await db.query('SELECT reason,deleted_at FROM storage_deletion_queue WHERE storage_key=$1',[row.encrypted_storage_key])).rows[0];
    expect(queue).toEqual({reason:'mail-digital-scan-revoked',deleted_at:null});
    await db.query('UPDATE storage_deletion_queue SET deleted_at=NOW() WHERE storage_key=$1',[row.encrypted_storage_key]);
    expect(await svc.revoke({userId:recipient,scanId})).toMatchObject({deletionPending:false});
    expect((await svc.mine(recipient)).scans[0].deletionConfirmedAt).toBeTruthy();
  });
  test('retention worker preserves a live object and its future reservation, deletes revoked object and records acknowledgement',async()=>{
    const {scanId,row}=await ready();
    const cleanup=require('../services/storageCleanupService');
    await db.query("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 minute' WHERE storage_key=$1",[row.encrypted_storage_key]);
    expect(await cleanup.processStorageDeletionQueue()).toMatchObject({kept:1,deleted:0,failed:0});
    expect(storage.deleteFile).not.toHaveBeenCalled();
    const reserved=(await db.query('SELECT reason,not_before,deleted_at FROM storage_deletion_queue WHERE storage_key=$1',[row.encrypted_storage_key])).rows[0];
    expect(reserved.reason).toBe('mail-digital-scan-retention');expect(reserved.not_before.getTime()).toBeGreaterThan(Date.now());expect(reserved.deleted_at).toBeNull();
    await svc.revoke({userId:recipient,scanId});
    expect(await cleanup.processStorageDeletionQueue()).toMatchObject({deleted:1,failed:0});
    expect(storage.deleteFile).toHaveBeenCalledWith(row.encrypted_storage_key);expect(objects.has(row.encrypted_storage_key)).toBe(false);
    expect((await svc.mine(recipient)).scans[0].deletionConfirmedAt).toBeTruthy();
  });
  test('revocation during encrypted read blocks final release of plaintext',async()=>{
    const {scanId}=await ready();
    const ticket=await svc.issueTicket({userId:recipient,scanId});
    storage.getObjectStream.mockImplementationOnce(async key=>{await svc.revoke({userId:recipient,scanId});return Readable.from([objects.get(key)]);});
    await expect(svc.download({userId:recipient,scanId,token:ticket.token})).rejects.toMatchObject({code:'mail_digital_not_found'});
    expect((await svc.ownerAudit({userId:recipient,scanId})).events.map(e=>e.action)).not.toContain('downloaded');
  });
});
