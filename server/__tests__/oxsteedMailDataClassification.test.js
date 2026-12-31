'use strict';
const registry=require('../security/dataClassificationRegistry.json');
const {classifyColumn}=require('../security/dataClassification');
test('Mail destination/receiving data stays encrypted, assistance and viewing secrets stay hashed; no new plaintext debt',()=>{
  const fields=[
    ['public.logistics_shipments','mail_destination_ciphertext','S2','encrypted','text'],
    ['public.oxsteed_mail_delivery_preferences','destination_ciphertext','S2','encrypted','text'],
    ['public.oxsteed_mail_delivery_routes','community_point_ciphertext','S2','encrypted','text'],
    ['public.oxsteed_mail_forward_routes','facility_address_ciphertext','S3','encrypted','text'],
    ['public.oxsteed_mail_assisted_sessions','claim_hash','S1','hashed','bytea'],
    ['public.oxsteed_mail_digital_tickets','token_hash','S1','hashed','text'],
  ];
  for(const [table,column,classification,protection,type] of fields){
    expect(registry.tables[table][column].slice(0,2)).toEqual([classification,protection]);
    expect(classifyColumn(table,column,type)).toMatchObject({class:classification,protection});
    expect(registry.debtBaseline).not.toContain(table+'.'+column);
  }
  expect(registry.header.summary.byProtection['plaintext-debt']).toBe(5600);
  expect(registry.debtBaseline.filter(key=>key.startsWith('public.oxsteed_mail_')||key.startsWith('public.logistics_shipments.mail_'))).toEqual([]);
});
