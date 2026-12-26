'use strict';

class AppError extends Error {
  constructor(message, status = 500, code = 'app_error', fields = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.statusCode = status;
    this.code = code;
    this.fields = fields;
    // Root cause for Sentry/log chaining (BACKEND-40..48: Learn 500s
    // reached Sentry as bare AppErrors with the real failure hidden).
    // Never serialized to clients: toJSON strips it from fields.
    if (fields && fields.cause instanceof Error) this.cause = fields.cause;
    this.isOperational = true;

    Error.captureStackTrace(this, this.constructor);
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      status: this.status,
      timestamp: new Date().toISOString(),
      fields: (() => {
        const { cause, ...rest } = this.fields || {};
        return Object.keys(rest).length > 0 ? rest : undefined;
      })(),
    };
  }
}

module.exports = AppError;
