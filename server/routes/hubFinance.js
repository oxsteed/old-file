'use strict';
const router=require('express').Router();
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireCountryOnFile,requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const verify=require('../middleware/requireEmailVerified'),terms=require('../middleware/requireTermsAcceptance');
const restriction=require('../middleware/checkRestrictions')('checkout');
const {paymentsLimiter}=require('../middleware/rateLimiter');
const {requireHubOperations}=require('../services/hubOperationsGate');
const finance=require('../services/hubFinanceService');
const {AppError}=require('../middleware/errorHandler');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
router.use(requireAuth,requireHubOperations,rejectImpersonated,requireCountryOnFile(),requireLogisticsCapability('warehouse.view'));
function haiti(req,res,next){if(req.buyerCountry!=='HT')return res.status(404).json({code:'hub_finance_scope'});return next();}
function handle(fn){return async(req,res,next)=>{try{const data=await fn(req);return res.json({data});}catch(e){return next(e);}};}
router.post('/rentals/:reservationId/fund',haiti,verify,terms,restriction,paymentsLimiter,handle(req=>{
 const body=req.body,id=req.params.reservationId;
 if(!uuid.test(id)||!body||Object.keys(body).length!==2||typeof body.acceptedMinor!=='string'||body.currency!=='HTG')
   throw new AppError('Exact accepted HTG quote required',400,'hub_finance_terms');
 return withTransaction(pool,db=>finance.fundRental(db,{reservationId:id,actorUserId:req.user.id,acceptedMinor:body.acceptedMinor,currency:body.currency}),'hub_rental_fund');
}));
router.get('/statements/:custodyId',haiti,handle(req=>{
 if(!uuid.test(req.params.custodyId))throw new AppError('Invalid Hub custody',400,'hub_finance_scope');
 return withTransaction(pool,db=>finance.statement(db,{custodyId:req.params.custodyId,actorUserId:req.user.id}),'hub_finance_statement');
}));
module.exports=router;
