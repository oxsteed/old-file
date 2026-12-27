'use strict';
const nameActivation=require('./creditPayoutBankNameActivation');
const name=require('./creditPayoutBankNameEncryption');
const codeActivation=require('./creditPayoutBankCodeActivation');
const code=require('./creditPayoutBankCodeEncryption');
// Independent source gates, one coordinated destination writer after the
// actual legacy insert and before any review/verification queue side effect.
function prepare(){
  return {nameKeys:nameActivation.dualWrite?name.prepareKeys():null,
    codeKeys:codeActivation.dualWrite?code.prepareKeys():null};
}
async function persist(client,row,userId,{nameKeys,codeKeys}){
  if(nameKeys)await name.persistNew(client,{id:row.id,user_id:row.user_id,bank_name:row.bank_name},userId,nameKeys);
  if(codeKeys)await code.persistNew(client,row.id,userId,codeKeys);
}
module.exports={prepare,persist};
