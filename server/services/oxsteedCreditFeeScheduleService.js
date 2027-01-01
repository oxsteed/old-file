'use strict';

/**
 * OxSteed Credit fee schedule (Phase 6, gap 12).
 *
 * Deterministic fees per operation type:
 *   fee = clamp(fixed_cents + round(amount_cents * percentage_bps / 10000),
 *               min_fee_cents, max_fee_cents)
 *
 * Source of truth is the oxsteed_credit_fee_schedule table (editable in the
 * admin UI). Deploy-time env overrides take precedence when set:
 *   OXSTEED_CREDIT_FEE_<OP>_FIXED_CENTS / _BPS / _MIN_CENTS / _MAX_CENTS
 * where <OP> is WITHDRAWAL, TRANSFER, CONVERSION, or TOP_UP.
 *
 * The no-hidden-fees contract: the fee quoted at request time is stored on
 * the money record and the posted fee leg must equal it exactly. Callers
 * quote with quoteFee() before any persistent side effect and post with the
 * quoted value, never a recomputation.
 */

const pool = require('../db');
const {createHash}=require('node:crypto');
const { AppError } = require('../middleware/errorHandler');

const OPERATION_TYPES = Object.freeze(['withdrawal', 'transfer', 'conversion', 'top_up']);

function positiveIntEnv(name) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  if(!/^\d+$/.test(String(raw).trim()))throw new AppError('Credit fee environment override is invalid',503,'credit_fee_configuration_invalid');
  const parsed = Number(String(raw).trim());
  if(!Number.isSafeInteger(parsed)||parsed<0)throw new AppError('Credit fee environment override is invalid',503,'credit_fee_configuration_invalid');
  return parsed;
}

function envOverride(operationType) {
  const prefix = `OXSTEED_CREDIT_FEE_${String(operationType).toUpperCase()}`;
  const fixed = positiveIntEnv(`${prefix}_FIXED_CENTS`);
  const bps = positiveIntEnv(`${prefix}_BPS`);
  const min = positiveIntEnv(`${prefix}_MIN_CENTS`);
  const max = positiveIntEnv(`${prefix}_MAX_CENTS`);
  if (fixed === null && bps === null && min === null && max === null) return null;
  return {
    operationType,
    fixedCents: fixed ?? 0,
    percentageBps: bps ?? 0,
    minFeeCents: min ?? 0,
    maxFeeCents: max ?? null,
    source: 'env',
  };
}

async function getFeeScheduleRow(client, { operationType, currencyCode }) {
  if (!OPERATION_TYPES.includes(operationType)) {
    throw new AppError('Unknown credit fee operation type', 400, 'credit_fee_operation_invalid');
  }
  const { rows } = await client.query(
    `SELECT *
       FROM oxsteed_credit_fee_schedule
      WHERE operation_type = $1
        AND currency_code = $2
        AND is_active = TRUE
        AND effective_from <= NOW()
        AND (effective_to IS NULL OR effective_to > NOW())
      ORDER BY effective_from DESC
      LIMIT 1`,
    [operationType, currencyCode]
  );
  return rows[0] || null;
}

