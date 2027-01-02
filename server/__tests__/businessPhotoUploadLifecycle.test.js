'use strict';

require('./setup');

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/businessOwnership', () => ({
  canEditProfile: jest.fn().mockResolvedValue({ id: 'business-1', owner_id: 'owner-1' }),
  ownedBusiness: jest.fn(),
  canManageBusinessFinance: jest.fn(),
}));
jest.mock('../utils/storage', () => {
  const actual = jest.requireActual('../utils/storage');
  return {
    ...actual,
    uploadFile: jest.fn(),
    getPublicUrl: jest.fn(),
    deleteFile: jest.fn(),
  };
});
jest.mock('../services/storageCleanupService', () => ({ enqueueStorageDeletion: jest.fn() }));

const storage = require('../utils/storage');
const { enqueueStorageDeletion } = require('../services/storageCleanupService');
const controller = require('../controllers/businessController');

function response() {
  return { json: jest.fn().mockReturnThis(), status: jest.fn().mockReturnThis() };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  storage.deleteFile.mockResolvedValue(undefined);
  storage.getPublicUrl.mockImplementation((key) => `/api/storage/public/${key}`);
  enqueueStorageDeletion.mockResolvedValue(true);
});

test('failed business media persistence removes every newly uploaded object', async () => {
  storage.uploadFile
    .mockResolvedValueOnce('business-logos/new-logo.png')
    .mockResolvedValueOnce('business-covers/new-cover.png');
  mockQuery
    .mockResolvedValueOnce({ rows: [{ logo_url: null, cover_photo_url: null }] })
    .mockRejectedValueOnce(new Error('business update unavailable'));

  const next = jest.fn();
  await controller.uploadBusinessPhotos({
    params: { id: 'business-1' },
    user: { id: 'owner-1' },
    files: {
      logo: [{ buffer: Buffer.from('logo'), originalname: 'logo.png', mimetype: 'image/png', size: 4 }],
      cover: [{ buffer: Buffer.from('cover'), originalname: 'cover.png', mimetype: 'image/png', size: 5 }],
    },
  }, response(), next);

  expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'business update unavailable' }));
  expect(storage.deleteFile).toHaveBeenCalledWith('business-logos/new-logo.png');
  expect(storage.deleteFile).toHaveBeenCalledWith('business-covers/new-cover.png');
});

test('successful business media persistence keeps newly uploaded objects', async () => {
  storage.uploadFile.mockResolvedValue('business-covers/new-cover.png');
  mockQuery
    .mockResolvedValueOnce({ rows: [{ logo_url: null, cover_photo_url: null }] })
    .mockResolvedValueOnce({ rows: [{ id: 'business-1', cover_photo_url: '/api/storage/public/business-covers/new-cover.png' }] });

  const res = response();
  await controller.uploadBusinessPhotos({
    params: { id: 'business-1' },
    user: { id: 'owner-1' },
    files: { cover: [{ buffer: Buffer.from('cover'), originalname: 'cover.png', mimetype: 'image/png', size: 5 }] },
  }, res, jest.fn());

  expect(res.json).toHaveBeenCalled();
  expect(storage.deleteFile).not.toHaveBeenCalled();
});

test('keeps newly live media when replacement cleanup enqueue fails', async () => {
  storage.uploadFile.mockResolvedValue('business-covers/new-cover.png');
  enqueueStorageDeletion.mockRejectedValue(new Error('cleanup queue unavailable'));
  mockQuery
    .mockResolvedValueOnce({ rows: [{ logo_url: null, cover_photo_url: '/api/storage/public/business-covers/old-cover.png' }] })
    .mockResolvedValueOnce({ rows: [{ id: 'business-1', cover_photo_url: '/api/storage/public/business-covers/new-cover.png' }] });

  const res = response();
  const next = jest.fn();
  await controller.uploadBusinessPhotos({
    params: { id: 'business-1' },
    user: { id: 'owner-1' },
    files: { cover: [{ buffer: Buffer.from('cover'), originalname: 'cover.png', mimetype: 'image/png', size: 5 }] },
  }, res, next);

  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalled();
  expect(storage.deleteFile).not.toHaveBeenCalledWith('business-covers/new-cover.png');
});

test('stale editor version rejects before uploading; a racing replacement deletes only the newly staged object',async()=>{
 const request={params:{id:'business-1'},user:{id:'owner-1'},body:{expected_profile_version:'4'},files:{logo:[{buffer:Buffer.from('logo'),originalname:'logo.png',mimetype:'image/png',size:4}]}};
 mockQuery.mockResolvedValueOnce({rows:[{profile_version:5}]});
 const stale=jest.fn();await controller.uploadBusinessPhotos(request,response(),stale);
 expect(stale).toHaveBeenCalledWith(expect.objectContaining({code:'profile_version_changed'}));expect(storage.uploadFile).not.toHaveBeenCalled();
 mockQuery.mockReset();storage.uploadFile.mockResolvedValue('business-logos/new.png');
 mockQuery.mockResolvedValueOnce({rows:[{profile_version:4}]}).mockResolvedValueOnce({rows:[{logo_url:'old-live.png'}]}).mockResolvedValueOnce({rows:[]});
 const race=jest.fn();await controller.uploadBusinessPhotos(request,response(),race);
 expect(race).toHaveBeenCalledWith(expect.objectContaining({code:'profile_version_changed'}));
 expect(mockQuery.mock.calls[2][0]).toContain('AND profile_version=');
 expect(storage.deleteFile).toHaveBeenCalledWith('business-logos/new.png');
 expect(enqueueStorageDeletion).not.toHaveBeenCalled();
});

test('stale text profile revision cannot overwrite current data',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{profile_version:8}]});
 const next=jest.fn();await controller.updateBusiness({params:{id:'business-1'},user:{id:'owner-1'},body:{expected_profile_version:'7',description:'stale draft'}},response(),next);
 expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'profile_version_changed'}));
 expect(mockQuery).toHaveBeenCalledTimes(1);
});
