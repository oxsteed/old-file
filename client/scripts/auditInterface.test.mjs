import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {copyOrSelect} from '../src/utils/copyOrSelect.mjs';
test('copy reports only confirmed clipboard writes, otherwise presents manual selection',async()=>{
 const copied=[];const fallback=[];
 assert.equal(await copyOrSelect('synthetic',{clipboard:{async writeText(v){copied.push(v);}},fallback:v=>fallback.push(v)}),true);
 assert.equal(await copyOrSelect('synthetic',{clipboard:{async writeText(){throw Error('denied');}},fallback:v=>fallback.push(v)}),false);
 assert.equal(await copyOrSelect('synthetic',{clipboard:null,fallback:v=>fallback.push(v)}),false);
 assert.deepEqual(copied,['synthetic']);assert.deepEqual(fallback,['synthetic','synthetic']);
});
test('Arabic action labels contain no translator instruction placeholders',()=>{
 const raw=fs.readFileSync(new URL('../src/locales/ar.json',import.meta.url),'utf8');
 assert.doesNotMatch(raw,/\[ترجمة المصطلح:/);
 const a=JSON.parse(raw);assert.equal(a.common.next,'التالي');assert.equal(a.common.send,'إرسال');assert.equal(a.common.copy,'نسخ');assert.equal(a.consultingPortal.sectionLater,'لاحقًا');
});
