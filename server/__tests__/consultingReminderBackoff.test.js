'use strict';
const {mockQuery,resetMocks}=require('./setup');
const {sendEmailOrThrow}=require('../utils/email');
const {processConsultingSessionReminders}=require('../jobs/consultingSessionReminders');
test('OPS032 a failed lead schedules revision-scoped retry; a later candidate still sends',async()=>{
 resetMocks();sendEmailOrThrow.mockReset().mockRejectedValueOnce(Error('synthetic outage')).mockResolvedValueOnce({success:true});
 const row={id:1,session_id:10,reminder_schedule_revision:2,lead:'24h',starts_at:new Date(Date.now()+3*3600000),timezone:'UTC',email:'fixture@example.invalid',first_name:'Fixture'};
 const next={...row,id:2,session_id:11};
 mockQuery.mockImplementation(async(sql,args)=>{
   if(sql.startsWith('SELECT css.id')&&sql.includes('LIMIT 100'))return {rows:[row,next]};
   if(sql.startsWith('SELECT css.id')&&sql.includes('FOR UPDATE'))return {rows:[args[0]===1?row:next]};
   return {rows:[],rowCount:1};
 });
 await processConsultingSessionReminders();
 expect(sendEmailOrThrow).toHaveBeenCalledTimes(2);
 const initial=mockQuery.mock.calls.find(([sql])=>sql.includes('LIMIT 100'))[0];
 expect(initial).toContain('reminder_retry_after<=clock_timestamp()');
 const retry=mockQuery.mock.calls.find(([sql])=>sql.includes('reminder_retry_after=NOW()'));
 expect(retry[1]).toEqual([1,2,'24h']);
 expect(mockQuery.mock.calls.find(([sql])=>sql.includes('reminder_24h_sent_at = NOW()'))[1]).toEqual([2,2]);
});
