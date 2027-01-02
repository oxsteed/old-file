'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../utils/businessOwnership',()=>({canEditProfile:jest.fn()}));
const {canEditProfile}=require('../utils/businessOwnership');
const {getBusinessWorkspacePosts}=require('../controllers/mediaController');
function res(){const r={status:jest.fn(),json:jest.fn(),set:jest.fn()};r.status.mockReturnValue(r);return r;}
beforeEach(()=>{resetMocks();canEditProfile.mockReset();});
test('unauthorized business cannot list management metadata',async()=>{
 canEditProfile.mockResolvedValue(null);const r=res();
 await getBusinessWorkspacePosts({params:{businessId:'8'},user:{id:'fixture'},query:{}},r);
 expect(r.status).toHaveBeenCalledWith(404);expect(mockQuery).not.toHaveBeenCalled();
});
test('private workspace scope and non-public metadata exclude body and assets, no signing/engagement hydration',async()=>{
 canEditProfile.mockResolvedValue({id:7,owner_id:'fixture-owner'});
 mockQuery.mockResolvedValueOnce({rows:[{id:7,user_id:'fixture-owner',is_active:true,is_business_verified:false}]}).mockResolvedValueOnce({rows:[{id:'00000000-0000-4000-8000-000000000001',created_at:'2027-01-01T00:00:00Z',visibility:'unlisted',processing_status:'blocked',moderation_state:'safety_blocked',public_visible:false,body:'not returned',storage_key:'secret-key'}]});
 const r=res();await getBusinessWorkspacePosts({params:{businessId:'7'},user:{id:'fixture-manager'},query:{}},r);
 expect(mockQuery).toHaveBeenCalledTimes(2);
 expect(mockQuery.mock.calls[1][0]).toContain("a.business_id=$1 AND a.owner_user_id=$2 AND a.actor_type='business'");
 expect(r.set).toHaveBeenCalledWith('Cache-Control','private, no-store');
 expect(r.json).toHaveBeenCalledWith({posts:[{id:'00000000-0000-4000-8000-000000000001',created_at:'2027-01-01T00:00:00Z',visibility:'unlisted',processing_status:'blocked',moderation_state:'safety_blocked',public_visible:false,post:null}],has_more:false,next_cursor:null,can_publish:false});
});
