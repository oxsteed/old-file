import test from 'node:test';
import assert from 'node:assert/strict';
import {keyboardGeometry,observeMobileViewport} from '../src/utils/mobileViewport.js';
const measure=p=>keyboardGeometry({layoutHeight:844,width:390,visibleHeight:520,focused:true,...p});
test('one visible bottom for resized, panned and overlay keyboard modes',()=>{
 assert.deepEqual(measure({}),{open:true,top:0,bottom:520,height:520,inset:324});
 assert.deepEqual(measure({offsetTop:90,visibleHeight:500}),{open:true,top:90,bottom:590,height:500,inset:254});
 assert.deepEqual(measure({layoutHeight:520,visibleHeight:520,previousHeight:844}),{open:true,top:0,bottom:520,height:520,inset:0});
 assert.equal(measure({visibleHeight:844,keyboardRect:{width:390,height:324,top:520,bottom:844}}).bottom,520);
 assert.equal(measure({visibleHeight:844,keyboardRect:{width:150,height:200,top:500,bottom:700}}).open,false);
});
test('hardware keyboard, unfocused, zoom and desktop never move composers',()=>{
 assert.equal(measure({visibleHeight:844}).open,false);
 assert.equal(measure({focused:false}).open,false);
 assert.equal(measure({scale:1.5}).open,false);
 assert.equal(measure({width:1024}).open,false);
 assert.equal(measure({width:1023}).open,true);
 assert.equal(measure({visibleHeight:784}).open,false);
});
test('focused close-to-bottom field is not centered; shared variables and cleanup',()=>{
 const win=new EventTarget(),doc=new EventTarget(),viewport=new EventTarget(),values=new Map(),classes=new Set();
 win.innerHeight=844;win.innerWidth=390;win.visualViewport=viewport;viewport.height=520;viewport.offsetTop=0;viewport.scale=1;
 win.requestAnimationFrame=(fn)=>(fn(),1);win.cancelAnimationFrame=()=>{};
 let scrollCalls=0,attrs=new Map();
 const anchor={isConnected:true,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k),contains:()=>true};
 doc.activeElement={matches:()=>true,closest:()=>anchor,getBoundingClientRect:()=>({top:470,bottom:508}),scrollIntoView:()=>scrollCalls++};
 doc.documentElement={style:{setProperty:(k,v)=>values.set(k,v),removeProperty:k=>values.delete(k)},classList:{toggle:(k,v)=>v?classes.add(k):classes.delete(k),remove:k=>classes.delete(k)}};
 const stop=observeMobileViewport(win,doc);
 assert.equal(scrollCalls,0);
 assert.equal(values.get('--pwa-viewport-bottom'),'520px');
 assert.equal(values.get('--msg-visual-height'),values.get('--pwa-viewport-height'));
 assert.equal(attrs.get('data-mobile-composer-active'),'true');
 assert.ok(classes.has('mobile-composer-open'));
 viewport.height=844;viewport.dispatchEvent(new Event('resize'));
 assert.equal(attrs.size,0);
 assert.ok(!classes.has('mobile-composer-open'));
 stop();assert.equal(values.size,0);assert.equal(classes.size,0);
});
