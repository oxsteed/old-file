import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MSG_MEDIA_IMAGE_WARN_BYTES,
  MSG_MEDIA_MAX_BYTES,
  MSG_MEDIA_ALLOWED,
  MSG_MEDIA_FILE_PICKER_ACCEPT,
  MSG_MEDIA_VISUAL_PICKER_ACCEPT,
  attachmentKind,
  attachmentTypeLabel,
  captionCheck,
  clientAttachmentCheck,
  formatFileSize,
  isPdfAttachment,
  isVideoAttachment,
  lightboxNextIndex,
  lightboxPrevIndex,
  needsSizeWarning,
  uploadErrorLocaleKey,
} from './msgMedia.js';
import { compressionTargetSize } from './msgMediaImage.js';

test('shared message pickers expose supported video formats without widening the transport allowlist',()=>{
  const file=MSG_MEDIA_FILE_PICKER_ACCEPT.split(','),visual=MSG_MEDIA_VISUAL_PICKER_ACCEPT.split(',');
  for(const ext of ['.mp4','.webm','.mov','.m4v','.3gp','.3g2']){
    assert.ok(file.includes(ext)&&visual.includes(ext));
    for(const mime of MSG_MEDIA_ALLOWED[ext])assert.ok(file.includes(mime)&&visual.includes(mime));
  }
  for(const accept of [file,visual]){
    assert.ok(!accept.includes('video/*'));
    for(const ext of accept.filter(spec=>spec.startsWith('.')))assert.ok(MSG_MEDIA_ALLOWED[ext]);
  }
  assert.ok(file.includes('.pdf'));
  assert.ok(visual.includes('.png'));
  assert.ok(!visual.includes('.doc'));
  assert.equal(clientAttachmentCheck({name:'sample.mov',type:'video/quicktime',size:1024}).ok,true);
  assert.equal(clientAttachmentCheck({name:'sample.avi',type:'video/x-msvideo',size:1024}).ok,false);
  assert.equal(clientAttachmentCheck({name:'sample.mp4',type:'video/mp4',size:MSG_MEDIA_MAX_BYTES+1}).ok,false);
});

test('formatFileSize renders bytes, KB, MB and GB without trailing .0', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1024), '1 KB');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(1024 * 1024), '1 MB');
  assert.equal(formatFileSize(Math.round(1.2 * 1024 * 1024)), '1.2 MB');
  assert.equal(formatFileSize(5 * 1024 * 1024), '5 MB');
  assert.equal(formatFileSize(2 * 1024 * 1024 * 1024), '2 GB');
  assert.equal(formatFileSize(null), null);
  assert.equal(formatFileSize(Number.NaN), null);
  assert.equal(formatFileSize(-1), null);
});

test('attachmentKind classifies by MIME first, then extension', () => {
  assert.equal(attachmentKind({ type: 'image/jpeg', filename: 'a.jpg' }), 'image');
  assert.equal(attachmentKind({ type: 'video/mp4', filename: 'clip.mp4' }), 'video');
  assert.equal(attachmentKind({ type: 'application/pdf', filename: 'doc.pdf' }), 'pdf');
  assert.equal(attachmentKind({ type: 'application/msword', filename: 'doc.doc' }), 'document');
  assert.equal(attachmentKind({ type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'd.docx' }), 'document');
  assert.equal(attachmentKind({ type: null, filename: 'photo.PNG' }), 'image');
  assert.equal(attachmentKind({ type: null, filename: 'movie.MOV' }), 'video');
  assert.equal(attachmentKind({ type: null, filename: 'notes.txt' }), 'document');
  assert.equal(attachmentKind({ type: 'application/zip', filename: 'a.zip' }), 'other');
  assert.equal(attachmentKind({}), 'other');
});

test('isVideoAttachment and isPdfAttachment detect MIME and extension', () => {
  assert.equal(isVideoAttachment({ type: 'video/webm' }), true);
  assert.equal(isVideoAttachment({ filename: 'clip.mp4' }), true);
  assert.equal(isVideoAttachment({ type: 'image/png' }), false);
  assert.equal(isPdfAttachment({ type: 'application/pdf' }), true);
  assert.equal(isPdfAttachment({ filename: 'file.PDF' }), true);
  assert.equal(isPdfAttachment({ type: 'image/png' }), false);
});

test('attachmentTypeLabel names the common message attachment types', () => {
  assert.equal(attachmentTypeLabel({ filename: 'a.pdf' }), 'PDF');
  assert.equal(attachmentTypeLabel({ filename: 'a.docx' }), 'Word document');
  assert.equal(attachmentTypeLabel({ filename: 'a.mp4' }), 'MP4 video');
  assert.equal(attachmentTypeLabel({ filename: 'a.jpg' }), 'JPEG image');
  assert.equal(attachmentTypeLabel({ filename: 'a.png' }), 'PNG image');
  assert.equal(attachmentTypeLabel({ filename: 'a.mp3' }), 'MP3 audio');
  assert.equal(attachmentTypeLabel({ filename: 'a.zip' }), 'File');
  assert.equal(attachmentTypeLabel({ type: 'video/mp4' }), 'Video');
});

