'use strict';
const {mockQuery,resetMocks}=require('./setup');
const mockNotify=jest.fn(async()=>true);
const mockAccess=jest.fn();
const mockScope=jest.fn();
const mockPerms=jest.fn();
jest.mock('../services/businessOwner/common',()=>({notify:(...args)=>mockNotify(...args)}));
jest.mock('../services/scopeModel',()=>({resolveRestaurantAccess:(...args)=>mockAccess(...args)}));
jest.mock('../services/restaurantLocationAccessService',()=>({getLocationScope:(...args)=>mockScope(...args)}));
jest.mock('../services/permissionsService',()=>({getEffectivePermissions:(...args)=>mockPerms(...args)}));
const {sweepLateOrders}=require('../services/restaurantLateOrderAlerts');
const order={id:7,restaurant_id:1,location_id:11,queue_number:23,alert_version:'2030-01-01 00:00:00+00'};
beforeEach(()=>{resetMocks();mockNotify.mockReset().mockResolvedValue(true);mockAccess.mockReset().mockResolvedValue({effective_role:'manager',effective_membership_id:12,business_id:9});mockScope.mockReset().mockResolvedValue({mode:'all',assignments:[]});mockPerms.mockReset().mockResolvedValue({permissions:new Set(['orders.view'])});});
test('ready delivery claim and fresh notification use exact same source readiness, location and version',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[order]}).mockResolvedValueOnce({rows:[{user_id:'manager'}]}).mockResolvedValueOnce({rows:[{eligible:1}]});
 expect(await sweepLateOrders()).toEqual({claimed:1,alerted:1});
 expect(mockQuery.mock.calls[0][0]).toContain("fo.fulfillment_type = 'delivery'");
 expect(mockQuery.mock.calls[0][0]).toContain('rt.location_id IS NOT DISTINCT FROM fo.location_id');
 expect(mockQuery.mock.calls[2][0]).toContain("o.fulfillment_type = 'delivery'");
 expect(mockQuery.mock.calls[2][1]).toEqual([7,1,11,order.alert_version]);
 expect(mockNotify).toHaveBeenCalledWith('manager','restaurant_order_late',{queue:'23'},'restaurant_order_late:auto:7:manager','/restaurants/1/portal?tab=orders');
});
test('sibling store, revoked permission and stale assignment never send, release claim for retry',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[order]}).mockResolvedValueOnce({rows:[{user_id:'sibling'},{user_id:'revoked'},{user_id:'current'}]}).mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]});
 mockScope.mockResolvedValueOnce({mode:'assigned',assignments:[{location_id:12}]}).mockResolvedValueOnce({mode:'all',assignments:[]});
 mockPerms.mockResolvedValueOnce({permissions:new Set()});
 expect(await sweepLateOrders()).toEqual({claimed:1,alerted:0});
 expect(mockNotify).not.toHaveBeenCalled();expect(mockQuery.mock.calls.at(-1)[0]).toContain('late_alerted_at = NULL');
});
test('partial send failure does not silence eligible remaining recipients',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[order]}).mockResolvedValueOnce({rows:[{user_id:'one'},{user_id:'two'}]}).mockResolvedValueOnce({rows:[{}]}).mockResolvedValueOnce({rows:[{}]}).mockResolvedValueOnce({rows:[]});
 mockNotify.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
 expect(await sweepLateOrders()).toEqual({claimed:1,alerted:0});expect(mockNotify).toHaveBeenCalledTimes(2);expect(mockQuery.mock.calls.at(-1)[0]).toContain('late_alerted_at = NULL');
});
