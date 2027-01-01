'use strict';
const permissions=require('../services/permissionsService');
const svc=require('../services/marketplaceFulfillment');
jest.mock('../utils/transaction',()=>({withTransaction:(pool,fn)=>fn(pool)}));
jest.mock('../services/permissionsService',()=>({getEffectivePermissions:jest.fn()}));
const addr={street:'Synthetic buyer address'};
function fixture(role,allowed,restricted=false){
 permissions.getEffectivePermissions.mockResolvedValue({permissions:new Set(allowed)});
 const query=jest.fn(async(sql,args)=>{
  if(sql.includes('FROM businesses WHERE'))return {rows:[{id:4,user_id:role==='owner'?'actor':'owner',is_active:true}]};
  if(sql.includes('FROM business_members WHERE'))return {rows:[{id:7,role}]};
  if(sql.includes('FROM restaurant_location_memberships'))return {rows:[{restricted}]};
  if(sql.includes('AS shipping_address')){
   expect(sql).toContain('CASE WHEN $5::boolean');expect(args[0]).toBe(4);
   return {rows:[{order_id:'8',shipping_address:args[4]?addr:null}]};
  }
  if(sql.includes('FROM marketplace_suborders s LEFT JOIN businesses'))return {rows:[]};
  throw Error('Unexpected SQL');
 });
 return {query};
}
test.each([
 ['owner',['products.view','products.manage'],false,true],
 ['manager',['products.view','products.manage'],false,true],
 ['manager',['products.view'],false,false],
 ['manager',['products.view','products.manage'],true,false],
 ['employee',['products.view','products.manage'],false,false],
 ['employee',['products.view'],false,false],
])('fresh %s scope gates shipping address and mutation capability',async(role,allowed,restricted,canManage)=>{
 const pool=fixture(role,allowed,restricted);
 const r=await svc.listSellerOrders(pool,{businessId:4,userId:'actor',marketplaceOrder:'8',includeAuthorization:true});
 expect(r.canManage).toBe(canManage);expect(r.orders[0].shipping_address).toEqual(canManage?addr:null);
 expect(permissions.getEffectivePermissions).toHaveBeenCalledWith(expect.objectContaining({role}),{client:pool,fresh:true});
 if(!canManage)await expect(svc.authorizeSeller(pool,4,'actor',true)).rejects.toMatchObject({statusCode:403});
});
