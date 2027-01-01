const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('service staff removal confirms exact scope, preserves failed row, and refreshes after confirmed success',async()=>{
  const mocks={
    'react-i18next':`export const useTranslation=()=>({i18n:{language:'en'},t:(key,args={})=>key.replace('businessServices.','').replace('common.','')+(args.name?' '+args.name+' '+args.service:'')});`,
    '../../api/axios':`export default {get:async()=>({data:{members:[]}}),delete:async(path,config)=>{window.calls.push({path,config});if(window.fail){const e=Error('fixture conflict');e.response={data:{code:'service_staff_has_bookings'}};throw e;}return {data:{removed:true}};}};`,
    'react-hot-toast':`export default {success:()=>{},error:()=>{}};`,
  };
  const bundle=await build({stdin:{contents:`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import C from './src/components/businessHub/ServiceScheduleControls.jsx';
    window.calls=[];window.fail=true;
    function App(){const [service,setService]=useState({id:8,name:'Fixture repair',availability:[],assigned_staff:[{id:'22222222-2222-4222-8222-222222222222',name:'Fixture member'}]});
    return <C businessId={7} service={service} timezone="UTC" canManageCalendar={false} canAssignStaff={true} onSaved={()=>setService(s=>({...s,assigned_staff:[]}))}/>}
    createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',plugins:[{name:'mocks',setup(p){
      p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
      p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js',resolveDir:root}));
    }}]});
  const browser=await chromium.launch({channel:'chrome',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:320,height:740}});
    await page.route('http://fixture.test/**',route=>route.fulfill(new URL(route.request().url()).pathname==='/app.js'
      ?{contentType:'text/javascript',body:bundle.outputFiles[0].text}:{contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div><script src="/app.js"></script>'}));
    await page.goto('http://fixture.test/');
    await page.locator('summary').click();
    const remove=page.getByRole('button',{name:'remove Fixture member',exact:true});
    await remove.waitFor();
    page.once('dialog',async d=>{assert.match(d.message(),/Fixture member Fixture repair/);await d.dismiss();});
    await remove.click();assert.equal(await page.evaluate(()=>window.calls.length),0);
    page.once('dialog',d=>d.accept());await remove.click();
    await page.getByRole('alert').getByText('staffRemovalBlocked').waitFor();
    assert.equal(await remove.count(),1);
    await page.evaluate(()=>{window.fail=false;});
    page.once('dialog',d=>d.accept());await remove.click();
    await remove.waitFor({state:'hidden'});
    const calls=await page.evaluate(()=>window.calls);
    assert.deepEqual(calls,[{path:'/businesses/7/services/8/staff/22222222-2222-4222-8222-222222222222',config:{data:{confirmed:true}}},{path:'/businesses/7/services/8/staff/22222222-2222-4222-8222-222222222222',config:{data:{confirmed:true}}}]);
  }finally{await browser.close();}
});
