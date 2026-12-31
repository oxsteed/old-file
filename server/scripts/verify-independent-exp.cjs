'use strict';
// Run only on a disposable cloned database. Synthetic fixtures, no external calls.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const url=new URL(process.env.DATABASE_URL);
assert.equal(process.env.NODE_ENV,'test');
assert.ok(['postgres:','postgresql:'].includes(url.protocol));
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.username,'oxsteed');
assert.ok(/^\/exp_audit_[a-f0-9]{16}$/.test(url.pathname),'Dedicated disposable database required');
assert.ok(!url.hash && [...url.searchParams].every(([k,v])=>k==='sslmode'&&v==='disable') && url.searchParams.getAll('sslmode').length<=1);
const expectedDatabase=url.pathname.slice(1);
const db=require('../db'),learn=require('../controllers/learnController'),media=require('../controllers/mediaController');
const one=async(sql,args=[]) => (await db.query(sql,args)).rows[0];
async function invoke(fn,user,params={},body={},query={}){
 let status=200,payload,error;
 const res={status(s){status=s;return this;},json(v){payload=v;return this;},set(){return this;},setHeader(){return this;}};
 await fn({user:user?{id:user,role:'customer'}:null,params,body,query,headers:{},get(){return null;}},res,e=>{error=e});
 return {status:error?.statusCode||error?.status||status,payload,error:error?.code||null};
}
async function user(verified=false){
 const id=crypto.randomUUID();
 await db.query("INSERT INTO users(id,email,password_hash,first_name,last_name,is_verified,is_active) VALUES($1,$2,'fixture','Synthetic','Audit',$3,TRUE)",[id,id+'@example.invalid',verified]);
 if(verified){await db.query('INSERT INTO helper_profiles(user_id) VALUES($1)',[id]);await db.query("UPDATE users SET didit_status='verified',didit_verified_at=NOW() WHERE id=$1",[id]);}
 return id;
}
async function main(){
 assert.equal((await one("SELECT current_database() AS name")).name,expectedDatabase);
 const a=await user(),b=await user(),cat='exp-'+crypto.randomUUID(),slug=cat;
 const ids=[cat+'-1',cat+'-2',cat+'-3'];
 await db.query("INSERT INTO learn_programs(slug,category) VALUES($1,$1)",[cat]);
 for(const id of ids)await db.query("INSERT INTO learn_guides(id,title,category,status) VALUES($1,'Synthetic',$2,'published')",[id,cat]);
 assert.equal((await invoke(learn.enrollInProgram,a,{slug})).payload.enrollment.totalGuides,3);
 assert.equal((await invoke(learn.recordCompletion,a,{}, {guide_id:ids[0]})).payload.xp_awarded,10);
 const mid=await invoke(learn.listMyEnrollments,a);
 assert.equal(mid.payload.enrollments[0].status,'enrolled');
 const results=await Promise.all(ids.slice(1).map(guide_id=>invoke(learn.recordCompletion,a,{}, {guide_id})));
 assert(results.every(r=>r.status===200));
 assert.equal((await invoke(learn.listMyEnrollments,a)).payload.enrollments[0].status,'completed');
 assert.equal((await one("SELECT count(*)::int n FROM skill_badges WHERE user_id=$1 AND category=$2",[a,cat])).n,1);
 for(const guide_id of ids)assert.equal((await invoke(learn.recordCompletion,b,{}, {guide_id})).status,200);
 assert.equal((await invoke(learn.enrollInProgram,b,{slug})).payload.enrollment.status,'completed');
 console.log('EXP001–003 dynamic curriculum, concurrent completion and precompleted enrollment PASS');
 const draft=cat+'-draft';
 await db.query("INSERT INTO learn_guides(id,title,category,status) VALUES($1,'Draft',$2,'draft')",[draft,cat]);
 assert.equal((await invoke(learn.recordCompletion,a,{}, {guide_id:draft})).status,400);
 assert.equal((await invoke(learn.recordView,a,{}, {guide_id:ids[0]})).payload.recorded,true);
 assert.equal((await invoke(learn.recordView,a,{}, {guide_id:draft})).payload.recorded,false);
 // Inject synthetic, single-guide database fault to verify transaction rollback.
 const failId=cat+'-xp';
 await db.query("INSERT INTO learn_guides(id,title,category,status) VALUES($1,'XP fault probe',$2,'published')",[failId,cat]);
 await db.query("CREATE OR REPLACE FUNCTION exp_probe_xp_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic XP fault'; END $$");
 await db.query("CREATE TRIGGER exp_probe_xp_fault BEFORE INSERT ON pulse_score_events FOR EACH ROW EXECUTE FUNCTION exp_probe_xp_fault()");
 try {
  assert.equal((await invoke(learn.recordCompletion,a,{}, {guide_id:failId})).status,500);
  assert.equal((await one('SELECT count(*)::int n FROM user_guide_completions WHERE user_id=$1 AND guide_id=$2',[a,failId])).n,0);
 } finally {await db.query('DROP TRIGGER exp_probe_xp_fault ON pulse_score_events');await db.query('DROP FUNCTION exp_probe_xp_fault()');}
 assert.equal((await invoke(learn.recordCompletion,a,{}, {guide_id:failId})).payload.xp_awarded,10);
 assert.equal((await invoke(learn.recordCompletion,a,{}, {guide_id:failId})).payload.xp_awarded,0);
 console.log('EXP004–006 unpublished rejection, dynamic views and XP rollback/retry PASS');
 const v=(await one("INSERT INTO learn_guide_videos(guide_id,video_url) VALUES($1,'https://example.invalid/video') RETURNING id",[ids[0]])).id;
 for(const voted of [true,true,false,false]){
  const r=await invoke(learn.toggleVideoVote,a,{videoId:v},{voted});
  assert.equal(r.payload.voted,voted);assert.equal(r.payload.votes,voted?1:0);
 }
 console.log('EXP007 explicit vote replay/reversal PASS');
 const p=await user(true);
 const d=await invoke(media.createPost,p,{}, {body:'Synthetic media draft',draft:true});
 assert.equal(d.status,201,JSON.stringify(d));
 const postId=d.payload.post.id;
 const pub=await invoke(media.publishPost,p,{id:postId});assert.equal(pub.status,200,JSON.stringify(pub));
 for(const [action,field] of [['toggleLike','liked'],['toggleBookmark','bookmarked'],['toggleRepost','reposted']]){
   // Own post: no external notification.
   for(const state of [true,true,false,false]){
     const r=await invoke(media[action],p,{id:postId},{[field]:state});assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.payload[field],state);
   }
 }
 console.log('EXP014 desired-state engagement replay/reversal PASS');
 const child=await invoke(media.createPost,p,{}, {body:'Synthetic reply',parent_id:postId});assert.equal(child.status,201,JSON.stringify(child));
 await db.query('UPDATE media_posts SET deleted_at=NOW() WHERE id=$1',[postId]);
 const denied=await invoke(media.publishPost,p,{id:child.payload.post.id});
 assert.equal(denied.status,409,JSON.stringify(denied));
 assert.equal((await one('SELECT visibility FROM media_posts WHERE id=$1',[child.payload.post.id])).visibility,'unlisted');
 console.log('EXP013 removed parent remains private draft PASS');
 const space=(await one("INSERT INTO media_communities(slug,title) VALUES($1,'Synthetic') RETURNING id",[cat])).id;
 const spaceDraft=await invoke(media.createPost,p,{}, {body:'Synthetic space post',draft:true,community_id:space});
 assert.equal(spaceDraft.status,201,JSON.stringify(spaceDraft));
 await db.query("UPDATE media_communities SET status='paused' WHERE id=$1",[space]);
 assert.equal((await invoke(media.publishPost,p,{id:spaceDraft.payload.post.id})).status,409);
 assert.equal((await invoke(media.createPost,p,{}, {body:'Synthetic space post again',community_id:space})).status,400);
 const nearby=await invoke(media.createPost,p,{}, {body:'Synthetic nearby post',draft:true});
 assert.equal(nearby.status,201);
 await db.query("UPDATE users SET city='Synthetic City',state='OH' WHERE id=$1",[p]);
 const updated=await invoke(media.updateDraft,p,{id:nearby.payload.post.id},{body:'Synthetic nearby post',destination:'nearby'});
 assert.equal(updated.status,200,JSON.stringify(updated));
 const shown=await invoke(media.publishPost,p,{id:nearby.payload.post.id});
 assert.equal(shown.status,200,JSON.stringify(shown));
 assert.equal((await one('SELECT location_city FROM media_posts WHERE id=$1',[nearby.payload.post.id])).location_city,'Synthetic City');
 console.log('EXP012 paused space rejected, EXP015 repaired nearby profile PASS');
 const actor=(await one("SELECT actor_id FROM media_posts WHERE id=$1",[nearby.payload.post.id])).actor_id;
 await db.query(`INSERT INTO media_posts(actor_id,body,visibility,processing_status) SELECT $1,'Synthetic saved post '||g,'public','ready' FROM generate_series(1,51) g`,[actor]);
 await db.query("INSERT INTO media_bookmarks(post_id,user_id) SELECT id,$2 FROM media_posts WHERE actor_id=$1 AND body LIKE 'Synthetic saved post %'",[actor,p]);
 const pg1=await invoke(media.getBookmarks,p,{}, {},{limit:'50'});
 const pg2=await invoke(media.getBookmarks,p,{}, {},{limit:'50',cursor:pg1.payload.next_cursor});
 assert.equal(pg1.payload.posts.length,50);assert.equal(pg2.payload.posts.length,1);assert.equal(pg2.payload.has_more,false);
 assert.equal(new Set([...pg1.payload.posts,...pg2.payload.posts].map(x=>x.id)).size,51);
 console.log('EXP011 51 saved items across two pages PASS');
 const assessment=require('../controllers/learnerAssessmentController');
 const match=(await one("INSERT INTO learner_mentor_matches(learner_id,mentor_id) VALUES($1,$2) RETURNING id",[a,b])).id;
 const consent=(await one("INSERT INTO learner_mentor_consents(learner_id,mentor_id,scope) VALUES($1,$2,ARRAY['submissions']) RETURNING id",[a,b])).id;
 const skill=cat+'-skill',rubric=(await one("INSERT INTO learner_assessment_rubrics(skill_name) VALUES($1) RETURNING id",[skill])).id;
 const levels=[{label:'Low',description:'First level'},{label:'High',description:'Second level'}];
 const criterion=(await one("INSERT INTO learner_assessment_rubric_criteria(rubric_id,position,name,levels) VALUES($1,0,'Synthetic',$2) RETURNING id",[rubric,JSON.stringify(levels)])).id;
 const aid=(await one("INSERT INTO learner_skill_assessments(learner_id,assessor_id,match_id,skill_name,rubric_id) VALUES($1,$2,$3,$4,$5) RETURNING id",[a,b,match,skill,rubric])).id;
 const blocker=await db.connect();
 try{
   await blocker.query('BEGIN');
   await blocker.query("UPDATE learner_mentor_consents SET status='revoked',revoked_at=NOW() WHERE id=$1",[consent]);
   const pending=invoke(assessment.recordDecision,b,{id:aid},{outcome:'proficient',levels:{[criterion]:'High'},note:'Synthetic assessment'});
   await new Promise(r=>setTimeout(r,100));await blocker.query('COMMIT');
   const refused=await pending;
   assert.equal(refused.status,409,JSON.stringify(refused));assert.equal(refused.payload.code,'consent_required');
 }finally{await blocker.query('ROLLBACK').catch(()=>{});blocker.release();}
 assert.equal((await one('SELECT count(*)::int n FROM learner_assessment_decisions WHERE assessment_id=$1',[aid])).n,0);
 assert.equal((await invoke(assessment.updateRubric,a,{id:rubric},{criteria:[{name:'Changed',levels}]})).status,409);
 console.log('EXP008 consent revoke race denial, EXP009 in-use rubric denial PASS');
}
main().catch(err=>{console.error(err);process.exitCode=1;}).finally(()=>db.end());
