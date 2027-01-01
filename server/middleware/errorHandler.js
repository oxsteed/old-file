const logger = require('../utils/logger');
const AppError = require('../utils/appError');
const { redactPath } = require('../utils/sensitiveUrl');

const IS_DEV = process.env.NODE_ENV === 'development';

/**
 * Unified Error Handler Middleware
 *
 * Catches all errors and returns consistent error responses with full logging.
 * Prevents internal server details and stack traces from leaking to the client.
 *
 * Error Response Shape:
 *   {
 *     error: string,            // Human-readable message
 *     code: string,             // Machine-readable code
 *     status: number,           // HTTP status (for debugging)
 *     timestamp: string,        // ISO 8601 timestamp
 *     requestId: string,        // For tracing
 *     fields?: object,          // Validation errors (optional)
 *     debug?: object,           // Debug info (dev only)
 *   }
 */
const errorHandler = (err, req, res, next) => {
  const requestId = req.correlationId || req.id || req.requestId || 'unknown';
  const userId = req.user?.id;

  // Extract error details
  let status = 500;
  let code = 'internal_error';
  let message = 'Internal server error';
  let fields = {};

  // Pool saturation / DB timeouts are transient capacity failures, not
  // internal errors: answer 503 with a stable code so clients can retry
  // and Sentry groups them as one known class (OXSTEED-BACKEND-3W/3X
  // previously surfaced as generic 500s). No partial-write claim is made
  // here; transactional callers roll back as before.
  if (
    err.code === 'DB_POOL_SATURATED'
    || err.code === 'DB_BUDGET_EXHAUSTED'
    || err.code === '57014'
    || err.code === '55P03'
    || /timeout expired|timeout exceeded when trying to connect/i.test(String(err.message || ''))
  ) {
    status = 503;
    code = err.code === '57014'
      ? 'db_statement_timeout'
      : err.code === '55P03'
        ? 'db_lock_timeout'
        : 'db_pool_saturated';
    message = 'Service temporarily unavailable. Please retry shortly.';
    if (typeof res.set === 'function') res.set('Retry-After', '5');
  } else if (err.code === '23514' && ['delivery_subject_active_custody','delivery_subject_unavailable','delivery_subject_lifecycle_retry'].includes(err.constraint)) {
    status=409;code=err.constraint;message=err.constraint==='delivery_subject_active_custody'?'Active delivery or parcel custody requires resolution before deletion.':err.constraint==='delivery_subject_lifecycle_retry'?'Retry this account operation.':'A newly admitted custody participant is unavailable.';
  } else if (err.code === '23514' && err.constraint === 'equipment_calendar_conflict') {
    status=409;code='equipment_calendar_conflict';message='Equipment dates conflict with another booking.';
  } else if (err.code === '23514' && err.constraint === 'equipment_previous_rental_overdue') {
    // G11-B4 (D-611): the calendar-guard trigger refused a direct insert
    // while an earlier rental of the tool is overdue and unreturned.
    status = 409; code = 'previous_rental_overdue'; message = 'A previous rental of this tool is overdue and has not been returned yet.';
  } else if (err.code === '23514' && ['helper_daily_capacity','helper_travel_conflict'].includes(err.constraint)) {
    status = 409; code = err.constraint; message = 'The helper capacity or travel buffer does not allow this booking.';
  } else if (err instanceof AppError) {
    // Known application error
    status = err.status || 500;
    code = err.code || 'app_error';
    message = err.message;
    fields = err.fields || {};
  } else if (err.statusCode) {
    // Legacy error format compatibility
    status = err.statusCode;
    code = err.code || 'internal_error';
    message = err.message;
    fields = err.fields || {};
  } else if (err.name === 'ValidationError') {
    // Joi or schema validation errors
    status = 400;
    code = 'validation_failed';
    message = 'Validation failed';
    if (err.details) {
      err.details.forEach((detail) => {
        const path = detail.path.join('.');
        fields[path] = detail.message;
      });
    }
  } else if (err.name === 'MulterError') {
    status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    code = err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'invalid_upload';
    message = err.code === 'LIMIT_FILE_SIZE'
      ? 'File is too large. Upload an image smaller than 10 MB.'
      : 'The uploaded file could not be accepted.';
  } else if (err.name === 'UnauthorizedError') {
    status = 401;
    code = 'unauthorized';
    message = err.message || 'Unauthorized';
  } else if (err.name === 'JsonWebTokenError') {
    status = 401;
    code = 'invalid_token';
    message = 'Invalid or expired token';
  } else if (err.name === 'TypeError' && err.message.includes('Cannot read')) {
    // Null reference error
    status = 500;
    code = 'internal_error';
    message = 'Internal server error';
  } else if (err.message) {
    // Other errors
    message = err.message;
  }

  // Sanitize message for production (don't leak database errors, etc.)
  // The db_pool_saturated message above is already generic and safe.
  // A trusted, scoped rollout refusal is intentionally user-visible, not
  // a generic internal failure. Require the exact AppError authority and
  // render a constant message, never arbitrary error text or an auto-retry.
  const stationParcelReleaseFenced = err instanceof AppError &&
    err.status === 503 && err.code === 'station_parcel_release_fenced' &&
    status === 503 && code === 'station_parcel_release_fenced';
  if (stationParcelReleaseFenced) {
    message = 'This Station or parcel operation is temporarily unavailable during an update.';
    fields = {};
    if (typeof res.set === 'function') res.set('Cache-Control', 'no-store');
  } else if (status >= 500 && !IS_DEV && code !== 'db_pool_saturated'
    && code !== 'db_statement_timeout' && code !== 'db_lock_timeout') {
    message = 'Internal server error';
  }

  // Determine log level
  const logLevel = status >= 500 ? 'error' : 'warn';

  // Error telemetry follows the same URL privacy boundary as request logs.
  // Never log parsed query values, or echo validation messages/fields and
  // development stacks that may themselves include those values. Keep
  // diagnostic classification and tracing; response construction below
  // retains its existing message, fields, and development debug contract.
  logger[logLevel](`HTTP ${status}: ${code}`, {
    requestId,
    userId,
    method: req.method,
    path: redactPath(req.originalUrl || req.path),
    statusCode: status,
    code,
    errorName: err.name,
  });

  // Build response
  const response = {
    error: message,
    code,
    status,
    timestamp: new Date().toISOString(),
    requestId,
  };

  // Include validation field errors if present
  if (Object.keys(fields).length > 0) {
    response.fields = fields;
  }

  // Include debug info in development
  if (IS_DEV && !(err instanceof AppError)) {
    response.debug = {
      name: err.name,
      message: err.message,
      stack: err.stack,
    };
  }

  // Send response
  res.status(status).json(response);
};

module.exports = { errorHandler, AppError };
