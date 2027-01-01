// QR Code Generator Controller
// Handles CRUD for QR code generation, storage, and retrieval

const db = require('../db');
const logger = require('../utils/logger');
const { uuidv4 } = require('../utils/uuid');
const path = require('path');
const fs = require('fs').promises;
const crypto = require('crypto');

const { QR_UPLOAD_DIR } = require('../utils/qrCodeStorage');
const { resolveStripeTaxCode } = require('../pricing/pricingRegistry');

const exportPricing = require('../services/qrExportPricing');
const QR_WORKSPACES = new Set(['custom', 'warehouse', 'restaurant']);
// Uploaded logo images: only PNG is accepted. SVG must never be accepted here
// because the decoded bytes are written to disk and served same-origin via
// /qr-codes, which would turn an attacker-controlled SVG into stored XSS.
// (Server-side SVG export is rendered in the browser from QR data, not from
// an uploaded file, and is unaffected by this restriction.)
const QR_UPLOAD_IMAGE_MAX_BYTES = 2 * 1024 * 1024; // 2 MB decoded cap
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function isPngBuffer(buffer) {
  return Buffer.isBuffer(buffer)
    && buffer.length >= PNG_MAGIC.length
    && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC);
}
const QR_TEMPLATE_KEYS = new Set([
  'custom', 'warehouse-location', 'dock-door', 'inventory-bin', 'pallet-asset',
  'restaurant-table', 'kitchen-station', 'pickup-order', 'menu-promo',
]);
const QR_CODE_TYPES = new Set(['qr', 'code128', 'ean13']);
let stripeClient = null;

function getStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) {
    const error = new Error('Stripe is not configured on the server');
    error.code = 'stripe_not_configured';
    error.statusCode = 503;
    throw error;
  }
  if (!stripeClient) stripeClient = require('../practice/stripeClient.js').getStripeClient();
  return stripeClient;
}

