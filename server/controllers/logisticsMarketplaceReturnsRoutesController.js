'use strict';
const svc = require('../services/logisticsMarketplaceReturnsRoutesService');

function handle(err, next) {
  if (err && err.statusCode) {
    const AppError = require('../utils/appError');
    return next(new AppError(err.message, err.statusCode, err.code || 'validation_failed'));
  }
  return next(err);
}

exports.listListings = async (req, res, next) => {
  try {
    const result = await svc.listMarketplaceListings(req.query);
    res.json({ success: true, ...result });
  } catch (err) { handle(err, next); }
};

exports.createReturn = async (req, res, next) => {
  try {
    const row = await svc.createReturnCase(req.user.id, req.body || {});
    res.status(201).json({ success: true, data: row });
  } catch (err) { handle(err, next); }
};

exports.listReturns = async (req, res, next) => {
  try {
    const rows = await svc.listReturnCases(req.user.id, {
      isOperator: Boolean(req.isAdmin),
      status: req.query.status,
    });
    res.json({ success: true, data: rows });
  } catch (err) { handle(err, next); }
};

function transition(isOperator) {
  return async (req, res, next) => {
  try {
    const row = await svc.transitionReturnCase(req.params.id, req.user.id, {
      status: (req.body || {}).status,
      disposition: (req.body || {}).disposition ?? null,
      isOperator,
    });
    res.json({ success: true, data: row });
  } catch (err) { handle(err, next); }
  };
}
exports.transitionReturn = transition(false);
// Behind requireWarehouseOps in the router: custody/inspection/restock steps.
exports.transitionReturnOperator = transition(true);

exports.createRecurringRoute = async (req, res, next) => {
  try {
    const row = await svc.createRecurringRoute(req.user.id, req.body || {});
    res.status(201).json({ success: true, data: row });
  } catch (err) { handle(err, next); }
};

exports.listRecurringRoutes = async (req, res, next) => {
  try {
    res.json({ success: true, data: await svc.listRecurringRoutes(req.user.id) });
  } catch (err) { handle(err, next); }
};

exports.updateRecurringRouteStatus = async (req, res, next) => {
  try {
    const row = await svc.updateRecurringRouteStatus(req.params.id, req.user.id, (req.body || {}).status);
    res.json({ success: true, data: row });
  } catch (err) { handle(err, next); }
};
