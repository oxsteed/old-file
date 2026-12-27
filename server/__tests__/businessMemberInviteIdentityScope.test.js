'use strict';
const {mockQuery,resetMocks}=require('./setup');
const ctrl=require('../controllers/businessMembersController');
const {generateUserId}=require('../security/contactFields');
const actor=generateUserId(),other=generateUserId(),email='same@example.test',inviteId='42';
const req={user:{id:actor,email,email_verified:true},params:{id:inviteId},headers:{}};
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
function fixture({bound=other,verified=true,currentEmail=email,active=true}={}){
 mockQuery.mockImplementation(async(sql,params)=>{
  if(sql.includes('FROM users WHERE id')&&sql.includes('FOR SHARE'))return{rows:[{id:actor,email:currentEmail,email_verified:verified,is_active:active}]};
  if(sql.includes('FROM business_members')&&sql.includes('rehire_owner_approval_required'))return{rows:[]};
  if(sql.includes('UPDATE business_members')&&sql.includes("SET status      = 'active'")){
   const allowed=bound===params[0]||(!sql.includes('member_id IS NULL')||bound===null)&&params[2]===email;
   return{rows:allowed?[{id:inviteId,member_id:actor,business_id:17,role:'representative'}]:[]};
  }
  if(sql.includes('FROM business_members bm')&&sql.includes("bm.status    = 'pending'")){
   const allowed=bound===params[0]||(!sql.includes('bm.member_id IS NULL')||bound===null)&&params[1]===email;
   return{rows:allowed?[{id:inviteId}]:[]};
  }
  if(sql.includes('UPDATE business_members')&&sql.includes("SET status = 'revoked'")){
   const allowed=bound===params[1]||(!sql.includes('member_id IS NULL')||bound===null)&&params[2]===email;
   return{rows:allowed?[{id:inviteId,business_id:17,role:'representative',invite_email:email}]:[]};
  }
  return{rows:[]};
 });
}
beforeEach(()=>resetMocks());
test('matching asserted email cannot list, accept, or decline invitation bound to a different member ID',async()=>{
 fixture();let r=res();await ctrl.listMyInvitations(req,r);expect(r.json.mock.calls[0][0].invitations).toEqual([]);
 resetMocks();fixture();r=res();await ctrl.acceptInvitation(req,r);expect(r.status).toHaveBeenCalledWith(404);
 resetMocks();fixture();r=res();await ctrl.declineInvitation(req,r);expect(r.status).toHaveBeenCalledWith(404);
});
test('current verification and address rechecked for unbound invite, explicit bound ID remains legitimate',async()=>{
 for(const opts of [{bound:null,verified:false},{bound:null,currentEmail:'new@example.test'},{bound:actor,currentEmail:'new@example.test'}]){
  resetMocks();fixture(opts);const r=res();await ctrl.listMyInvitations(req,r);
  if(!opts.verified&&opts.verified!==undefined)expect(r.status).toHaveBeenCalledWith(403);
  else expect(r.json.mock.calls[0][0].invitations).toHaveLength(opts.bound===actor?1:0);
 }
});