function getQrExportBaseUrl() {
  return (process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com').replace(/\/+$/, '');
}

function isValidQrKey(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isValidQrExportFormat(value) {
  return typeof value === 'string' && exportPricing.isFormat(value);
}

function sendQrExportError(res, error, fallbackMessage = 'Unable to process QR export payment') {
  const status = error.statusCode || error.status || (error.code === 'stripe_not_configured' ? 503 : 500);
  return res.status(status).json({
    error: status >= 500 ? fallbackMessage : error.message,
    code: error.code || 'qr_export_payment_failed',
  });
}

function requireQrExportCheckout(session) {
  const id = typeof session?.id === 'string' ? session.id.trim() : '';
  const url = typeof session?.url === 'string' ? session.url.trim() : '';
  if (!id || !/^https:\/\//i.test(url)) {
    const error = new Error('QR export checkout is temporarily unavailable');
    error.statusCode = 503;
    error.code = 'qr_export_checkout_unavailable';
    throw error;
  }
  return { ...session, id, url };
}

// ────────────────────────────────────────────────────────────────────────────
// CREATE - Generate and save a new QR code
// ────────────────────────────────────────────────────────────────────────────
exports.createQRCode = async (req, res, next) => {
  const client = await db.connect();
  try {
    const {
      title, url, logoUrl, dotColor, backgroundColor, dotStyle, size, imageData, imageFormat,
      workspace = 'custom', templateKey = 'custom', labelData = {}, codeType = 'qr',
    } = req.body;
    const userId = req.user.id;

    // Validate input
    if (!title || !url) {
      return res.status(400).json({ error: 'title and url are required' });
    }

    if (title.length > 255) {
      return res.status(400).json({ error: 'title must be 255 characters or less' });
    }

    if (!['square', 'rounded', 'dots', 'classy', 'classy-rounded'].includes(dotStyle)) {
      return res.status(400).json({ error: 'invalid dot_style' });
    }

    if (size < 100 || size > 1000) {
      return res.status(400).json({ error: 'size must be between 100 and 1000' });
    }

    if (imageFormat !== 'png') {
      return res.status(400).json({ error: 'imageFormat must be png', code: 'invalid_image_format' });
    }

    if (!QR_WORKSPACES.has(workspace) || !QR_TEMPLATE_KEYS.has(templateKey)) {
      return res.status(400).json({ error: 'invalid QR operational template' });
    }

    if (!QR_CODE_TYPES.has(codeType)) {
      return res.status(400).json({ error: 'invalid codeType' });
    }

    if (!labelData || typeof labelData !== 'object' || Array.isArray(labelData)
      || Buffer.byteLength(JSON.stringify(labelData), 'utf8') > 8192) {
      return res.status(400).json({ error: 'labelData must be a small JSON object' });
    }

    // Validate hex colors
    const hexColorRegex = /^#[0-9a-fA-F]{6}$/;
    if (!hexColorRegex.test(dotColor) || !hexColorRegex.test(backgroundColor)) {
      return res.status(400).json({ error: 'invalid color format (must be hex)' });
    }

    // Save QR code image if provided. The decoded bytes must be a real PNG
    // within the size cap before they are written to disk; anything else
    // (SVG, scripts, oversized payloads) is rejected with a 400.
    let imageUrl = null;
    if (imageData) {
      if (typeof imageData !== 'string' || !imageData.length) {
        return res.status(400).json({ error: 'imageData must be a base64 string or data URL', code: 'invalid_image_data' });
      }

      let buffer;
      try {
        // imageData should be base64 or data URL
        if (imageData.startsWith('data:')) {
          // Remove data URL prefix
          const base64Data = imageData.split(',')[1];
          buffer = Buffer.from(base64Data, 'base64');
        } else {
          buffer = Buffer.from(imageData, 'base64');
        }
      } catch (err) {
        logger.warn('qrCodesController.createQRCode: invalid base64 image data', { userId, err: err.message });
        return res.status(400).json({ error: 'imageData is not valid base64', code: 'invalid_image_data' });
      }

      if (buffer.length > QR_UPLOAD_IMAGE_MAX_BYTES) {
        return res.status(400).json({ error: 'Image must be 2 MB or smaller', code: 'image_too_large' });
      }

      if (!isPngBuffer(buffer)) {
        return res.status(400).json({ error: 'Uploaded image must be a PNG file', code: 'invalid_image_format' });
      }

      try {
        const filename = `${uuidv4()}.png`;
        const filepath = path.join(QR_UPLOAD_DIR, filename);
        await fs.mkdir(QR_UPLOAD_DIR, { recursive: true });
        await fs.writeFile(filepath, buffer);
        imageUrl = `/qr-codes/${filename}`;
      } catch (err) {
        logger.error('qrCodesController.createQRCode: failed to save image', { err: err.message, userId });
        return res.status(500).json({ error: 'Failed to save QR image' });
      }
    }

    // Insert into database
    const query = `
      INSERT INTO qr_codes (user_id, title, url, logo_url, dot_color, background_color, dot_style, size, image_url, image_format, workspace, template_key, label_data, code_type)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
      RETURNING *;
    `;

    const result = await client.query(query, [
      userId,
      title,
      url,
      logoUrl || null,
      dotColor,
      backgroundColor,
      dotStyle,
      size,
      imageUrl,
      imageFormat,
      workspace,
      templateKey,
      labelData,
      codeType,
    ]);

    res.status(201).json({
      success: true,
      data: result.rows[0],
    });
  } catch (err) {
    logger.error('qrCodesController.createQRCode: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to create QR code' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// READ - Get all QR codes for authenticated user
// ────────────────────────────────────────────────────────────────────────────
exports.getQRCodes = async (req, res, next) => {
  const client = await db.connect();
  try {
    const userId = req.user.id;
    const { limit = 20, offset = 0 } = req.query;

    const limitNum = Math.min(parseInt(limit) || 20, 100);
    const offsetNum = Math.max(parseInt(offset) || 0, 0);

    const query = `
      SELECT * FROM qr_codes
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT $2 OFFSET $3;
    `;

    const countQuery = `
      SELECT COUNT(*) as total FROM qr_codes WHERE user_id = $1;
    `;

    const [qrCodesResult, countResult] = await Promise.all([
      client.query(query, [userId, limitNum, offsetNum]),
      client.query(countQuery, [userId]),
    ]);

    res.json({
      success: true,
      data: qrCodesResult.rows,
      pagination: {
        limit: limitNum,
        offset: offsetNum,
        total: parseInt(countResult.rows[0].total),
        hasMore: offsetNum + limitNum < parseInt(countResult.rows[0].total),
      },
    });
  } catch (err) {
    logger.error('qrCodesController.getQRCodes: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to retrieve QR codes' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// READ - Get single QR code by ID
// ────────────────────────────────────────────────────────────────────────────
exports.getQRCode = async (req, res, next) => {
  const client = await db.connect();
  try {
    const userId = req.user.id;
    const { id } = req.params;

    const query = `
      SELECT * FROM qr_codes
      WHERE id = $1 AND user_id = $2;
    `;

    const result = await client.query(query, [id, userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'QR code not found' });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (err) {
    logger.error('qrCodesController.getQRCode: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to retrieve QR code' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// UPDATE - Update QR code metadata
// ────────────────────────────────────────────────────────────────────────────
exports.updateQRCode = async (req, res, next) => {
  const client = await db.connect();
  try {
    const userId = req.user.id;
    const { id } = req.params;
    const {
      title, url, logoUrl, dotColor, backgroundColor, dotStyle, size,
      workspace, templateKey, labelData,
      codeType,
    } = req.body;

    // Build dynamic update query
    const updates = [];
    const values = [id, userId];
    let paramCount = 2;

    if (title !== undefined) {
      paramCount++;
      updates.push(`title = $${paramCount}`);
      values.push(title);
    }

    if (url !== undefined) {
      paramCount++;
      updates.push(`url = $${paramCount}`);
      values.push(url);
    }

    if (logoUrl !== undefined) {
      paramCount++;
      updates.push(`logo_url = $${paramCount}`);
      values.push(logoUrl || null);
    }

    if (dotColor !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(dotColor)) {
        return res.status(400).json({ error: 'invalid dotColor format' });
      }
      paramCount++;
      updates.push(`dot_color = $${paramCount}`);
      values.push(dotColor);
    }

    if (backgroundColor !== undefined) {
      if (!/^#[0-9a-fA-F]{6}$/.test(backgroundColor)) {
        return res.status(400).json({ error: 'invalid backgroundColor format' });
      }
      paramCount++;
      updates.push(`background_color = $${paramCount}`);
      values.push(backgroundColor);
    }

    if (dotStyle !== undefined) {
      if (!['square', 'rounded', 'dots', 'classy', 'classy-rounded'].includes(dotStyle)) {
        return res.status(400).json({ error: 'invalid dot_style' });
      }
      paramCount++;
      updates.push(`dot_style = $${paramCount}`);
      values.push(dotStyle);
    }

    if (size !== undefined) {
      if (size < 100 || size > 1000) {
        return res.status(400).json({ error: 'size must be between 100 and 1000' });
      }
      paramCount++;
      updates.push(`size = $${paramCount}`);
      values.push(size);
    }

    if (workspace !== undefined) {
      if (!QR_WORKSPACES.has(workspace)) return res.status(400).json({ error: 'invalid workspace' });
      paramCount++;
      updates.push(`workspace = $${paramCount}`);
      values.push(workspace);
    }

    if (templateKey !== undefined) {
      if (!QR_TEMPLATE_KEYS.has(templateKey)) return res.status(400).json({ error: 'invalid templateKey' });
      paramCount++;
      updates.push(`template_key = $${paramCount}`);
      values.push(templateKey);
    }

    if (labelData !== undefined) {
      if (!labelData || typeof labelData !== 'object' || Array.isArray(labelData)
        || Buffer.byteLength(JSON.stringify(labelData), 'utf8') > 8192) {
        return res.status(400).json({ error: 'labelData must be a small JSON object' });
      }
      paramCount++;
      updates.push(`label_data = $${paramCount}`);
      values.push(labelData);
    }

    if (codeType !== undefined) {
      if (!QR_CODE_TYPES.has(codeType)) return res.status(400).json({ error: 'invalid codeType' });
      paramCount++;
      updates.push(`code_type = $${paramCount}`);
      values.push(codeType);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'no fields to update' });
    }

    paramCount++;
    updates.push(`updated_at = CURRENT_TIMESTAMP`);

    const query = `
      UPDATE qr_codes
      SET ${updates.join(', ')}
      WHERE id = $1 AND user_id = $2
      RETURNING *;
    `;

    const result = await client.query(query, values);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'QR code not found' });
    }

    res.json({
      success: true,
      data: result.rows[0],
    });
  } catch (err) {
    logger.error('qrCodesController.updateQRCode: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to update QR code' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// DELETE - Delete QR code
// ────────────────────────────────────────────────────────────────────────────
exports.deleteQRCode = async (req, res, next) => {
  const client = await db.connect();
  try {
    const userId = req.user.id;
    const { id } = req.params;

    const query = `
      DELETE FROM qr_codes
      WHERE id = $1 AND user_id = $2
      RETURNING id, image_url;
    `;

    const result = await client.query(query, [id, userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'QR code not found' });
    }

    // Clean up file if it exists
    if (result.rows[0].image_url) {
      try {
        const filename = result.rows[0].image_url.split('/').pop();
        const filepath = path.join(QR_UPLOAD_DIR, filename);
        await fs.unlink(filepath);
      } catch (err) {
        logger.warn('qrCodesController.deleteQRCode: failed to delete file', { err: err.message });
      }
    }

    res.json({
      success: true,
      message: 'QR code deleted',
    });
  } catch (err) {
    logger.error('qrCodesController.deleteQRCode: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to delete QR code' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// DOWNLOAD - Track and download QR code
// ────────────────────────────────────────────────────────────────────────────
exports.downloadQRCode = async (req, res, next) => {
  const client = await db.connect();
  try {
    const userId = req.user.id;
    const { id } = req.params;
    // Accept query parameters for the browser client and the legacy body form
    // so the endpoint remains compatible with existing callers.
    const format = req.query.format || req.body?.format || 'png';

    if (!['png', 'svg'].includes(format)) {
      return res.status(400).json({ error: 'format must be png or svg' });
    }

    const query = `
      SELECT * FROM qr_codes
      WHERE id = $1 AND user_id = $2;
    `;

    const result = await client.query(query, [id, userId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'QR code not found' });
    }

    const qrCode = result.rows[0];

    // Log download
    try {
      const ipHash = crypto.createHash('sha256').update(req.ip || '').digest('hex');
      const userAgentHash = crypto.createHash('sha256').update(req.get('user-agent') || '').digest('hex');

      await client.query(
        `INSERT INTO qr_code_downloads (qr_code_id, user_id, download_format, ip_hash, user_agent_hash)
         VALUES ($1, $2, $3, $4, $5);`,
        [id, userId, format, ipHash, userAgentHash]
      );

      // Update download count
      await client.query(
        `UPDATE qr_codes SET download_count = download_count + 1 WHERE id = $1;`,
        [id]
      );
    } catch (err) {
      logger.warn('qrCodesController.downloadQRCode: failed to log download', { err: err.message });
    }

    // Return the QR code data (frontend will handle the actual download)
    res.json({
      success: true,
      data: {
        id: qrCode.id,
        title: qrCode.title,
        imageUrl: qrCode.image_url,
        imageFormat: qrCode.image_format,
      },
    });
  } catch (err) {
    logger.error('qrCodesController.downloadQRCode: error', { err: err.message, userId: req.user?.id });
    res.status(500).json({ error: 'Failed to download QR code' });
  } finally {
    client.release();
  }
};

// ────────────────────────────────────────────────────────────────────────────
// EXPORT CHECKOUT - Create a verified one-time watermark-removal purchase
// ────────────────────────────────────────────────────────────────────────────
function validateExportInput(req,res){
  const {qrKey,format}=req.body||{};
  if(!isValidQrKey(qrKey)){res.status(400).json({error:'qrKey must be a SHA-256 hex digest',code:'invalid_qr_key'});return null;}
  if(!isValidQrExportFormat(format)){res.status(400).json({error:'Unsupported QR export format',code:'invalid_qr_export_format'});return null;}
  return {qrKey,format};
}

exports.quoteQrExportCheckout=async(req,res)=>{
 const input=validateExportInput(req,res);if(!input)return;
 res.set('Cache-Control','private, no-store');
 try{return res.json({success:true,data:await exportPricing.quote(db,req.user.id,input.qrKey,input.format)});}
 catch(err){return sendQrExportError(res,err,'QR export pricing is temporarily unavailable');}
};

exports.createQrExportCheckout = async (req, res) => {
 const input=validateExportInput(req,res);if(!input)return;
 const userId=req.user.id,{qrKey,format}=input;
 res.set('Cache-Control','private, no-store');
 const send=data=>res.json({success:true,data});
 try{
  let row=await exportPricing.find(db,userId,qrKey);
  if(row?.status==='paid')return send(exportPricing.publicTerms(row));
  const stripe=getStripeClient();
  row=await exportPricing.pin(db,userId,qrKey,format,req.body?.expectedPrice);
  // At most one verified expired-session rotation per request. A concurrent
  // retry that won the CAS owns the durable new attempt.
  if(row.status==='paid')return send(exportPricing.publicTerms(row));
  if(row.stripe_checkout_session_id){
   const session=await stripe.checkout.sessions.retrieve(row.stripe_checkout_session_id);
   exportPricing.requireMatch(row,session);
   if(session.payment_status==='paid')return send(exportPricing.publicTerms(await exportPricing.markPaid(db,row,session)));
   if(session.status==='open'){
    const checkout=requireQrExportCheckout(session);
    return send({...exportPricing.publicTerms(row),url:checkout.url,sessionId:checkout.id});
   }
   if(session.status!=='expired'||session.payment_status!=='unpaid')throw Object.assign(new Error('Existing QR checkout requires reconciliation'),{code:'qr_export_checkout_unavailable',statusCode:503});
   row=await exportPricing.rotateExpired(db,row);
   if(row?.status==='paid')return send(exportPricing.publicTerms(row));
   if(!row||row.stripe_checkout_session_id)throw Object.assign(new Error('Existing QR checkout is being reconciled'),{code:'qr_export_checkout_unavailable',statusCode:503});
  }
  await exportPricing.assertAttemptLive(db,row);
  const price=exportPricing.terms(row);
  // Exact replay of the pinned attempt survives a lost Stripe-response or
  // database bind acknowledgement. Do not include mutable email/form data.
  const session=await stripe.checkout.sessions.create({
   mode:'payment',payment_method_types:['card'],
   line_items:[{price_data:{currency:price.currency,unit_amount:price.amountCents,product_data:{
    tax_code:resolveStripeTaxCode('verify'),name:'OxSteed QR watermark removal',description:'One-time watermark-free export for one QR configuration'}},quantity:1}],
   metadata:{userId:String(userId),qrKey,format:row.format,product:'qr_export_watermark_removal',
    checkoutAttemptId:row.checkout_attempt_id,policyVersion:String(price.policyVersion)},
   success_url:`${getQrExportBaseUrl()}/qr-generator?qr_payment=success&session_id={CHECKOUT_SESSION_ID}`,
   cancel_url:`${getQrExportBaseUrl()}/qr-generator?qr_payment=cancelled`,
  },{idempotencyKey:`qr-export:${row.checkout_attempt_id}`});
  const bound=await exportPricing.bindSession(db,row,session);
  if(session.payment_status==='paid')return send(exportPricing.publicTerms(await exportPricing.markPaid(db,bound,session)));
  if(session.status!=='open')throw Object.assign(new Error('Existing QR checkout requires reconciliation'),{code:'qr_export_checkout_unavailable',statusCode:503});
  const checkout=requireQrExportCheckout(session);
  return send({...exportPricing.publicTerms(bound),url:checkout.url,sessionId:checkout.id});
 }catch(err){
  logger.error('qrCodesController.createQrExportCheckout: error',{userId,qrKey,error:err.message});
  return sendQrExportError(res,err);
 }
};

exports.verifyQrExportCheckout = async (req,res)=>{
 const userId=req.user.id,{sessionId,qrKey}=req.body||{};
 if(typeof sessionId!=='string'||!sessionId||sessionId.length>255||!isValidQrKey(qrKey))return res.status(400).json({error:'sessionId and qrKey are required',code:'invalid_qr_export_verification'});
 res.set('Cache-Control','private, no-store');
 try{
  // Load only the owner's pinned record, never a provider session supplied
  // by a different user or a superseded attempt.
  const row=await exportPricing.find(db,userId,qrKey);
  if(!row||row.stripe_checkout_session_id!==sessionId)return res.status(403).json({error:'This payment does not belong to the requested QR export',code:'qr_export_payment_mismatch'});
  const session=await getStripeClient().checkout.sessions.retrieve(sessionId);
  exportPricing.requireMatch(row,session);
  if(session.payment_status!=='paid')return res.json({success:true,data:{paid:false,status:session.payment_status||session.status||'pending'}});
  const paid=await exportPricing.markPaid(db,row,session);
  return res.json({success:true,data:{...exportPricing.publicTerms(paid),format:paid.format}});
 }catch(err){
  logger.error('qrCodesController.verifyQrExportCheckout: error',{userId,sessionId,qrKey,error:err.message});
  return sendQrExportError(res,err,'Unable to verify QR export payment');
 }
};
