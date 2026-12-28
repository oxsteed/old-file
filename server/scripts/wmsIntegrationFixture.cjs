'use strict';
// Only disposable, in-process bindings. Never read a real key or create a pool here.
const assert = require('node:assert/strict');
assert.equal(process.env.NODE_ENV,'test');
const crypto = require('node:crypto');
const id = crypto.randomUUID;
function stub(name,exports) {
  const path = require.resolve(name);
  require.cache[path] = {id:path,filename:path,loaded:true,exports};
}
stub('../db',{query:()=>{throw Error('unexpected application DB');}});
stub('../utils/logger',new Proxy({},{get:()=>()=>{}}));
stub('../utils/encryption',{});
stub('../services/oxsteedCreditService',{SUPPORTED_CREDIT_CURRENCIES:['HTG','USD']});

function connection(provider) {
  const connectionId = id();
  const secret = {inbound:crypto.randomBytes(32).toString('hex'),outbound:crypto.randomBytes(32).toString('hex')};
  const resolve = ({direction}) => ({direction,connectionId,provider,secret:secret[direction]});
  function signed(text,delivery=id(),timestamp=String(Math.floor(Date.now()/1000))) {
    const raw = Buffer.from(text);
    const mac = crypto.createHmac('sha256',secret.inbound);
    const headers = provider === 'shopify' ? {
      'content-type':'application/json','x-shopify-webhook-id':delivery,'x-shopify-topic':'orders/create',
      'x-shopify-shop-domain':'demo-shop.myshopify.com','x-shopify-hmac-sha256':mac.update(raw).digest('base64'),
    } : {
      'content-type':provider === 'x12' ? 'application/edi-x12' : 'application/json',
      'x-oxsteed-delivery-id':delivery,'x-oxsteed-timestamp':timestamp,
      'x-oxsteed-signature':'sha256='+mac.update('wms.v1\n'+provider+'\n'+connectionId+'\n'+delivery+'\n'+timestamp+'\n')
        .update(raw).digest('hex'),
    };
    return [connectionId,headers,raw];
  }
  function authentic({body,headers}) {
    return headers['X-OxSteed-Signature'] === 'sha256='+crypto.createHmac('sha256',secret.outbound).update(body).digest('hex');
  }
  return {provider,connectionId,resolve,signed,authentic};
}
const erpText = JSON.stringify({version:1,type:'order.created',reference:'ERP1',
  lines:[{item:'PART1',units:'9007199254740993',uom:'EA'}]});
const shopText = '{"id":9007199254740993,"admin_graphql_api_id":"gid://shopify/Order/9007199254740993",'+
  '"line_items":[{"variant_id":9007199254740995,"quantity":2}],"customer":{"name":"DISCARD-ME"}}';
const docs = {
  '850':['PO','BEG*00*SA*PO1**20300430','PO1*1*2*EA***VN*PART1','CTT*1'],
  '856':['SH','BSN*00*SEND1*20300430*1300','HL*1**S','HL*2*1*O','PRF*PO1','HL*3*2*I','LIN**VN*PART1','SN1**2*EA','CTT*3'],
  '940':['OW','W05*N*WH1','LX*1','W01*2*EA**VN*PART1'],
  '945':['SW','W06*F*WH1*20300430*PACK1','LX*1','W12*CC*2*2**EA**VN*PART1'],
};
function interchange(kind) {
  const [group,...items] = docs[kind];
  const control = kind.padStart(9,'0');
  const sender = 'VENDOR'.padEnd(15), recipient = 'OPERATOR'.padEnd(15);
  return ['ISA*00*          *00*          *ZZ*'+sender+'*ZZ*'+recipient+'*300430*1300*U*00401*'+control+'*0*T*:',
    'GS*'+group+'*VENDOR*OPERATOR*20300430*1300*1*X*004010','ST*'+kind+'*0100',...items,
    'SE*'+(items.length+2)+'*0100','GE*1*1','IEA*1*'+control].join('~')+'~';
}
module.exports = {connection,id,erpText,shopText,interchange};
