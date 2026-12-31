'use strict';

const { generateKeyPairSync, createHash, randomBytes } = require('node:crypto');
const rules = require('../services/creditPrint/rules');
const reservations = require('../services/creditPrint/reservations');
const { verifyReservation, terms } = require('../scripts/printed-credit-pad.cjs');

test('Verify, the Credit API and the managed pad agree on real signatures and scoped device access',async()=>{
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  const previous={};
  const token=randomBytes(32).toString('base64url');
  const id=n=>'22222222-2222-4222-8222-'+String(n).padStart(12,'0');
  const terminal={id:'pad',name:'Example',cashierId:id(1),participantId:id(2),
    padHash:createHash('sha256').update(token).digest('hex')};
  const config={
    VERIFY_CREDENTIAL_PRIVATE_KEY_PEM:privateKey.export({type:'pkcs8',format:'pem'}),
    VERIFY_CREDENTIAL_PUBLIC_KEY_PEM:publicKey.export({type:'spki',format:'pem'}),
    OXSTEED_PRINT_TERMINALS:JSON.stringify([terminal])
  };
  try {
    for(const [key,value] of Object.entries(config)) {
      previous[key]=process.env[key];
      process.env[key]=value;
    }
    const db={query:async()=>({rows:[]})};
    expect((await rules.padFor(db,token)).id).toBe('pad');
    await expect(rules.padFor(db,randomBytes(32).toString('base64url'))).rejects.toThrow();
    const e={id:id(3),version:3,state:'active',expires_at:new Date(Date.now()+60000)};
    const qr=rules.signEdition(e);
    rules.canSpend(e,rules.decodeEdition(qr));
    const s={id:id(4),edition_id:e.id,hold_id:'100',terminal_id:'pad',state:'confirm',
      merchant_name:'Example',amount_minor:850,currency_code:'HTG',expires_at:e.expires_at,hold_status:'active',hold_expires_at:e.expires_at};
    const receipt=reservations.signed(s);
    expect(receipt.state).toBe('reserved');
    expect(()=>rules.decodeEdition(receipt.ticket)).toThrow();
    expect(()=>reservations.verifyTicket(s,qr)).toThrow();
    const queued={...terms(receipt),ticket:receipt.ticket};
    verifyReservation(queued,'pad',publicKey);
    reservations.verifyTicket(s,queued.ticket);
    expect(()=>verifyReservation(queued,'different',publicKey)).toThrow();
    expect(()=>verifyReservation({...queued,amountMinor:1},'pad',publicKey)).toThrow();
    expect(()=>reservations.verifyTicket({...s,hold_id:'101'},queued.ticket)).toThrow();
    const altered='x'+queued.ticket;
    expect(()=>verifyReservation({...queued,ticket:altered},'pad',publicKey)).toThrow();
    expect(()=>reservations.verifyTicket(s,altered)).toThrow();
  } finally {
    for(const [key,value] of Object.entries(previous)) {
      if(value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
  }
});
