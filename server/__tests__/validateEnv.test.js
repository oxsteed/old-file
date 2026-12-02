'use strict';

jest.mock('../utils/logger', () => ({
  warn: jest.fn(),
  error: jest.fn(),
  info: jest.fn(),
}));

const { getProductionConfigurationErrors } = require('../utils/validateEnv');
const validateEnv = require('../utils/validateEnv');
const logger = require('../utils/logger');

test('reports the exact Stripe configuration names consumed by enabled workflows', () => {
  const originalEnv = process.env;
  const stripeVariables = [
    'STRIPE_PUBLISHABLE_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET',
    'STRIPE_IDENTITY_WEBHOOK_SECRET', 'STRIPE_CLIENT_ID',
  ];
  try {
    process.env = {
      NODE_ENV: 'test', JWT_SECRET: 'a'.repeat(64),
      DATABASE_URL: 'postgresql://test:test@localhost/test_db',
      STRIPE_SECRET_KEY: 'sk_test_environment_validation',
      STRIPE_WEBHOOK_SECRET: 'whsec_environment_validation',
      ENCRYPTION_KEY: 'b'.repeat(64),
      SIGNED_URL_SECRET: 'test-only-signed-url-secret-0123456789',
      CAREERS_IP_PEPPER: 'p'.repeat(32),
    };
    logger.warn.mockClear();
    validateEnv();
    for (const key of stripeVariables) {
      expect(logger.warn).toHaveBeenCalledWith(
        'Optional environment variable not set',
        expect.objectContaining({ key }),
      );
    }
    expect(logger.warn).not.toHaveBeenCalledWith(
      'Optional environment variable not set',
      expect.objectContaining({ key: 'STRIPE_CONNECT_CLIENT_ID' }),
    );
    for (const key of stripeVariables) process.env[key] = 'configured_for_test';
    logger.warn.mockClear();
    validateEnv();
    for (const key of stripeVariables) {
      expect(logger.warn).not.toHaveBeenCalledWith(
        'Optional environment variable not set', expect.objectContaining({ key }),
      );
    }
  } finally {
    process.env = originalEnv;
  }
});

test('rejects placeholder and test credentials in production', () => {
  const errors = getProductionConfigurationErrors({
    NODE_ENV: 'production',
    JWT_SECRET: 'dev-jwt-secret-min-32-characters-long!!',
    DATABASE_URL: 'postgresql://user:dev-password-change-in-production@postgres/db',
    STRIPE_SECRET_KEY: 'sk_test_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_example',
    ENCRYPTION_KEY: 'a'.repeat(64),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'dev-credit-ledger-secret-32-chars-long!!',
  });

  expect(errors).toEqual(expect.arrayContaining([
    'JWT_SECRET contains a placeholder value',
    'DATABASE_URL contains a placeholder value',
    'STRIPE_SECRET_KEY must use a live Stripe key in production',
    'STRIPE_WEBHOOK_SECRET must use a live Stripe signing secret in production',
  ]));
});

test('accepts non-placeholder production credentials', () => {
  expect(getProductionConfigurationErrors({
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(64),
    DATABASE_URL: 'postgresql://user:strong-random-password@postgres/db',
    STRIPE_SECRET_KEY: 'sk_live_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_live_example',
    ENCRYPTION_KEY: 'b'.repeat(64),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'c'.repeat(64),
    SIGNED_URL_SECRET: 'd'.repeat(64),
})).toEqual([]);
});

test('requires the dedicated signed-URL secret in production', () => {
  const errors = getProductionConfigurationErrors({
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(64),
    DATABASE_URL: 'postgresql://user:strong-random-password@postgres/db',
    STRIPE_SECRET_KEY: 'sk_live_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_live_example',
    ENCRYPTION_KEY: 'b'.repeat(64),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'c'.repeat(64),
  });

  expect(errors).toContain('SIGNED_URL_SECRET is required in production');
});

test('requires the dedicated Credit ledger secret in production', () => {
  const errors = getProductionConfigurationErrors({
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(64),
    DATABASE_URL: 'postgresql://user:strong-random-password@postgres/db',
    STRIPE_SECRET_KEY: 'sk_live_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_live_example',
    ENCRYPTION_KEY: 'b'.repeat(64),
  });

  expect(errors).toContain('OXSTEED_CREDIT_LEDGER_HMAC_SECRET is required in production');
});

test('does not apply production credential rules to tests', () => {
  expect(getProductionConfigurationErrors({
    NODE_ENV: 'test',
    JWT_SECRET: 'test-jwt-secret-min-32-chars-long!!',
    DATABASE_URL: 'postgresql://test:test@localhost/test_db',
    STRIPE_SECRET_KEY: 'sk_test_dummy',
    STRIPE_WEBHOOK_SECRET: 'whsec_dummy',
    ENCRYPTION_KEY: 'a'.repeat(64),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'dev-credit-ledger-secret-32-chars-long!!',
  })).toEqual([]);
});

test('rejects malformed production database URLs before connection attempts', () => {
  const errors = getProductionConfigurationErrors({
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(64),
    DATABASE_URL: 'mysql://user:password@db/oxsteed',
    STRIPE_SECRET_KEY: 'sk_live_example',
    STRIPE_WEBHOOK_SECRET: 'whsec_live_example',
    ENCRYPTION_KEY: 'b'.repeat(64),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET: 'c'.repeat(64),
  });

  expect(errors).toContain('DATABASE_URL is invalid: DATABASE_URL must use the postgres or postgresql scheme');
});

// Dec 1 audit batch (B18, D-1148): CAREERS_IP_PEPPER is required at boot.
describe('CAREERS_IP_PEPPER boot requirement (B18)', () => {
  const baseEnv = () => ({
    NODE_ENV: 'test',
    JWT_SECRET: 'a'.repeat(64),
    DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/test',
    STRIPE_SECRET_KEY: 'sk_test_environment_validation',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_environment_validation',
    ENCRYPTION_KEY: 'b'.repeat(64),
    SIGNED_URL_SECRET: 'c'.repeat(64),
  });

  test('boot fails fast when the pepper is missing', () => {
    const originalEnv = process.env;
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit called'); });
    try {
      process.env = baseEnv();
      expect(() => validateEnv()).toThrow('process.exit called');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Missing required environment variables',
        expect.objectContaining({ missing: expect.arrayContaining(['CAREERS_IP_PEPPER']) }),
      );
    } finally {
      process.env = originalEnv;
      exitSpy.mockRestore();
    }
  });

  test('boot fails fast when the pepper is shorter than 32 characters', () => {
    const originalEnv = process.env;
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit called'); });
    try {
      process.env = { ...baseEnv(), CAREERS_IP_PEPPER: 'too-short' };
      expect(() => validateEnv()).toThrow('process.exit called');
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(logger.error).toHaveBeenCalledWith('CAREERS_IP_PEPPER must be at least 32 characters');
    } finally {
      process.env = originalEnv;
      exitSpy.mockRestore();
    }
  });

  test('boot passes with a 32+ character pepper', () => {
    const originalEnv = process.env;
    const exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => { throw new Error('process.exit called'); });
    try {
      process.env = { ...baseEnv(), CAREERS_IP_PEPPER: 'p'.repeat(32) };
      expect(() => validateEnv()).not.toThrow();
      expect(exitSpy).not.toHaveBeenCalled();
    } finally {
      process.env = originalEnv;
      exitSpy.mockRestore();
    }
  });
});