test('clientAttachmentCheck mirrors the server allowlist before upload', () => {
  const ok = (name, type, size = 1024) => clientAttachmentCheck({ name, type, size });
  assert.deepEqual(ok('photo.jpg', 'image/jpeg'), { ok: true });
  assert.deepEqual(ok('clip.mp4', 'video/mp4'), { ok: true });
  assert.deepEqual(ok('doc.pdf', 'application/pdf'), { ok: true });
  assert.deepEqual(ok('doc.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), { ok: true });
  assert.deepEqual(ok('song.mp3', 'audio/mpeg'), { ok: true });
  assert.deepEqual(ok('setup.exe', 'application/x-msdownload'), { ok: false, code: 'attachment_blocked_type' });
  assert.deepEqual(ok('evil.php', 'application/x-php'), { ok: false, code: 'attachment_blocked_type' });
  assert.deepEqual(ok('noext', 'image/jpeg'), { ok: false, code: 'attachment_blocked_type' });
  assert.deepEqual(ok('photo.jpg', 'text/plain'), { ok: false, code: 'attachment_blocked_type' });
  assert.deepEqual(ok('big.mp4', 'video/mp4', MSG_MEDIA_MAX_BYTES + 1), { ok: false, code: 'attachment_too_large' });
  assert.deepEqual(ok('empty.png', 'image/png', 0), { ok: false, code: 'attachment_empty' });
  assert.deepEqual(clientAttachmentCheck(null), { ok: false, code: 'attachment_missing' });
});

test('captionCheck enforces the 500 character cap', () => {
  assert.deepEqual(captionCheck(''), { ok: true });
  assert.deepEqual(captionCheck('a'.repeat(500)), { ok: true });
  assert.deepEqual(captionCheck('a'.repeat(501)), { ok: false, code: 'attachment_caption_too_long' });
});

test('needsSizeWarning fires only above 5 MB', () => {
  assert.equal(needsSizeWarning({ size: MSG_MEDIA_IMAGE_WARN_BYTES }), false);
  assert.equal(needsSizeWarning({ size: MSG_MEDIA_IMAGE_WARN_BYTES + 1 }), true);
  assert.equal(needsSizeWarning({ size: 100 }), false);
  assert.equal(needsSizeWarning(null), false);
});

test('lightbox navigation wraps around both ends', () => {
  assert.equal(lightboxNextIndex(2, 3), 0);
  assert.equal(lightboxNextIndex(0, 3), 1);
  assert.equal(lightboxPrevIndex(0, 3), 2);
  assert.equal(lightboxPrevIndex(1, 3), 0);
  assert.equal(lightboxNextIndex(0, 1), 0);
  assert.equal(lightboxNextIndex(0, 0), 0);
});

test('uploadErrorLocaleKey maps server codes to msgMedia keys', () => {
  assert.equal(uploadErrorLocaleKey({ response: { data: { code: 'attachment_virus_detected' } } }), 'msgMedia.errors.virusDetected');
  assert.equal(uploadErrorLocaleKey({ response: { data: { code: 'attachment_blocked_type' } } }), 'msgMedia.errors.blockedType');
  assert.equal(uploadErrorLocaleKey({ response: { data: { code: 'file_too_large' } } }), 'msgMedia.errors.tooLarge');
  assert.equal(uploadErrorLocaleKey({ response: { data: { code: 'attachment_scan_unavailable' } } }), 'msgMedia.errors.scanUnavailable');
  assert.equal(uploadErrorLocaleKey({ response: { data: { code: 'something_new' } } }), 'msgMedia.errors.uploadFailed');
  assert.equal(uploadErrorLocaleKey({}), 'msgMedia.errors.uploadFailed');
});

test('compressionTargetSize scales only the long edge to 1920', () => {
  assert.deepEqual(compressionTargetSize(4000, 3000), { width: 1920, height: 1440, scale: 0.48 });
  assert.deepEqual(compressionTargetSize(1000, 800), { width: 1000, height: 800, scale: 1 });
  assert.deepEqual(compressionTargetSize(1920, 1080), { width: 1920, height: 1080, scale: 1 });
  assert.deepEqual(compressionTargetSize(800, 4000), { width: 384, height: 1920, scale: 0.48 });
  assert.equal(compressionTargetSize(0, 100), null);
  assert.equal(compressionTargetSize('x', 100), null);
});
