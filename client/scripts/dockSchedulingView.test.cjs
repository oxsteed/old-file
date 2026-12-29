'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {createElement:h}=require('react');
const {renderToStaticMarkup}=require('react-dom/server');
const {createInstance}=require('i18next');
const {I18nextProvider}=require('react-i18next');

test('carrier, operator, setup and repeated local clock labels in all five catalogs',async()=>{
  const bundle=await build({absWorkingDir:path.join(__dirname,'..'),
    stdin:{resolveDir:path.join(__dirname,'..'),contents:`
      export {DayGrid,FloorDisplay,default as Room} from './src/pages/logistics/DockScheduling';
      export {default as Editor} from './src/pages/logistics/DockPlanEditor';
    `},bundle:true,write:false,platform:'node',packages:'external',format:'cjs',jsx:'automatic',outdir:'fixture',
    plugins:[{name:'offline',setup(b){
      b.onResolve({filter:/\/(axios|AuthContext)$/},args=>({path:args.path,namespace:'mock'}));
      b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export default {}; export const useAuth=()=>({user:{id:"viewer"}})'}));
    }}]});
  const fixture={exports:{}};
  new Function('module','exports','require',bundle.outputFiles.find(f=>f.path.endsWith('.js')).text)(fixture,fixture.exports,require);
  const {DayGrid,FloorDisplay,Room,Editor}=fixture.exports;
  const english=require('../src/locales/en.json').logistics.dock;
  const board={zone:'America/New_York',day:'2040-11-04',doors:['D1','D2'],appointments:[5,6].map(hour=>
    ({id:'E'+hour,door:'D1',load:'BOX',carrier:'SYNTH',future:true,start:'2040-11-04T0'+hour+':00:00Z',
      end:'2040-11-04T0'+hour+':30:00Z'}))};
  for (const lang of ['en','es','fr','ht','ar']) {
    const catalog=require('../src/locales/'+lang+'.json'), copy=catalog.logistics.dock;
    assert.deepEqual(copy,require('../src/i18n/locales/'+lang+'/common.json').logistics.dock);
    assert.deepEqual(Object.keys(copy),Object.keys(english));
    const i18n=createInstance();
    await i18n.init({lng:lang,resources:{[lang]:{translation:catalog}},interpolation:{escapeValue:false}});
    const render=(component,props)=>renderToStaticMarkup(h(I18nextProvider,{i18n},h(component,props)));
    assert.equal(render(Room,{mode:'other'}),'');
    for (const mode of ['carrier','operator']) {
      const html=render(DayGrid,{board,mode});
      assert.ok(render(Room,{mode}).includes(copy[mode]));
      assert.ok(html.includes(copy[mode==='carrier'?'reschedule':'reassign']));
      assert.ok(!html.includes(copy[mode==='carrier'?'reassign':'reschedule']));
      assert.doesNotMatch(html,/logistics\.|undefined|NaN/);
      if (lang==='en') {
        assert.match(html,/GMT-4/);
        assert.match(html,/GMT-5/);
      }
    }
    const floor=render(FloorDisplay,{snapshot:{zone:board.zone,day:board.day,asOf:'2040-11-04T06:00:00Z',
      hasPlan:true,doors:['D1','D2'],appointments:board.appointments.map((row,index)=>({
        door:row.door,load:row.load,start:row.start,end:row.end,window:index?'reserved':'elapsed',
      }))}});
    assert.ok(floor.replaceAll("&#x27;","'").includes(copy.floorTitle));
    assert.ok(floor.includes(copy.floor_reserved)&&floor.includes(copy.floor_elapsed));
    assert.ok(floor.includes(copy.floorHint)&&floor.includes(copy.floorMetricsUnavailable));
    assert.doesNotMatch(floor,/SYNTH|<button|<input|<select|logistics\.|undefined|NaN/);
    const empty=render(FloorDisplay,{snapshot:{zone:null,day:board.day,asOf:'2040-11-04T06:00:00Z',
      hasPlan:false,doors:[],appointments:[]}});
    assert.ok(empty.includes(copy.closed)&&empty.includes(copy.floorEmpty));
    const editor=render(Editor,{board});
    assert.ok(editor.includes(copy.publish));
    assert.doesNotMatch(editor,/logistics\.|undefined|NaN/);
  }
});
