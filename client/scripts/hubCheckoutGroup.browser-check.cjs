'use strict';
// Mounted real ProductMarketplacePage+HubGroupCheckout with synthetic
// endpoints. Native PostgreSQL exercises independent stock and money.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture}=require('./productExploreAcceptance.browser-check.cjs');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ok=data=>({data:{data}}),s1=uid(31),s2=uid(32),gfp='a'.repeat(64);
test('mounted split Hub basket exact review, lost-ACK recovery after reload, independent group history and actor scope',{timeout:90000},async()=>{
 const f=await fixture({hub:true,hubProduct:true,hubGroupProducts:true});const {page,origin}=f;
 const calls=[];let saved=null,postCount=0;const earlierId=uid(190),historicalIds=Array.from({length:19},(_,i)=>uid(100+i));
 const quoteItems=items=>items.map((x,i)=>({productId:x.productId,offerId:uid(41+i),sellerBusinessId:i+1,sellerName:i?'Merchant Two':'Merchant One',stationId:x.stationId,stationName:i?'Station Two':'Station One',productName:i?'Fixture JPY hammer':'Fixture Drill',lot:'LOT'+(i+1),quantity:x.quantity,unitMinor:i?700:500,subtotalMinor:x.quantity*(i?700:500),taxMinor:i?70:0,taxSnapshot:{},totalMinor:x.quantity*(i?700:500)+(i?70:0),currency:'HTG',shippingMinor:0}));
 const fromGroup=(status=false)=>({...saved,orders:saved.orders.map((o,i)=>({...o,state:status?(i?'requested':'allocated'):'requested'}))});
 try{
  await page.exposeFunction('hubRequest',async(method,p,body,actor)=>{
   calls.push([method,p,body,actor]);
   if(p.endsWith('/stations'))return ok(p.includes(uid(11))?[{id:s1,name:'Station One'}]:[{id:s2,name:'Station Two'}]);
   if(method==='POST'&&p.endsWith('/groups/quote')){const items=quoteItems(body.items);return ok({splitMode:'per_listing',currency:'HTG',items,subtotalMinor:items.reduce((n,x)=>n+x.subtotalMinor,0),taxMinor:items.reduce((n,x)=>n+x.taxMinor,0),totalMinor:items.reduce((n,x)=>n+x.totalMinor,0),quoteFingerprint:gfp});}
   if(method==='POST'&&p.endsWith('/groups')){
    postCount++;assert.equal(actor,uid(1));assert.equal(body.confirmed,true);assert.equal(body.quoteFingerprint,gfp);assert.equal(body.totalMinor,1770);
    if(!saved){saved={id:body.requestId,splitMode:'per_listing',currency:'HTG',itemCount:2,totalMinor:1770,subtotalMinor:1700,taxMinor:70,orders:quoteItems(body.items).map((o,i)=>({...o,id:uid(51+i),position:i+1,state:'requested',paymentState:'not_authorized',heldMinor:0,paidMinor:0,refundedMinor:0}))};throw Error('Synthetic lost ACK after commit');}
    assert.equal(body.requestId,saved.id);return ok({...fromGroup(),replayed:true});
   }
   if(method==='GET'&&p.endsWith('/orders'))return ok(actor===uid(1)&&saved?saved.orders.map((o,i)=>({id:o.id,state:i?'requested':'allocated',quantity:o.quantity,product_name:o.productName,station_name:o.stationName,total_minor:String(o.totalMinor),mine:true,checkout_group_id:saved.id,can_cancel_request:i===1,expires_at:new Date(Date.now()+3600000).toISOString()})):[]);
   if(method==='GET'&&saved&&p.endsWith('/groups'))return ok([fromGroup(true),...historicalIds.map(id=>({...fromGroup(true),id}))]);
   if(method==='GET'&&saved&&p.endsWith('/groups?before='+historicalIds.at(-1)))return ok([{...fromGroup(true),id:earlierId}]);
   if(method==='GET'&&saved&&p.endsWith('/groups/'+earlierId))return ok({...fromGroup(true),id:earlierId});
   if(method==='GET'&&saved&&p.endsWith('/groups/'+saved.id)){assert.equal(actor,uid(1));return ok(fromGroup(true));}
   throw Error('Unexpected Hub group command '+p);
  });
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/products');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  const add=async(name,qty)=>{await page.locator('.pcard').filter({hasText:name}).locator('.pcard-btn-cart').click();const c=page.getByRole('region',{name:'Station checkout (HTG)'});await c.waitFor();await c.getByLabel('Quantity').fill(String(qty));await c.getByRole('button',{name:'Add to Hub basket'}).click();};
  await add('Fixture Drill',2);await add('Fixture JPY hammer',1);
  await page.getByRole('button',{name:'Hub basket (2)',exact:true}).click();
  let group=page.getByRole('region',{name:'Grouped Station checkout (HTG)'});await group.waitFor();
  assert.match(await group.innerText(),/Each listing is a separate order/);
  await group.getByRole('group',{name:'Fixture Drill'}).getByLabel('Select pickup Station').selectOption(s1);
  await group.getByRole('group',{name:'Fixture JPY hammer'}).getByLabel('Select pickup Station').selectOption(s2);
  await group.getByRole('button',{name:'Review exact split quote'}).click();
  await group.getByText(/Merchant Two/).waitFor();
  assert.match(await group.innerText(),/17[.,]70/);
  const submit=group.getByRole('button',{name:'Confirm separate order requests'});assert.ok(await submit.isDisabled());
  await group.getByRole('checkbox').check();await submit.click();
  await group.getByRole('button',{name:'Retry exact request'}).waitFor();
  await page.waitForFunction(()=>window.writes.some(x=>x.url.endsWith('/groups')));
  assert.equal(postCount,1);
  // Different actor cannot see the pending receipt or basket; reload in
  // original actor session recovers exact reviewed request payload.
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(2),false));
  assert.equal(await page.getByRole('button',{name:/Hub basket/}).count(),0);
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(1),false));
  await page.reload();await page.getByRole('button',{name:/Hub basket.*Check saved group/}).click();
  group=page.getByRole('region',{name:'Grouped Station checkout (HTG)'});await group.getByRole('button',{name:'Retry exact request'}).click();
  await group.getByText('All order requests saved. Stock and payment are not confirmed.').waitFor();
  assert.equal(postCount,2);const posts=calls.filter(x=>x[0]==='POST'&&x[1].endsWith('/groups'));assert.deepEqual(posts[0][2],posts[1][2]);
  await group.getByRole('button',{name:'Close',exact:true}).click();
  const desk=page.getByRole('region',{name:'Hub orders'});await desk.getByRole('heading',{name:'Fixture Drill × 2'}).waitFor();
  await desk.getByRole('button',{name:'View group status'}).click();
  const history=desk.getByRole('region',{name:'Grouped order history'}).first();await history.getByText('Stock allocated',{exact:true}).waitFor();
  assert.equal(await history.getByText('Requested',{exact:true}).count(),1);
  // Saved group outside the current child-order listing remains discoverable.
  await history.getByRole('button',{name:'Load saved groups'}).click();
  await history.getByRole('button',{name:'Load earlier groups'}).click();
  const old=history.locator('p').filter({hasText:earlierId});await old.getByRole('button',{name:'View group status'}).click();
  await history.getByRole('region',{name:'Grouped order history'}).getByText(earlierId,{exact:true}).waitFor();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.equal(calls.filter(c=>c[0]==='POST'&&c[1].endsWith('/orders')).length,0);
  assert.ok((await page.evaluate(()=>window.writes)).every(w=>w.url.startsWith('/logistics/hub-commerce/')));
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});
