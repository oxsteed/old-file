'use strict';

const service = require('../services/quickComposeService');

exports.getConfig = (req, res) => {
  res.set('Cache-Control', 'private, max-age=300');
  res.json(service.quickComposeConfig());
};

exports.suggest = async (req, res, next) => {
  try {
    const { domain, text, options } = req.body || {};
    // Guests (public intake, Direct quote) get keyword suggestions only, so
    // anonymous traffic never reaches the model.
    const result = await service.suggestFields({ domain: String(domain || ''), text, options, useAi: Boolean(req.user?.id) });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.parseMenu = async (req, res, next) => {
  try {
    res.json(await service.parseMenu({ text: req.body?.text, file: req.file }));
  } catch (err) {
    next(err);
  }
};

exports.parseReceipt = async (req, res, next) => {
  try {
    res.json(await service.parseReceipt({ text: req.body?.text, file: req.file }));
  } catch (err) {
    next(err);
  }
};