function feeVersion(row){
  return createHash('sha256').update(JSON.stringify([String(row.id),row.operation_type,row.currency_code,
    String(row.fixed_cents),String(row.percentage_bps),String(row.min_fee_cents),
    row.max_fee_cents==null?null:String(row.max_fee_cents),Boolean(row.is_active),
    row.updated_at?new Date(row.updated_at).toISOString():null,row.effective_from?new Date(row.effective_from).toISOString():null,row.effective_to?new Date(row.effective_to).toISOString():null])).digest('hex');
}
function integer(value, max=Number.MAX_SAFE_INTEGER){
 if(!['string','number'].includes(typeof value)||!/^\d+$/.test(String(value))||!Number.isSafeInteger(Number(value))||Number(value)>max)
  throw new AppError('Invalid fee terms',400,'credit_fee_terms_invalid');
 return Number(value);
}
function normalizeTerms(schedule){
 const fixedCents=integer(schedule.fixedCents??schedule.fixed_cents??0);
 const percentageBps=integer(schedule.percentageBps??schedule.percentage_bps??0,10000);
 const minFeeCents=integer(schedule.minFeeCents??schedule.min_fee_cents??0);
 const cap=schedule.maxFeeCents!==undefined?schedule.maxFeeCents:schedule.max_fee_cents;
 const maxFeeCents=cap==null?null:integer(cap);
 if(maxFeeCents!==null&&minFeeCents>maxFeeCents)throw new AppError('Minimum fee exceeds maximum',400,'credit_fee_terms_invalid');
 return {fixedCents,percentageBps,minFeeCents,maxFeeCents};
}
function prepareFeeChange(row,input){
 const expectedVersion=input.expectedVersion;
 if(expectedVersion!==undefined&&expectedVersion!==feeVersion(row))throw new AppError('Fee schedule changed; review current terms',409,'credit_fee_schedule_changed');
 const terms=normalizeTerms({
   fixedCents:input.fixedCents??row.fixed_cents, percentageBps:input.percentageBps??row.percentage_bps,
   minFeeCents:input.minFeeCents??row.min_fee_cents,
   maxFeeCents:input.maxFeeCents!==undefined?input.maxFeeCents:row.max_fee_cents
 });
 const isActive=input.isActive===undefined?Boolean(row.is_active):input.isActive;
 if(typeof isActive!=='boolean')throw new AppError('Invalid active state',400,'credit_fee_terms_invalid');
 return {...terms,isActive,expectedVersion:feeVersion(row)};
}
function publicFeeRow(row){
 const override=envOverride(row.operation_type);
 return {...row,version:feeVersion(row),effectiveOverride:override?normalizeTerms(override):null,
   // Customer withdrawal creation has been removed; existing historical schedules are not an active quote for a new withdrawal.
   connectedToOperation:row.operation_type==='transfer'&&require('./oxsteedCreditService').SUPPORTED_CREDIT_CURRENCIES.includes(row.currency_code)};
}
function computeFeeFromSchedule(schedule, amountCents) {
  const amount = integer(amountCents);
  if (!amount) throw new AppError('Fee amount must be a positive integer number of cents',400,'credit_fee_amount_invalid');
  const t=normalizeTerms(schedule);
  // Exact integer arithmetic: no binary floating-point intermediate.
  let fee=BigInt(t.fixedCents)+(BigInt(amount)*BigInt(t.percentageBps)+5000n)/10000n;
  if(fee<BigInt(t.minFeeCents))fee=BigInt(t.minFeeCents);
  if(t.maxFeeCents!==null&&fee>BigInt(t.maxFeeCents))fee=BigInt(t.maxFeeCents);
  if(fee>BigInt(Number.MAX_SAFE_INTEGER))throw new AppError('Fee is outside supported range',400,'credit_fee_terms_invalid');
  return Number(fee);
}

/**
 * Quote the fee for an operation. Pure read (plus env override): safe to
 * call before any persistent side effect. Returns
 * { feeCents, operationType, currencyCode, source }.
 */
async function quoteFee({ operationType, currencyCode, amountCents }, client = pool) {
  if(!OPERATION_TYPES.includes(operationType))throw new AppError('Unknown credit fee operation type',400,'credit_fee_operation_invalid');
  if(typeof currencyCode!=='string'||! /^[A-Z]{3}$/.test(currencyCode))throw new AppError('Invalid currency',400,'credit_fee_currency_invalid');
  if(!Number.isSafeInteger(Number(amountCents))||Number(amountCents)<=0)throw new AppError('Fee amount must be positive',400,'credit_fee_amount_invalid');
  const override = envOverride(operationType);
  if (override) {
    return {
      feeCents: computeFeeFromSchedule(override, amountCents),
      operationType,
      currencyCode, amountCents:Number(amountCents),
      source: 'env',
    };
  }
  const row = await getFeeScheduleRow(client, { operationType, currencyCode });
  if (!row) return { feeCents: 0, operationType, currencyCode, amountCents:Number(amountCents), source: 'none' };
  return {
    feeCents: computeFeeFromSchedule(row, amountCents),
    operationType,
    currencyCode, amountCents:Number(amountCents),
    source: 'schedule',
    scheduleId: row.id, scheduleVersion:feeVersion(row),
  };
}

async function listFeeSchedule(client = pool) {
  const { rows } = await client.query(
    `SELECT * FROM oxsteed_credit_fee_schedule ORDER BY operation_type, currency_code`
  );
  return rows;
}

