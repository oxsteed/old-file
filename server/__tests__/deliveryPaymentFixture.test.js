'use strict';

const { seedCapturedDeliveryPayment } = require('./helpers/seedCapturedDeliveryPayment');
const original = process.env.STATEMENT_TEST_DATABASE_URL;
const clone = 'postgresql://127.0.0.1/marketplace_courier_receipt_test';

afterEach(() => {
  if (original === undefined) delete process.env.STATEMENT_TEST_DATABASE_URL;
  else process.env.STATEMENT_TEST_DATABASE_URL = original;
});

test.each([
  clone + '_other',
  clone + '?host=example.invalid',
  clone + '#extra',
  clone.replace('127.0.0.1', 'example.invalid'),
])('refuses an unexpected courier fixture URL before using the database (%s)', async url => {
  process.env.STATEMENT_TEST_DATABASE_URL = url;
  const db = { query: jest.fn() };
  await expect(seedCapturedDeliveryPayment(db, {})).rejects.toThrow('requires a disposable database');
  expect(db.query).not.toHaveBeenCalled();
});

test('checks the actual courier database before writing synthetic funding', async () => {
  process.env.STATEMENT_TEST_DATABASE_URL = clone;
  const db = { query: jest.fn().mockResolvedValue({ rows: [{ name: 'credit_statement_test' }] }) };
  await expect(seedCapturedDeliveryPayment(db, {})).rejects.toThrow('Incorrect delivery funding fixture database');
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledWith('SELECT current_database() AS name');
});
