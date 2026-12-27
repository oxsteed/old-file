'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');
const {AppError}=require('../../middleware/errorHandler');

/** Current registered identity under the caller's existing redemption txn.
 * Lock order is user first, then invitation. An explicitly user-bound invite
 * cannot be rebound by asserting the same email on another account.
 */
async function lockInviteAccount(client,userId){
 const {rows:[raw]}=await client.query(`SELECT id, ${contactRead.project(['email'])}, email_verified, is_active
   FROM users WHERE id = $1 AND deleted_at IS NULL AND is_active = TRUE FOR SHARE`,[userId]);
 if(!raw||raw.is_active!==true)return null;
 try {
   const user=contactRead.hydrate(raw,['email']);
   return {id:user.id,email:String(user.email||'').trim().toLowerCase(),verified:user.email_verified===true};
 } catch (_) { return null; }
}

async function selectInviteTargets(client,cleanUserIds,cleanEmails){
 const targets=[];
 if(cleanUserIds.length){
   const {rows}=await client.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])}, preferred_language FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL FOR SHARE`:'SELECT id, email, preferred_language FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL',[cleanUserIds]);
   if(rows.length!==cleanUserIds.length)throw new AppError('One or more users were not found.',400,'invite_user_not_found');
   for(const raw of rows){const u=contactRead.hydrate(raw,['email']);targets.push({email:u.email?String(u.email).toLowerCase():null,userId:u.id,language:u.preferred_language});}
 }
 if(cleanEmails.length){
   const indexes=contactRead.encrypted?cleanEmails.map(email=>contactRead.emailLookup(email).params[0]):null;
   const {rows}=await client.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])}, preferred_language FROM users WHERE email_blind_index = ANY($1::text[]) AND deleted_at IS NULL FOR SHARE`:'SELECT id, lower(email) AS email, preferred_language FROM users WHERE lower(email) = ANY($1::text[]) AND deleted_at IS NULL',[indexes||cleanEmails]);
   const byEmail=new Map();
   for(const raw of rows){
     const u=contactRead.hydrate(raw,['email']);
     const address=contactRead.encrypted?String(u.email||'').trim().toLowerCase():u.email;
     if(contactRead.encrypted&&(!cleanEmails.includes(address)||byEmail.has(address)))throw new AppError('Invite target contact unavailable.',503,'user_contact_unavailable');
     byEmail.set(address,u);
   }
   for(const email of cleanEmails){
     if(targets.some(t=>t.email===email))continue;
     const u=byEmail.get(email);
     targets.push({email,userId:u?.id||null,language:u?.preferred_language||null});
   }
 }
 return targets;
}

module.exports={lockInviteAccount,selectInviteTargets};