// New tariff creation is deliberately a maker/checker action, not a seed.
function newFeeCurrency(input){
  if(input.operationType!=='transfer'||input.expectedVersion!=='absent'||input.create!==true)
    throw new AppError('Only a new transfer currency fee schedule can be proposed',400,'credit_fee_operation_invalid');
  const currencyCode=require('./oxsteedCreditService').assertSupportedCreditCurrency(input.currencyCode);
  if(currencyCode!==input.currencyCode)throw new AppError('Currency must use its canonical code',400,'credit_fee_currency_invalid');
  return currencyCode;
}
function newFeeTerms(input){
  const currencyCode=newFeeCurrency(input);
  if(typeof input.isActive!=='boolean'||['fixedCents','percentageBps','minFeeCents','maxFeeCents'].some(k=>!Object.hasOwn(input,k))||input.fixedCents==null||input.percentageBps==null||input.minFeeCents==null)
    throw new AppError('Specify all fee terms and active state',400,'credit_fee_terms_invalid');
  return {create:true,operationType:'transfer',currencyCode,expectedVersion:'absent',...normalizeTerms(input),isActive:input.isActive};
}
async function requireFeeAbsent(client,currencyCode,{lock=false}={}){
  // Shared with checker creation for this operation/currency; the existing
  // partial unique index alone cannot prevent two inactive-row inserts.
  if(lock)await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['credit-fee-create:transfer:'+currencyCode]);
  const {rows}=await client.query("SELECT id FROM oxsteed_credit_fee_schedule WHERE operation_type='transfer' AND currency_code=$1 LIMIT 1",[currencyCode]);
  if(rows.length)throw new AppError('A fee schedule already exists; refresh and use the existing row',409,'credit_fee_schedule_changed');
}
async function prepareNewFeeChange(client,input){
  const terms=newFeeTerms(input);
  await requireFeeAbsent(client,terms.currencyCode);
  return terms;
}
async function previewNewFeeChange(client,input){
  const terms=await prepareNewFeeChange(client,input),amountCents=integer(input.amountCents);
  if(!amountCents)throw new AppError('Fee amount must be positive',400,'credit_fee_amount_invalid');
  const current=await quoteFee({operationType:'transfer',currencyCode:terms.currencyCode,amountCents},client);
  const proposedFeeCents=computeFeeFromSchedule(terms,amountCents);
  return {terms,amountCents,current,proposedFeeCents,effectiveAfterApprovalCents:current.source==='env'?current.feeCents:terms.isActive?proposedFeeCents:0};
}
async function insertNewFeeScheduleRow(client,input){
  const terms=newFeeTerms(input);
  await requireFeeAbsent(client,terms.currencyCode,{lock:true});
  const {rows:[row]}=await client.query(`INSERT INTO oxsteed_credit_fee_schedule
    (operation_type,currency_code,fixed_cents,percentage_bps,min_fee_cents,max_fee_cents,is_active)
    VALUES ('transfer',$1,$2,$3,$4,$5,$6) RETURNING *`,[terms.currencyCode,terms.fixedCents,terms.percentageBps,terms.minFeeCents,terms.maxFeeCents,terms.isActive]);
  return row;
}
function creatableFeeCurrencies(rows){
  const existing=new Set(rows.filter(r=>r.operation_type==='transfer').map(r=>r.currency_code));
  return require('./oxsteedCreditService').SUPPORTED_CREDIT_CURRENCIES.filter(c=>!existing.has(c));
}

async function updateFeeScheduleRow(client, { id, fixedCents, percentageBps, minFeeCents, maxFeeCents, isActive, expectedVersion }) {
  // Check and lock the exact row immediately before the checker writes it.
  if(expectedVersion!==undefined){
    const {rows:[old]}=await client.query('SELECT * FROM oxsteed_credit_fee_schedule WHERE id=$1 FOR UPDATE',[id]);
    if(!old)return null;
    const next=prepareFeeChange(old,{fixedCents,percentageBps,minFeeCents,maxFeeCents,isActive,expectedVersion});
    ({fixedCents,percentageBps,minFeeCents,maxFeeCents,isActive}=next);
  }
  // Explicit null clears max_fee_cents (no cap); undefined leaves it alone.
  const { rows } = await client.query(
    `UPDATE oxsteed_credit_fee_schedule
        SET fixed_cents = COALESCE($2, fixed_cents),
            percentage_bps = COALESCE($3, percentage_bps),
            min_fee_cents = COALESCE($4, min_fee_cents),
            max_fee_cents = CASE WHEN $5::boolean THEN NULL ELSE COALESCE($6, max_fee_cents) END,
            is_active = COALESCE($7, is_active),
            updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [id,
     fixedCents ?? null,
     percentageBps ?? null,
     minFeeCents ?? null,
     maxFeeCents === null,
     maxFeeCents ?? null,
     isActive ?? null]
  );
  return rows[0] || null;
}

module.exports = {
  OPERATION_TYPES,
  feeVersion,prepareFeeChange,publicFeeRow,prepareNewFeeChange,previewNewFeeChange,insertNewFeeScheduleRow,creatableFeeCurrencies,
  quoteFee,
  computeFeeFromSchedule,
  getFeeScheduleRow,
  listFeeSchedule,
  updateFeeScheduleRow,
};
