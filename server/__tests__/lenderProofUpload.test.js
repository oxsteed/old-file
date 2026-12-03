'use strict';

jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(async () => 'lender-payment-proofs/c1/u1/proof.pdf'),
  getSignedDownloadUrl: jest.fn(async () => 'https://signed.example/proof'),
  deleteFile: jest.fn(async () => {}),
}));

const pool = require('../db');
const { attachProofToCommitment } = require('../services/lender/proofUploadService');

describe('lender proof upload', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('rejects oversize file before storage', async () => {
    await expect(attachProofToCommitment({
      commitmentId: '00000000-0000-0000-0000-000000000099',
      lenderUserId: 1,
      file: { size: 11 * 1024 * 1024, mimetype: 'application/pdf', buffer: Buffer.from('x'), originalname: 'big.pdf' },
    })).rejects.toMatchObject({ code: 'validation_failed' });
  });

  test('rejects unsupported mime type', async () => {
    await expect(attachProofToCommitment({
      commitmentId: '00000000-0000-0000-0000-000000000099',
      lenderUserId: 1,
      file: { size: 100, mimetype: 'text/plain', buffer: Buffer.from('x'), originalname: 'note.txt' },
    })).rejects.toMatchObject({ code: 'validation_failed' });
  });

  test('requires reserved proof commitment owned by lender', async () => {
    const query = jest.spyOn(pool, 'query').mockResolvedValueOnce({
      rows: [{
        id: 'c1',
        lender_user_id: 2,
        status: 'reserved',
        payment_method: 'proof',
        proof_storage_key: null,
      }],
    });
    await expect(attachProofToCommitment({
      commitmentId: 'c1',
      lenderUserId: 1,
      file: { size: 100, mimetype: 'application/pdf', buffer: Buffer.from('%PDF'), originalname: 'ok.pdf' },
    })).rejects.toMatchObject({ code: 'not_found' });
    query.mockRestore();
  });
});