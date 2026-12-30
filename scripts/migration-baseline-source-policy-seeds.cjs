'use strict';
const cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {maskSql}=require('./migration-baseline-operational-reference-seeds.cjs');
const SOURCE='2c44de09ce9ed4d49badb0d20fd84199bde87da7';
const hashes={
 "001_initial_schema.sql": "5dbf414c8463585a733b8c919e0e85848d2fb226b105477be65b0eaf992ef205",
 "005_admin.sql": "d1006b9ee8c790dfb0997a06cd469bf52577c5bd5728ce2caaf541fc3f243639",
 "010_phase3_create_plans.sql": "c868bf29ce711d13d2944540fa10f2fe0d287eb82ea5fbae40c58700798c331f",
 "021_create_platform_config.sql": "544d54f8e035111dbf4a1cd5737ecce8a3ff9435afd42dcbe6bc21fc6d192928",
 "023_create_platform_settings_and_feature_flags.sql": "06ff6f6fbe610af6d62693965c85db425696c74cff04dd3127605071693fe408",
 "030_update_plan_prices_stripe_ids.sql": "19fe327e48bef735525efadf2baa9cbef5f81792c249a5457b5cf342ca0af127",
 "050_database_reconciliation.sql": "bc11f7a713502b3665307273d84b57b78227adccc61885044895141e6351a0e4",
 "032_update_plans_pricing.sql": "0a88f616d1f32efd1b71416f0df1ef8306f588ab74deef6ce3ccd5dfcb479922",
 "422_oxsteed_credit_emergency_controls.sql": "39feddbad94ac8fa645ae7133045f57ed38cfbd20d1b29bc84cd5faa18c6bd86",
 "591_admin_control_plane_hardening.sql": "6f8cddd718e6144e0102e62c21ebf5803c5cfa9be96a5fb648a44a24a9ca5cf7",
 "615_stripe_pro_catalog_mapping.sql": "ea11951ff958b4c393bc77b11dfe50e467b0cf316f328612e1e7e32e869dff44",
 "616_stripe_broker_catalog_mapping.sql": "053052a3f9e25182e4e610360536e47c3c200583a07859c78c7f6a7ef31ac605",
 "762_payment_rails_foundation.sql": "58f1bc93248f3d9e31b741b18e264718562eb8c27d0d5f8bb7c280bc2f9f9150",
 "809_credit_single_admin_self_approval.sql": "ad78a8975401e6fe0ce642cca070a7403d46f727d735fbec44df2f2321ee1e4a",
 "825_remove_dead_feature_flags.sql": "129f1fe6039ff44c2ea43945749a099f945de49c5616e260ea78ac0adb149210",
 "863_oxsteed_funding_instructions.sql": "cda59cae99a57fec3271f870d91be2ffe2bc8d8926efb71ab1aba17e62f8532c",
 "917_activity_tracking_rollout.sql": "7544fffcb92bf9b0e1adbf4604701d3971db18d7f61ac5c7d44b4ccd57d5037d",
 "958_region_geo_source.sql": "40e7e8de248d12cf2638df79c370dac0d201e49acb0a86ca20559859d32c6124",
 "20261027110100_credit_payout_destinations_bank_rail.sql": "df8ab53cd92369ecac6d0c70363ee25f686e75b015cf05234f0f4d14f2d50585",
 "20261031072649_dual_approval_threshold.sql": "a1756d33e9d918291037b2f5d0dbbc5232e62b0f0b00b80f44d72d06110429f9",
 "20261110104200_retire_credit_single_admin_break_glass.sql": "dddb2374fd01b3ba35f164bb75202a2eaf64e210490f06a3c8b066c539748dca",
 "20261128072406_credit_payment_legal_cleared_default_on.sql": "1bb2969aeb231b9a87e76456dfc9e70785ca11df82c64472a990eff7122a5693",
 "20261130173055_consultant_cut_floor.sql": "b4b579271b8b2df620802a2cc204b3fd8e4d04fd4c714add426a5fa40046fa61",
 "20261203143000_credit_guest_limits_and_closed_loop.sql": "9e90e1b0de153015f9e864c237da8e4a156d9ae0e272f62796fbdaef0e975765",
 "20261217090000_oxsteed_verify.sql": "6c89d9d4fea452a9c40577ab306109fd11dc7b578ce7c9d82df5696d94c57f34",
 "20261217100000_oxsteed_verify_hardening.sql": "eac0d1ccafb271c1b79fd6b40af2bfa3d44e40b2571ad337b39add590a6d6672",
 "20261218093031_pricing_registry.sql": "45e9ca16e7b390e00688b8b29af05ae60554dc24d9ffce3a9f9b23a360d733ef",
 "20261222182116_pricing_truth_corrections.sql": "cf9e679bb7a0230dcd657f4e5783bbd766350112053cc38590c62cecdc7a1fc0",
 "20261222204500_verify_products.sql": "2fcab4afe197c572dd10cd70323aa797f629110eda13e75c4d88b69f43280a83"
};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const tables=['feature_flags','payment_country_policies','plans','platform_config','platform_settings','pricing_rules','verify_config','oxsteed_funding_instructions'];
const conflictKeys={feature_flags:'key',payment_country_policies:'country_code',plans:'slug',platform_config:'key',platform_settings:'key',pricing_rules:"channel,version,COALESCE(country,''),COALESCE(currency,'')",verify_config:'key',oxsteed_funding_instructions:'country_code,currency_code'};
function source(file){const raw=cp.execFileSync('git',['show',SOURCE+':server/migrations/'+file],{maxBuffer:8*1024*1024});assert.equal(hash(raw),hashes[file]);return raw.toString('utf8');}
function statements(){
 const result=[];
 for(const file of Object.keys(hashes)){
  const text=source(file),masked=maskSql(text);
  // The exact byte-pinned 591 DO body contains two static data corrections
  // intentionally hidden from the generic SQL lexical scan. Its IF guard
  // is already proven by the fresh target schema. Extract only these two
  // complete statements, not DDL or the entire procedural source.
  if(file==='591_admin_control_plane_hardening.sql'){
   const corrections=text.match(/^ {4}UPDATE platform_settings\n[\s\S]*?;/gm);
   assert.equal(corrections?.length,2);
   assert(corrections[0].includes('SET value = (value::numeric / 100)::text'));
   assert(corrections[1].includes('SET min_numeric_value = CASE')&&corrections[1].includes('validation_pattern = CASE'));
   for(const sql of corrections)result.push({file,table:'platform_settings',sql:sql.trim()});
  }
  const re=new RegExp('^\\s*(INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:public\\.)?('+tables.join('|')+')\\b','gmi');
  for(const m of masked.matchAll(re)){
   const start=m.index+m[0].search(/(?:INSERT|UPDATE|DELETE)/i),end=masked.indexOf(';',start);
   assert(end>=0);const sql=text.slice(start,end+1);
   if(m[2].toLowerCase()==='oxsteed_funding_instructions'){
    assert.equal(file,'863_oxsteed_funding_instructions.sql');
    assert(/INSERT INTO oxsteed_funding_instructions\s*\(country_code, currency_code, instructions, reference_hint, is_active\)/i.test(sql));
    assert(/true\s*\)\s*ON CONFLICT/i.test(sql));
    assert(!/(?:sk_live_|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|https?:\/\/|\b\d{6,}\b|\+\d{7,})/i.test(sql),'funding source shape unsafe');
   }
   assert(sql.toUpperCase().startsWith(m[1].toUpperCase()));result.push({file,table:m[2].toLowerCase(),sql});
  }
 }
 const counts={};for(const r of result)counts[r.table]=(counts[r.table]||0)+1;
 assert.deepEqual(counts,{plans:11,feature_flags:7,platform_settings:10,platform_config:2,payment_country_policies:6,verify_config:4,pricing_rules:4,oxsteed_funding_instructions:1});
 return result;
}
function seedSql(){
 const parts=['SET search_path=public,pg_catalog;'];
 parts.push("DO $$ BEGIN IF "+tables.map(t=>'EXISTS(SELECT 1 FROM public.'+t+')').join(' OR ')+" THEN RAISE EXCEPTION 'source policy target not empty'; END IF; END $$;");
 // Before post-data constraints, provide equivalent source conflict keys
 // only in fresh isolated DB. Drop temporary names before real constraints.
 // No trigger disables, no source/production data copy, no provider calls.
 for(const t of tables)parts.push('CREATE UNIQUE INDEX baseline_seed_tmp_'+t+' ON public.'+t+' ('+conflictKeys[t]+');');
 // 005 and 023 both predate the 050 SERIAL addition. 023's conflicting
 // inserts consumed no sequence values in the historical schema. Preserve
 // exact first-seed IDs and reset only the fresh synthetic sequence after
 // the duplicate cohort; subsequent DML then consumes the same legacy IDs.
 const earlySettingKeys=['platform_fee_starter','platform_fee_pro','platform_fee_elite','platform_fee_broker','broker_cut_rate','max_job_budget','bid_expiry_hours','escrow_release_delay_hrs','maintenance_mode','new_user_registrations','require_id_verification','min_helper_rating','support_email'];
 assert(/ALTER TABLE platform_settings ADD COLUMN id SERIAL;/.test(source('050_database_reconciliation.sql')));
 for(const r of statements()){
  parts.push(r.sql);
  if(r.file==='023_create_platform_settings_and_feature_flags.sql'&&r.table==='platform_settings'){
   const expected=earlySettingKeys.map((key,i)=>"("+ (i+1)+", '"+key+"')").join(',');
   parts.push("DO $$ BEGIN IF EXISTS ((SELECT id,key FROM public.platform_settings EXCEPT SELECT * FROM (VALUES "+expected+") AS expected(id,key)) UNION ALL (SELECT * FROM (VALUES "+expected+") AS expected(id,key) EXCEPT SELECT id,key FROM public.platform_settings)) THEN RAISE EXCEPTION 'legacy platform settings initial identity mismatch'; END IF; END $$;");
   parts.push("SELECT pg_catalog.setval('public.platform_settings_id_seq'::regclass,13,true);");
  }
 }
 for(const t of tables)parts.push('DROP INDEX public.baseline_seed_tmp_'+t+';');
 parts.push("SET search_path='';");return parts.join('\n')+'\n';
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert.equal(args.length,0);if(mode==='--verify'){const s=statements();seedSql();console.log(JSON.stringify({sourcePolicyTables:tables.length,sourceStatements:s.length,baselineActivationAuthorized:false,providerMappingOperationalApproval:false,ownerReviewedStaticLegacyFundingDefault:true,liveFundingOperationalApproval:false}));}else if(mode==='--emit')process.stdout.write(seedSql());else throw Error('explicit source policy fixture command required');}
module.exports={statements,seedSql};
