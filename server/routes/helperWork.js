'use strict';
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { generalLimiter } = require('../middleware/rateLimiter');
const { requireHelperCapability } = require('../middleware/requireAccess');
const service = require('../services/helperWorkService');
router.use(authenticate, generalLimiter, (_req,res,next)=>{res.set('Cache-Control','no-store');next();});
// H-9: helper-only surfaces (discovery, capacity, work board, templates,
// reviews, quality, earnings) require the helper capability; job-participant
// surfaces (work records, portfolio requests, support) are scoped in their services.
const handle = fn => async (req,res,next) => { try { await fn(req,res); } catch(error) { next(error); } };
const capacity=require('../services/helperCapacityService');
const discovery=require('../services/helperDiscoveryService');
const portfolio=require('../services/helperPortfolioService');
router.post('/portfolio-requests/:jobId/upload',rejectImpersonated,require('../middleware/upload').single('file'),require('../middleware/validateFileUpload'),handle(async(req,res)=>res.status(201).json(await portfolio.upload(req.params.jobId,req.user.id,req.file))));
router.get('/portfolio-requests/:jobId/:requestId/image',require('../controllers/helperPortfolioImage'));
router.get('/discovery',requireHelperCapability,handle(async(req,res)=>res.json({preferences:await discovery.preferences(req.user.id)})));
router.put('/discovery',requireHelperCapability,rejectImpersonated,handle(async(req,res)=>res.json({preferences:await discovery.save(req.user.id,req.body)})));
router.get('/suitability/:jobId',requireHelperCapability,handle(async(req,res)=>res.json(await discovery.preview(req.user.id,req.params.jobId))));
router.get('/portfolio-requests/:jobId',handle(async(req,res)=>res.json(await portfolio.list(req.params.jobId,req.user.id))));
router.post('/portfolio-requests/:jobId',rejectImpersonated,handle(async(req,res)=>res.status(201).json({request:await portfolio.create(req.params.jobId,req.user.id,req.body)})));
router.post('/portfolio-requests/:jobId/:requestId',rejectImpersonated,handle(async(req,res)=>res.json({request:await portfolio.decide(req.params.jobId,req.params.requestId,req.user.id,req.body)})));
router.get('/capacity',requireHelperCapability,handle(async(req,res)=>res.json({policy:await capacity.read(req.user.id)})));
router.put('/capacity',requireHelperCapability,rejectImpersonated,handle(async(req,res)=>res.json({policy:await capacity.save(req.user.id,req.body)})));
router.get('/work-board',requireHelperCapability,handle(async(req,res)=>res.json({jobs:await service.board(req.user.id)})));
router.get('/work-templates',requireHelperCapability,handle(async(req,res)=>res.json({templates:await service.templates(req.user.id)})));
router.post('/work-templates',requireHelperCapability,rejectImpersonated,handle(async(req,res)=>res.status(201).json({template:await service.createTemplate(req.user.id,req.body)})));
router.delete('/work-templates/:id',requireHelperCapability,rejectImpersonated,handle(async(req,res)=>{await service.removeTemplate(req.user.id,req.params.id);res.sendStatus(204);}));
router.get('/work-records/:jobId',handle(async(req,res)=>res.json(await service.read(req.params.jobId,req.user.id))));
router.put('/work-records/:jobId',rejectImpersonated,handle(async(req,res)=>res.json(await service.save(req.params.jobId,req.user.id,req.body))));
router.post('/work-records/:jobId/updates',rejectImpersonated,handle(async(req,res)=>res.status(201).json({update:await service.publish(req.params.jobId,req.user.id,req.body)})));
// Group 5 (282, G5-19): job-linked material usage lines on the work record.
router.get('/work-records/:jobId/materials',handle(async(req,res)=>res.json(await service.listMaterials(req.params.jobId,req.user.id))));
router.post('/work-records/:jobId/materials',rejectImpersonated,handle(async(req,res)=>res.status(201).json({material:await service.addMaterial(req.params.jobId,req.user.id,req.body)})));
router.delete('/work-records/:jobId/materials/:materialId',rejectImpersonated,handle(async(req,res)=>res.json(await service.removeMaterial(req.params.jobId,req.user.id,req.params.materialId))));
const reputation=require('../services/helperReputationService');
// Group 4 rest (192, 195): the helper's received reviews and quality summary.
router.get('/reviews',requireHelperCapability,handle(async(req,res)=>res.json({reviews:await reputation.myReviews(req.user.id)})));
router.get('/quality-summary',requireHelperCapability,handle(async(req,res)=>res.json(await reputation.qualitySummary(req.user.id))));
// Group 4 rest (186, 189): one job's earnings breakdown with explanations.
const jobEarnings=require('../services/helperJobEarningsService');
router.get('/jobs/:jobId/earnings',requireHelperCapability,handle(async(req,res)=>res.json(await jobEarnings.jobEarnings(req.user.id,req.params.jobId))));
// Group 4 rest (185, 190): job-linked support escalation and payment issue intake.
const jobSupport=require('../services/helperJobSupportService');
router.get('/jobs/:jobId/support',handle(async(req,res)=>res.json({tickets:await jobSupport.list(req.user.id,req.params.jobId)})));
router.post('/jobs/:jobId/support',rejectImpersonated,handle(async(req,res)=>{const out=await jobSupport.file(req.user.id,req.params.jobId,req.body);res.status(out.duplicate?200:201).json(out);}));
// Group 4 rest (194): skill endorsements. Customer actions are re-checked
// against a completed job they own; the helper record needs helper access.
const endorsements=require('../services/helperEndorsementService');
router.get('/endorsements',handle(async(req,res)=>res.json({skills:await endorsements.myRecord(req.user.id)})));
router.get('/endorsements/jobs/:jobId',handle(async(req,res)=>res.json({skills:await endorsements.optionsForJob(req.user.id,req.params.jobId)})));
router.post('/endorsements/jobs/:jobId',rejectImpersonated,handle(async(req,res)=>res.status(201).json({endorsement:await endorsements.endorse(req.user.id,req.params.jobId,req.body)})));
router.delete('/endorsements/:id',rejectImpersonated,handle(async(req,res)=>{await endorsements.withdraw(req.user.id,req.params.id);res.sendStatus(204);}));
// Group 4 rest (193): repeat customer follow-up.
const repeatCustomers=require('../services/helperRepeatCustomerService');
router.get('/repeat-customers',handle(async(req,res)=>res.json({customers:await repeatCustomers.list(req.user.id)})));
router.post('/repeat-customers/:customerId/invite',rejectImpersonated,handle(async(req,res)=>res.status(201).json({invite:await repeatCustomers.invite(req.user.id,req.params.customerId,req.body)})));
// Group 4 rest items 196-200: grow into ownership (read-only history record).
const businessTransition=require('../services/helperBusinessTransitionService');
// Owner-only business scope gate; the service re-checks ownership (defense in depth).
const ownerOfBusiness=require('../middleware/requireBusinessAccess')({allowOwnerOnly:true,resolvePermissions:false});
router.get('/business-transition',handle(async(req,res)=>res.json(await businessTransition.overview(req.user.id))));
router.post('/business-transition/records/:businessId',ownerOfBusiness,rejectImpersonated,handle(async(req,res)=>res.status(201).json({record:await businessTransition.link(req.user.id,req.params.businessId)})));
router.get('/business-transition/records/:businessId',ownerOfBusiness,handle(async(req,res)=>res.json({record:await businessTransition.record(req.user.id,req.params.businessId)})));
router.delete('/business-transition/records/:businessId',ownerOfBusiness,rejectImpersonated,handle(async(req,res)=>res.json(await businessTransition.revoke(req.user.id,req.params.businessId))));
router.post('/business-transition/records/:businessId/dismiss-intro',ownerOfBusiness,rejectImpersonated,handle(async(req,res)=>res.json(await businessTransition.dismissIntro(req.user.id,req.params.businessId))));
module.exports = router;
