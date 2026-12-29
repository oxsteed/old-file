'use strict';

const logger = require('../utils/logger');
const clinicService = require('../services/clinicService');
const lab = require('../services/clinicLabService');

function handle(res, promise, status = 200) {
  return promise
    .then((data) => res.status(status).json(data))
    .catch((err) => {
      if (err instanceof clinicService.ClinicError) {
        return res.status(err.status).json({ error: err.message });
      }
      // Database, crypto and JSON errors must not place clinical prose,
      // patient records, decrypted values or malformed ciphertext in logs.
      logger.error('Clinic lab request failed');
      return res.status(500).json({ error: 'Clinic lab request failed' });
    });
}

function requireUser(req, res) {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Authentication required' });
    return null;
  }
  return req.user.id;
}

exports.createLabTest = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res,
    lab.createLabTest(req.params.clinicId, userId, req.body || {}), 201);
};

exports.listLabTests = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.listLabTests(req.params.clinicId, userId));
};

exports.orderLab = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.orderLab(
    req.params.clinicId, userId, req.params.visitId, req.body || {}), 201);
};

exports.listVisitLabOrders = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.listVisitLabOrders(
    req.params.clinicId, userId, req.params.visitId));
};

exports.listWorklist = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.listLabWorklist(req.params.clinicId, userId));
};

exports.collectSample = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.collectSample(
    req.params.clinicId, userId, req.params.orderId));
};

exports.resultLab = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.resultLab(
    req.params.clinicId, userId, req.params.orderId, req.body || {}));
};

exports.amendLabResult = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.amendLabResult(
    req.params.clinicId, userId, req.params.orderId, req.body || {}));
};

exports.cancelLabOrder = (req, res) => {
  const userId = requireUser(req, res);
  if (!userId) return;
  return handle(res, lab.cancelLabOrder(
    req.params.clinicId, userId, req.params.orderId));
};
