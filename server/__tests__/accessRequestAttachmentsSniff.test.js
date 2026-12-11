'use strict';

/**
 * G17-A10: legacy .doc/.xls are OLE2 compound files (magic D0 CF 11 E0)
 * and sniff as application/x-cfb. They are in the extension allowlist
 * and in the client accept list, so the sniffer must accept CFB for
 * exactly those two extensions, and refuse every extension/magic
 * mismatch so a renamed file cannot ride an innocent extension.
 */

// The shared setup mocks file-type to always report image/jpeg, and the
// real package is ESM-only so jest cannot load it. This mock reproduces
// the real sniffer's verdicts for the signatures below (verified against
// file-type 22 in plain node: CFB magic reports application/x-cfb), so
// the suite tests the extension/magic binding, which is the code under
// change.
jest.mock('file-type', () => ({
  fileTypeFromBuffer: async (buffer) => {
    const hex = buffer.subarray(0, 8).toString('hex');
    if (hex.startsWith('d0cf11e0a1b11ae1')) return { ext: 'cfb', mime: 'application/x-cfb' };
    if (buffer.subarray(0, 4).toString() === '%PDF') return { ext: 'pdf', mime: 'application/pdf' };
    if (hex.startsWith('504b0304')) return { ext: 'zip', mime: 'application/zip' };
    if (hex.startsWith('89504e470d0a1a0a')) return { ext: 'png', mime: 'image/png' };
    return undefined;
  },
}));

const { _internal } = require('../services/access/requestAttachments');

const { sniffMime } = _internal;

const CFB = Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  Buffer.alloc(512),
]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const TEXT = Buffer.from('plain supporting notes\n');

describe('access attachment content sniffing (G17-A10)', () => {
  test('genuine legacy Office files are accepted under their Office MIME type', async () => {
    await expect(sniffMime(CFB, 'doc')).resolves.toBe('application/msword');
    await expect(sniffMime(CFB, 'xls')).resolves.toBe('application/vnd.ms-excel');
  });

  test('CFB content under any other extension is refused', async () => {
    for (const ext of ['pdf', 'png', 'jpg', 'txt', 'csv', 'docx', 'xlsx']) {
      await expect(sniffMime(CFB, ext)).rejects.toMatchObject({
        status: 400,
        code: 'validation_failed',
        fields: { file: 'type_not_allowed' },
      });
    }
  });

  test('non-CFB content under .doc/.xls is refused', async () => {
    for (const ext of ['doc', 'xls']) {
      await expect(sniffMime(PDF, ext)).rejects.toMatchObject({ status: 400 });
      await expect(sniffMime(ZIP, ext)).rejects.toMatchObject({ status: 400 });
      await expect(sniffMime(PNG, ext)).rejects.toMatchObject({ status: 400 });
    }
  });

  test('matching modern types still pass, containers store the document MIME', async () => {
    await expect(sniffMime(PDF, 'pdf')).resolves.toBe('application/pdf');
    await expect(sniffMime(PNG, 'png')).resolves.toBe('image/png');
    await expect(sniffMime(ZIP, 'docx')).resolves
      .toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    await expect(sniffMime(ZIP, 'xlsx')).resolves
      .toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await expect(sniffMime(TEXT, 'txt')).resolves.toBe('text/plain');
    await expect(sniffMime(TEXT, 'csv')).resolves.toBe('text/csv');
  });

  test('mismatched magic and extension are refused across families', async () => {
    await expect(sniffMime(PDF, 'png')).rejects.toMatchObject({ status: 400 });
    await expect(sniffMime(PNG, 'pdf')).rejects.toMatchObject({ status: 400 });
    await expect(sniffMime(PDF, 'txt')).rejects.toMatchObject({ status: 400 });
    await expect(sniffMime(ZIP, 'pdf')).rejects.toMatchObject({ status: 400 });
  });
});
