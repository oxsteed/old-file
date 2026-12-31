'use strict';
const family=require('../security/careerJobAlertNotificationPrivate');
const {seal,open,parity,insertStaged}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'alertfixture'}));
const row={id:'9007199254740993',user_id:'00000000-0000-4000-8000-000000000001',type:'career_job_alert',title:'1 new job for "Private fixture"',
 data:{params:{alertName:'Private fixture',count:1,firstTitle:'Synthetic opening',employerName:'Synthetic employer'},careers:true},action_url:'/careers/9',delivery_key:'career_job_alert:7:9'};
const values=[row.user_id,row.type,row.title,'Synthetic body',JSON.stringify(row.data),row.action_url,row.delivery_key];
test('exact alert name and localized title are encrypted and row-recipient-key-bound',()=>{
 const stored=seal(row,env);expect(JSON.stringify(stored)).not.toContain('Private fixture');
 expect(open(row,stored,env)).toEqual({alertName:row.data.params.alertName,title:row.title});
 expect(parity(row,stored,env)).toBe(true);
 for(const next of [{...row,id:'9007199254740994'},{...row,user_id:'00000000-0000-4000-8000-000000000002'},{...row,delivery_key:'career_job_alert:7:10',action_url:'/careers/10'}])expect(()=>open(next,stored,env)).toThrow();
 expect(()=>open(row,{...stored,title_encrypted:stored.alert_name_encrypted},env)).toThrow();
 expect(()=>seal(row,{ENCRYPTION_KEY:'32'.repeat(32)})).toThrow();
});
test('wrong type, unproven routing, arbitrary payload and invalid count deny before sequence',async()=>{
 const db={query:jest.fn()};
 for(const next of [
  [row.user_id,'new_message',...values.slice(2)],
  [...values.slice(0,5),'/wrong-route',values[6]],
  [...values.slice(0,4),JSON.stringify({...row.data,secret:'synthetic'}),...values.slice(5)],
  [...values.slice(0,4),JSON.stringify({...row.data,params:{...row.data.params,count:2}}),...values.slice(5)],
 ]) await expect(insertStaged(db,next,env)).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
test('hard-off writer retains exact legacy insert and all other notification types',async()=>{
 const result={rowCount:1};const db={query:jest.fn().mockResolvedValue(result)};
 expect(family.STAGE_CAREER_JOB_ALERT_PRIVATE).toBe(false);
 expect(await family.insertCareerNotification(db,values)).toBe(result);
 expect(db.query).toHaveBeenCalledTimes(1);
 expect(db.query.mock.calls[0][0]).toContain('ON CONFLICT (delivery_key) WHERE delivery_key IS NOT NULL DO NOTHING');
 expect(db.query.mock.calls[0][1]).toBe(values);
});
