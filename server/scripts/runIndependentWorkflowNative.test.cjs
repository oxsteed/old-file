'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {main}=require('./runIndependentWorkflowNative.cjs');
const good='postgresql://oxsteed@127.0.0.1:5432/credit_statement_test?sslmode=disable';
test('random dedicated clone per lane, drop only created databases',async()=>{
 const queries=[],files=[];
 class Client{async connect(){}async query(q){queries.push(q)}async end(){}}
 await main({raw:good,nodeEnv:'test',Client,suffix:()=> '0123456789abcdef',execute:async(f,u)=>files.push([f,u.pathname])});
 assert.equal(files.length,5);
 for(const [_,name] of files){assert.ok(queries.includes('CREATE DATABASE "'+name.slice(1)+'" TEMPLATE credit_statement_test'));assert.ok(queries.includes('DROP DATABASE "'+name.slice(1)+'"'));}
 assert.equal(queries.length,10);
});
test('reject non-test mode, remote DB or connection overrides before connecting',async()=>{
 class Client{constructor(){throw Error('must not connect')}}
 for(const [raw,nodeEnv] of [[good,'production'],[good.replace('127.0.0.1','example.invalid'),'test'],[good+'&host=example.invalid','test']]){
  await assert.rejects(main({raw,nodeEnv,Client}),err=>!err.message.includes('must not connect'));
 }
});
test('failed child still drops only its created clone and stops',async()=>{
 const queries=[];class Client{async connect(){}async query(q){queries.push(q)}async end(){}}
 await assert.rejects(main({raw:good,nodeEnv:'test',Client,suffix:()=> '0123456789abcdef',execute:async()=>{throw Error('test failure')}}),/test failure/);
 assert.deepEqual(queries,['CREATE DATABASE "fin_data_0123456789abcdef" TEMPLATE credit_statement_test','DROP DATABASE "fin_data_0123456789abcdef"']);
});
