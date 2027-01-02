'use strict';
// One private disposable Docker worker process, only after external owner
// policy installation. No command-line parameters, no synthetic execution.
const {createChannel}=require('./atomicMessageOwnerWorkerProtocol.cjs');
const ALLOWED_CODES=new Set(['atomic_message_owner_refused','atomic_owner_worker_protocol_refused','atomic_message_shadow_reconciliation_required','atomic_message_shadow_journal_refused_or_replay','atomic_message_shadow_census_changed','atomic_message_shadow_catalog_changed','atomic_message_shadow_fixture_scope','atomic_message_shadow_fixture_refused','atomic_message_shadow_invalid_keyring','atomic_message_shadow_source_gate_changed','atomic_message_shadow_family_incomplete','atomic_message_shadow_unexpected_write','atomic_message_shadow_write_census_mismatch','atomic_message_shadow_readback_not_independent','atomic_message_shadow_journal_refused']);
async function main(){
 const protocolOutput={write:process.stdout.write.bind(process.stdout),on:process.stdout.on.bind(process.stdout),removeListener:process.stdout.removeListener.bind(process.stdout)};
 const channel=createChannel(process.stdin,protocolOutput);
 // Never ship application logs, errors, env values or driver details over
 // the private protocol. Only fixed metadata frames are permitted.
 const suppressed=()=>true;
 // Channel alone holds the original stdout writer.
 for(const name of ['log','info','warn','error','debug','trace','dir','table'])console[name]=suppressed;
 process.stdout.write=suppressed;process.stderr.write=suppressed;
 try{
  if(process.getuid()!==0||process.env.NODE_ENV==='test'||process.stdin.isTTY||process.stdout.isTTY||process.argv.length!==2)throw Object.assign(Error('Private worker refused'),{code:'atomic_owner_worker_protocol_refused'});
  const gates=require('../security/messageOwnerMaintenanceGates');
  if(!gates.PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED||!gates.MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED
    ||!gates.SCHEDULED_MESSAGE_OWNER_MAINTENANCE_APPROVED||!gates.MESSAGE_NOTIFICATION_OUTBOX_OWNER_MAINTENANCE_APPROVED
    ||!gates.NEW_MESSAGE_NOTIFICATION_OWNER_MAINTENANCE_APPROVED)
    throw Object.assign(Error('Private atomic owner operation refused'),{code:'atomic_message_owner_refused'});
  const request=await channel.readRequest();
  const {runLiveAtomicMessageShadowBackfill}=require('./atomicMessageShadowBackfill.cjs');
  // Do not expose callback injection or a fixture branch.
  const result=await runLiveAtomicMessageShadowBackfill({...request,challengeFence:challenge=>channel.challenge(challenge)});
  await channel.verified(result);
 }catch(e){process.exitCode=1;try{await channel.failed(ALLOWED_CODES.has(e?.code)?e.code:'atomic_owner_worker_protocol_refused');}catch(_){}}
 finally{channel.dispose();}
}
if(require.main===module)main().catch(()=>{process.exitCode=1;});
