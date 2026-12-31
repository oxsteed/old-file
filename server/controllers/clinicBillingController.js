'use strict';

const logger = require('../utils/logger');
const clinicService = require('../services/clinicService');
const billing = require('../services/clinicBillingService');
const pharmacy = require('../services/clinicPharmacyService');

function handle(res, promise, status = 200) {
  return promise
    .then((data) => res.status(status).json(data))
    .catch((err) => {
      if (err instanceof clinicService.ClinicError) {
        return res.status(err.status).json({ error: err.message });
      }
      // Database/crypto errors may contain clinical or patient input.
      logger.error('Clinic billing request failed');
      return res.status(500).json({ error: 'Clinic billing request failed' });
    });
}

function requireUser(req, res) {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return req.user.id;
}

exports.getSettings = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.getBillingSettings(req.params.clinicId, userId));
};

exports.setCreditRate = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.setCreditRate(req.params.clinicId, userId, req.body || {}));
};

exports.setMedicationPrice = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, pharmacy.setMedicationPrice(
    req.params.clinicId, userId, req.params.medicationId, req.body || {}));
};

exports.createInvoice = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    billing.createInvoice(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listInvoices = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.listInvoices(req.params.clinicId, userId, {
    status: req.query.status || null,
    limit: req.query.limit, after: req.query.after,
  }));
};

exports.getInvoice = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.getInvoice(
    req.params.clinicId, userId, req.params.invoiceId));
};

exports.addLine = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.addLine(
    req.params.clinicId, userId, req.params.invoiceId, req.body || {}), 201);
};

exports.removeLine = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.removeLine(
    req.params.clinicId, userId, req.params.invoiceId, req.params.lineId));
};

exports.setDiscount = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.setDiscount(
    req.params.clinicId, userId, req.params.invoiceId, req.body || {}));
};

exports.issueInvoice = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.issueInvoice(
    req.params.clinicId, userId, req.params.invoiceId));
};

exports.recordPayment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.recordPayment(
    req.params.clinicId, userId, req.params.invoiceId, req.body || {}), 201);
};

exports.voidPayment = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.voidPayment(
    req.params.clinicId, userId, req.params.paymentId, req.body || {}));
};

exports.voidInvoice = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.voidInvoice(
    req.params.clinicId, userId, req.params.invoiceId, req.body || {}));
};

exports.reconciliation = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, billing.reconciliation(
    req.params.clinicId, userId, req.query.date || null));
};

exports.lookupPaymentOperation = (req,res) => {
  const userId=requireUser(req,res);if(!userId)return;
  return handle(res,billing.lookupPaymentOperation(req.params.clinicId,userId,req.body||{}));
};
