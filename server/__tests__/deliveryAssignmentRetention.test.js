'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const modulePath=process.env.PGLITE_MODULE;
const run=modulePath?test:test.skip;
run('actual assignment migrations, approved historical export, revocation, retention and lawful holds',async()=>{
  const {PGlite}=require(modulePath),pg=new PGlite(),query=async(sql,args=[])=>{const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};};
  const db={query,connect:async()=>({query,release(){}})};
  const chat=require('../services/deliveryAssignmentChatService'),retention=require('../services/deliveryAssignmentRetentionService'),ring=require('../utils/encryptionKeyring');
  const uuid=()=>crypto.randomUUID(),customer=uuid(),driver=uuid(),stranger=uuid(),reviewer=uuid(),doc=uuid(),kek=crypto.randomBytes(32).toString('hex');
  const env={...process.env,DELIVERY_ASSIGNMENT_CHAT_ENABLED:'true',DELIVERY_ASSIGNMENT_RETENTION_ENABLED:'true',DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_ID:doc,DELIVERY_ASSIGNMENT_RETENTION_DOCUMENT_VERSION:'7',DELIVERY_ASSIGNMENT_RETENTION_DAYS:'1',OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'retention1'}))};
  const off={...env,DELIVERY_ASSIGNMENT_RETENTION_ENABLED:'false'};
  const send=(job,reservation,content,e=env)=>chat.send(db,{jobId:String(job),actorId:customer,expectedReservationId:String(reservation),clientMessageId:uuid(),content,env:e});
  const exported=(subject,e=env,options={})=>chat.exportSubject(db,subject,{env:e,...options});
  const finish=async(job,reservation)=>{await query("UPDATE delivery_assignment_reservations SET status='completed' WHERE id=$1",[reservation]);await query("UPDATE delivery_jobs SET status='delivered' WHERE id=$1",[job]);};
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz);
      CREATE TABLE delivery_jobs(id bigint PRIMARY KEY,customer_user_id uuid REFERENCES users(id),helper_user_id uuid REFERENCES users(id),internal_driver_user_id uuid REFERENCES users(id),status text);
      CREATE TABLE delivery_assignment_reservations(id bigint PRIMARY KEY,delivery_job_id bigint REFERENCES delivery_jobs(id),driver_user_id uuid REFERENCES users(id),status text);
      CREATE TABLE user_blocks(blocker_id uuid REFERENCES users(id),blocked_id uuid REFERENCES users(id));
      CREATE TABLE legal_documents(id uuid PRIMARY KEY,current_version int,category text,status text,created_by uuid,reviewed_by uuid,reviewed_at timestamp,published_by uuid,published_at timestamp,effective_date timestamp);
      CREATE TABLE legal_document_versions(document_id uuid REFERENCES legal_documents(id),version_number int,status text,published_at timestamp,effective_date timestamp,PRIMARY KEY(document_id,version_number));
      CREATE TABLE legal_compliance_holds(document_id uuid REFERENCES legal_documents(id),held_until timestamp NOT NULL);
      CREATE TABLE delivery_issues(delivery_job_id bigint REFERENCES delivery_jobs(id),status text);
      CREATE TABLE delivery_driver_disputes(delivery_job_id bigint REFERENCES delivery_jobs(id),status text);
      CREATE TABLE ccpa_data_requests(user_id uuid REFERENCES users(id),status text);
      CREATE TABLE privacy_erasure_requests(user_id uuid REFERENCES users(id),status text);`);
    for(const name of ['20270101113059_delivery_assignment_messages.sql','20270101113100_delivery_assignment_message_retention.sql','20270101113341_delivery_retention_hold_fences.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
    for(const actor of [customer,driver,stranger,reviewer])await query('INSERT INTO users(id) VALUES($1)',[actor]);
    await query("INSERT INTO legal_documents VALUES($1,7,'data_retention','live',$2,$3,now(),$3,now(),now()-interval '1 day')",[doc,stranger,reviewer]);
    await query("INSERT INTO legal_document_versions VALUES($1,7,'live',now(),now()-interval '1 day')",[doc]);
    for(const j of [1,2,3]){await query("INSERT INTO delivery_jobs VALUES($1,$2,$3,NULL,'assigned')",[j,customer,driver]);await query("INSERT INTO delivery_assignment_reservations VALUES($1,$1,$2,'active')",[j,driver]);}
    const a=await send(1,1,'Pinned delivery text'),aId=a.message.id;
    expect((await query('SELECT retention_document_id,retention_document_version,retention_days FROM delivery_assignment_messages WHERE id=$1',[aId])).rows[0]).toEqual({retention_document_id:doc,retention_document_version:7,retention_days:1});
    expect((await exported(driver))[0].content).toBe('Pinned delivery text');
    await finish(1,1);
    await expect(query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW(),retention_erased_at=NOW() WHERE id=$1',[aId])).rejects.toMatchObject({code:'23514'});
    expect((await chat.read(db,{jobId:'1',actorId:driver,env})).available).toBe(false);
    expect((await exported(driver))[0].content).toBe('Pinned delivery text');
    expect(await exported(stranger)).toEqual([]);
    await expect(exported(driver,env,{allowReceived:false})).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    await expect(exported(driver,env,{impersonated:true})).rejects.toMatchObject({code:'delivery_chat_export_subject_required'});
    await expect(exported(driver,off)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    await query("UPDATE legal_documents SET status='archived' WHERE id=$1",[doc]);
    await expect(exported(driver)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE legal_documents SET status='live' WHERE id=$1",[doc]);
    await query('INSERT INTO user_blocks VALUES($1,$2)',[customer,driver]);
    await expect(exported(driver)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    await query('DELETE FROM user_blocks');
    // Unreviewed legacy writes receive no pin, never become automatically exported or erased.
    const legacy=await send(2,2,'Legacy unpinned',off);await finish(2,2);
    expect((await query('SELECT retention_document_id FROM delivery_assignment_messages WHERE id=$1',[legacy.message.id])).rows[0].retention_document_id).toBeNull();
    await expect(exported(driver)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    await query('DELETE FROM delivery_assignment_messages WHERE id=$1',[legacy.message.id]); // synthetic fixture reset only
    // Exact, aged test message encrypted for its immutable original binding.
    const agedId=uuid(),messageId=uuid(),binding=[agedId,3,3,customer,driver,customer,messageId].join(':');
    const ciphertext=ring.encryptValue('Expired fixture',{purpose:'messaging',table:'delivery_assignment_messages',column:'body_encrypted',rowId:binding},env);
    await query(`INSERT INTO delivery_assignment_messages(id,delivery_job_id,reservation_id,customer_user_id,driver_user_id,sender_user_id,client_message_id,body_encrypted,created_at,retention_document_id,retention_document_version,retention_days)
      VALUES($1,3,3,$2,$3,$2,$4,$5,now()-interval '2 days',$6,7,1)`,[agedId,customer,driver,messageId,ciphertext,doc]);
    expect(await retention.sweep(db,{env})).toBe(0);await finish(3,3);
    await expect(exported(driver)).rejects.toMatchObject({code:'delivery_chat_export_scope_review_required'});
    await query("INSERT INTO delivery_issues VALUES(3,'open')");expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE delivery_issues SET status='resolved'");
    await query("INSERT INTO delivery_driver_disputes VALUES(3,'under_review')");expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE delivery_driver_disputes SET status='resolved'");
    await query("INSERT INTO ccpa_data_requests VALUES($1,'awaiting_user')",[driver]);expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE ccpa_data_requests SET status='completed'");
    await query("INSERT INTO privacy_erasure_requests VALUES($1,'blocked')",[customer]);expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE privacy_erasure_requests SET status='completed'");
    // An older writer cannot silently omit the tombstone or impersonate
    // an opted-in worker. A policy-level legal hold still prevails even
    // when a request supplies the exact transaction-local scope marker.
    await expect(query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW() WHERE id=$1',[agedId])).rejects.toMatchObject({code:'23514'});
    await expect(query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW(),retention_erased_at=NOW() WHERE id=$1',[agedId])).rejects.toMatchObject({code:'23514'});
    await query("INSERT INTO legal_compliance_holds VALUES($1,now()+interval '1 day')",[doc]);
    expect(await retention.sweep(db,{env})).toBe(0);
    await query('BEGIN');
    try {
      await query("SELECT set_config('oxsteed.delivery_assignment_retention_scope',$1,true)",[[doc,7,1].join(':')]);
      await expect(query('UPDATE delivery_assignment_messages SET body_encrypted=NULL,erased_at=NOW(),retention_erased_at=NOW() WHERE id=$1',[agedId])).rejects.toMatchObject({code:'23514'});
    } finally { await query('ROLLBACK'); }
    await query("UPDATE legal_compliance_holds SET held_until=now()-interval '1 day'");
    await query("UPDATE ccpa_data_requests SET status='awaiting_user'");
    expect(await retention.sweep(db,{env})).toBe(0);
    await query("UPDATE ccpa_data_requests SET status='completed'");
    expect(await retention.sweep(db,{env:off})).toBe(0);expect(await retention.sweep(db,{env})).toBe(1);expect(await retention.sweep(db,{env})).toBe(0);
    const {rows:[erased]}=await query('SELECT body_encrypted,erased_at,retention_erased_at FROM delivery_assignment_messages WHERE id=$1',[agedId]);expect(erased.body_encrypted).toBeNull();expect(erased.retention_erased_at).toEqual(erased.erased_at);expect(erased.retention_erased_at).toBeTruthy();
    const received=await exported(driver);expect(received.map(x=>x.content)).toEqual(['Pinned delivery text']);expect(received.retentionErasedCount).toBe(1);expect(await exported(stranger)).toEqual([]);
    await expect(query('UPDATE delivery_assignment_messages SET retention_days=2 WHERE id=$1',[aId])).rejects.toMatchObject({code:'23514'});
    await expect(query('UPDATE delivery_assignment_messages SET body_encrypted=$2,erased_at=NULL,retention_erased_at=NULL WHERE id=$1',[agedId,ciphertext])).rejects.toMatchObject({code:'23514'});
  }finally{ring.resetKeyringCacheForTests();await pg.close();}
},60000);
