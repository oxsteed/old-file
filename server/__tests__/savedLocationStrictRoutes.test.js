'use strict';
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn()}));
jest.mock('../controllers/houseController',()=>({}));
jest.mock('../controllers/lifePulseController',()=>({}));
jest.mock('../security/savedLocationEncryption',()=>{
 const actual=jest.requireActual('../security/savedLocationEncryption');
 return {...actual,READ_SAVED_LOCATIONS:true,projection:options=>actual.projection({...options,read:true}),
 present:(row,options)=>actual.present(row,{...options,read:true,env:mockEnv})};
});
jest.mock('../services/householdDelegationService',()=>({
 ...jest.requireActual('../services/householdDelegationService'),resolveHouseholdAccess:jest.fn()
}));
const {mockQuery,resetMocks}=require('./setup');
const crypto=require('crypto');
const ring=require('../utils/encryptionKeyring');
const key='9'.repeat(64),mockEnv={OXSTEED_KEK:key,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:key,version:'routefixture'}))};
const helper=require('../security/savedLocationEncryption');
const life=require('../controllers/lifeDashboardController');
const household=require('../controllers/householdController');
const svc=require('../services/householdDelegationService');
const owner=crypto.randomUUID(),delegate=crypto.randomUUID();
const row={id:crypto.randomUUID(),user_id:owner,label:'Fixture',address:'Synthetic address',entry_instructions:'entry fixture',private_notes:'private fixture'};
const encrypted={id:row.id,user_id:owner,...helper.testOnly.seal(row,mockEnv)};
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('actual owner list selects scoped ciphertext, no raw canonical body SQL or metadata in response',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[encrypted]});
 const r=res();await life.getSavedLocations({user:{id:owner},query:{}},r);
 const [sql,args]=mockQuery.mock.calls[0];expect(sql).not.toMatch(/\b(address|label|entry_instructions|private_notes)\b/);expect(sql).toContain('WHERE user_id = $1');expect(args).toEqual([owner]);expect(sql).toContain('is_archived = FALSE');
 expect(r.json).toHaveBeenCalledWith(expect.objectContaining({saved_locations:[expect.objectContaining({address:row.address,private_notes:row.private_notes})]}));
 expect(JSON.stringify(r.json.mock.calls)).not.toContain('address_encrypted');
});
test('actual delegate shared route validates grant again and never selects/decrypts owner notes',async()=>{
 const access={role:'delegate',delegation:{scopes:['manage_addresses']}};
 svc.resolveHouseholdAccess.mockResolvedValueOnce(access).mockResolvedValueOnce(access);
 const {private_notes_encrypted,private_notes_present,...shared}=encrypted;
 mockQuery.mockResolvedValueOnce({rows:[shared]});
 const r=res();await household.listSharedAddresses({user:{id:delegate},query:{ownerId:owner}},r);
 const [sql,args]=mockQuery.mock.calls[0];expect(sql).toContain('shared_with_household = TRUE');expect(sql).not.toContain('private_notes');expect(args).toEqual([owner]);
 expect(svc.resolveHouseholdAccess).toHaveBeenCalledTimes(2);
 expect(r.json).toHaveBeenCalledWith(expect.objectContaining({addresses:[expect.objectContaining({address:row.address})]}));
 expect(JSON.stringify(r.json.mock.calls)).not.toContain(row.private_notes);expect(JSON.stringify(r.json.mock.calls)).not.toContain('encrypted');
 resetMocks();svc.resolveHouseholdAccess.mockReset();svc.resolveHouseholdAccess.mockResolvedValueOnce(access).mockResolvedValueOnce(null);
 mockQuery.mockResolvedValueOnce({rows:[shared]});
 const denied=res();await household.listSharedAddresses({user:{id:delegate},query:{ownerId:owner}},denied);
 expect(denied.status).toHaveBeenCalledWith(403);expect(JSON.stringify(denied.json.mock.calls)).not.toContain(row.address);
});
