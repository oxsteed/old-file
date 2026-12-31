import { useState } from 'react';
import { useTranslation } from 'react-i18next';

const features=['ambient','chilled','frozen','liftgate','oversize'];
const blank={
  doors:()=>({code:'',capabilities:[]}),
  loads:()=>({code:'',flow:'',needs:[],minutes:'',lead:'',workers:''}),
  hours:()=>({weekday:'',opens:'',closes:''}),
  blackouts:()=>({door:'',start:'',end:''}),
};
const empty=zone=>({zone:zone||'',first:'',until:'',concurrent:'',labor:'',
  doors:[blank.doors()],loads:[blank.loads()],hours:[blank.hours()],blackouts:[]});
const minuteLabel=n=>[Math.floor(n/60),n%60].map(v=>String(v).padStart(2,'0')).join(':');
const inputTime=value=>value?new Date(value).toISOString().slice(0,16):'';

function Features({title,items,change,label}) {
  return <fieldset className="dy-features"><legend>{title}</legend>
    {features.map(f=><label data-track-private key={f}><input data-track-private type="checkbox" checked={items.includes(f)}
      onChange={e=>change(e.target.checked?[...items,f]:items.filter(i=>i!==f))}/>{label(f)}</label>)}
  </fieldset>;
}

export default function DockPlanEditor({board,send}) {
  const {t,i18n}=useTranslation();
  const label=key=>t('logistics.dock.'+key);
  const [plan,setPlan]=useState(()=>board.configuration||empty(board.zone));
  const [invalid,setInvalid]=useState(false);
  const set=(name,value)=>setPlan(old=>({...old,[name]:value}));
  const change=(name,i,key,value)=>set(name,plan[name].map((r,n)=>i===n?{...r,[key]:value}:r));
  const number=(key,value,update,min,max,step=1)=><label>{label(key)}
    <input required type="number" min={min} max={max} step={step} value={value}
      onChange={e=>update(e.target.value===''?'':Number(e.target.value))}/></label>;
  function submit(e) {
    e.preventDefault();
    if (plan.doors.some(d=>!d.capabilities.length) || plan.loads.some(l=>!l.needs.length)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    send({...plan,kind:'publish',revision:board.revision,blackouts:plan.blackouts.map(b=>({
      door:b.door||null,start:new Date(b.start).toISOString(),end:new Date(b.end).toISOString(),
    }))});
  }
  return <details className="dy-editor">
    <summary>{label('setup')}</summary>
    <p>{label('planHint')}</p>
    <form data-track-private onSubmit={submit}>
      <div className="dy-fields">
        <label>{label('zone')}<input dir="ltr" name="zone" required maxLength={64} readOnly={!!board.zone}
          value={plan.zone} onChange={e=>set('zone',e.target.value)}/></label>
        {['first','until'].map(key=><label key={key}>{label(key)}
          <input type="date" required name={key} value={plan[key]} onChange={e=>set(key,e.target.value)}/></label>)}
        {number('concurrent',plan.concurrent,v=>set('concurrent',v),1,32)}
        {number('labor',plan.labor,v=>set('labor',v),1,500)}
      </div>
      {Object.keys(blank).map(name=><fieldset key={name} className="dy-group">
        <legend>{label(name)}</legend>
        {plan[name].map((row,i)=>{
          const update=(key,value)=>change(name,i,key,value);
          return <div className="dy-section" key={i}>
            <div className="dy-fields">
              {['doors','loads'].includes(name)&&<label>{label('code')}
                <input required dir="ltr" value={row.code} maxLength={40} autoComplete="off"
                  onChange={e=>update('code',e.target.value)}/></label>}
              {name==='loads'&&<>
                <label>{label('flow')}<select required value={row.flow} onChange={e=>update('flow',e.target.value)}>
                  <option value="">—</option>
                  {['inbound','outbound'].map(key=><option key={key} value={key}>{label(key)}</option>)}
                </select></label>
                {number('minutes',row.minutes,v=>update('minutes',v),15,720,15)}
                {number('workers',row.workers,v=>update('workers',v),1,500)}
                {number('lead',row.lead,v=>update('lead',v),0,43200)}
              </>}
              {name==='hours'&&<>
                <label>{label('weekday')}<select required value={row.weekday}
                  onChange={e=>update('weekday',e.target.value?Number(e.target.value):'')}>
                  <option value="">—</option>
                  {Array.from({length:7},(_,d)=><option key={d} value={d+1}>
                    {new Intl.DateTimeFormat(i18n.language,{weekday:'long',timeZone:'UTC'}).format(Date.UTC(2024,0,1+d))}
                  </option>)}
                </select></label>
                {['opens','closes'].map(k=><label key={k}>{label(k)}
                  <select required dir="ltr" value={row[k]} onChange={e=>update(k,e.target.value===''?'':Number(e.target.value))}>
                    <option value="">—</option>
                    {Array.from({length:96},(_,n)=>(n+(k==='opens'?0:1))*15).map(v=>
                      <option key={v} value={v}>{minuteLabel(v)}</option>)}
                  </select></label>)}
              </>}
              {name==='blackouts'&&<>
                <label>{label('door')}<select value={row.door||''} onChange={e=>update('door',e.target.value)}>
                  <option value="">{label('all')}</option>
                  {plan.doors.filter(d=>d.code).map((d,index)=><option key={index} value={d.code}>{d.code}</option>)}
                </select></label>
                {['start','end'].map(k=><label key={k}>{label(k)} (UTC)
                  <input dir="ltr" type="datetime-local" required value={inputTime(row[k])}
                    onChange={e=>update(k,e.target.value?e.target.value+':00.000Z':'')}/></label>)}
              </>}
            </div>
            {['needs','capabilities'].filter(k=>k in row).map(k=><Features key={k} title={label(k)}
              items={row[k]} change={v=>update(k,v)} label={label}/>)}
            {(name==='blackouts'||plan[name].length>1)&&<button data-track-private type="button" className="lx-btn-secondary"
              onClick={()=>set(name,plan[name].filter((_,index)=>i!==index))}>{label('remove')}</button>}
          </div>;
        })}
        <button data-track-private type="button" className="lx-btn-secondary" disabled={plan[name].length>=({hours:7,blackouts:100})[name]||
          (['loads','doors'].includes(name)&&plan[name].length>=32)}
          onClick={()=>set(name,[...plan[name],blank[name]()])}>{label('add')} · {label(name)}</button>
      </fieldset>)}
      {invalid&&<p role="alert">{label('check')}</p>}
      <button data-track-private className="lx-btn-primary" type="submit">{label('publish')}</button>
    </form>
  </details>;
}
