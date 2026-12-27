'use strict';
const {mockQuery,resetMocks}=require('./setup');
const graph=require('../services/customer360Links');
const MOD=process.env.PGLITE_MODULE;
(MOD?test:test.skip)('actual legacy Customer360 graph masks canonical email before response, no escaped replacement literal',async()=>{
 const {PGlite}=require(MOD),pg=new PGlite();
 const a='10000000-0000-4000-8000-000000000001',b='10000000-0000-4000-8000-000000000002';
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,email text,created_at timestamptz,is_suspended boolean,role text,deleted_at timestamptz);CREATE TABLE customer_identity_signals(user_id uuid,kind text,value_hash text,last_seen_at timestamptz)');
  await pg.query("INSERT INTO users VALUES($1,'A','B','a@example.test',NOW(),false,'customer',NULL),($2,'C','D','contact@example.invalid',NOW(),false,'customer',NULL)",[a,b]);
  await pg.query("INSERT INTO customer_identity_signals VALUES($1,'address','fixture-hash',NOW()),($2,'address','fixture-hash',NOW())",[a,b]);
  resetMocks();mockQuery.mockImplementation((q,p)=>pg.query(q,p));
  const result=await graph.graph(a,['address']);
  expect(result.nodes).toHaveLength(1);
  expect(result.nodes[0].emailMasked).toBe('c***@example.invalid');
  expect(JSON.stringify(result)).not.toContain('contact@example.invalid');
 }finally{await pg.close();}
},30000);
