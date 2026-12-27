'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');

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

module.exports={lockInviteAccount};
