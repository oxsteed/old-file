'use strict';
// Synthetic test fixtures only. Call at an explicit fixture seeding site,
// never from a global DB/mock interceptor. The real application writer
// authenticates canonical contact pairs with the fixture user's UUID and
// the existing isolated test key environment.
const {userContactColumns}=require('../../security/contactFields');
function canonicalFixtureContact(id,email,phone=null){
 if(process.env.NODE_ENV!=='test'||typeof id!=='string'||
   !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)||
   typeof email!=='string'||!email) throw new Error('Canonical fixture contact refused');
 return userContactColumns(id,{email,phone});
}
function fixtureContactParams(id,email,phone=null){
 const pair=canonicalFixtureContact(id,email,phone);
 return [pair.email_encrypted,pair.email_blind_index,pair.phone_encrypted,pair.phone_blind_index];
}
module.exports={canonicalFixtureContact,fixtureContactParams};
