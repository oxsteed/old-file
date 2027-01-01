import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {buildInvoiceDraftAmounts:server}=require('../../server/utils/businessInvoiceDraftTerms.js');
test('client/server invoice terms are exact across currencies, half-up rounds and refuse ambiguous input',async()=>{
 const bundle=await build({entryPoints:[fileURLToPath(new URL('../src/components/businessHub/finance/invoiceDraftTerms.js',import.meta.url))],bundle:true,format:'esm',platform:'node',write:false});
 const {buildInvoiceDraftAmounts:client}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'));
 for(const [rows,tax,code,total] of [
  [[{description:'Zero',quantity:0,unit_price:'20.00'},{description:'Fraction',quantity:'1.5',unit_price:'10.01'}],10,'HTG',16.52],
  [[{description:'Goods',quantity:2,unit_price:'100'},{description:'Discount',type:'discount',quantity:1,unit_price:10},{description:'Fee',type:'fee',quantity:1,unit_price:5}],10,'JPY',214],
  [[{description:'Half',quantity:1,unit_price:'1.20'}],10,'KWD',1.32],
 ]){const result=server(rows,tax,code);assert.equal(result.total,total);assert.deepEqual(client(rows,tax,code),result);}
 for(const [rows,tax,code] of [
 [[{description:'Blank',quantity:1,unit_price:''}],0,'USD'],
 [[{description:'Missing quantity',quantity:'',unit_price:1}],0,'USD'],
 [[{description:'Extra precision',quantity:1,unit_price:'0.001'}],0,'KWD'],
 [[{description:'Unsupported fraction',quantity:1,unit_price:'1.5'}],0,'JPY'],
 [[{description:'Tax invalid',quantity:1,unit_price:1}],101,'USD'],
 [[{description:'No currency',quantity:1,unit_price:1}],0,null],
 ]){assert.throws(()=>server(rows,tax,code));assert.throws(()=>client(rows,tax,code));}
});
