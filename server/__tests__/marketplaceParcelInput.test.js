'use strict';

const {createParcelLocked,lockOrder}=require('../services/marketplaceFulfillment');

test.each([
  null,
  {itemId:['1'],quantity:1},
  {itemId:Number.MAX_SAFE_INTEGER+1,quantity:1},
  {itemId:'9223372036854775808',quantity:1},
])('rejects a malformed seller parcel line before allocation (%j)',async line=>{
  const db={query:jest.fn()};
  const input={clientRequestId:'fixture-key',lines:[line]};
  await expect(createParcelLocked(db,{id:'1'},{id:'2'},'seller',input)).rejects.toMatchObject({statusCode:400});
  expect(db.query).not.toHaveBeenCalled();
});

test('preserves the largest valid bigint order ID without rounding',async()=>{
  const id='9223372036854775807';
  const db={query:jest.fn().mockResolvedValue({rows:[{id}]})};
  await expect(lockOrder(db,id)).resolves.toEqual({id});
  expect(db.query).toHaveBeenCalledWith(expect.any(String),[id]);
  await expect(lockOrder(db,'9223372036854775808')).rejects.toMatchObject({statusCode:400});
  expect(db.query).toHaveBeenCalledTimes(1);
});
