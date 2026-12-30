'use strict';
const express=require('express'),request=require('supertest'),fs=require('fs'),path=require('path');
test('personal settings literal wins for ordinary and platform administrators without invoking platform proposal',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../routes/admin.js'),'utf8');
 const registrations=source.match(/^router\.put\('\/settings\/(?:me|:key)',[^\n]+/gm);
 expect(registrations).toHaveLength(2);
 const router=express.Router(),app=express();app.use(express.json());app.use(router);
 const profile=jest.fn((req,res)=>res.json({route:'profile',role:req.get('X-Synthetic-Role')}));
 const proposal=jest.fn((req,res)=>res.json({route:'platform'}));
 // Exercise Express's actual matching using the source's registration order.
 for(const line of registrations){
   const route=line.includes("'/settings/me'")?'/settings/me':'/settings/:key';
   if(route==='/settings/me')router.put(route,profile);
   else router.put(route,(req,res,next)=>req.get('X-Synthetic-Role')==='super_admin'?next():res.sendStatus(403),proposal);
 }
 for(const role of ['admin','super_admin']){
   const res=await request(app).put('/settings/me').set('X-Synthetic-Role',role).send({name:'Synthetic'});
   expect(res.status).toBe(200);expect(res.body.route).toBe('profile');
 }
 expect(profile).toHaveBeenCalledTimes(2);expect(proposal).not.toHaveBeenCalled();
 expect((await request(app).put('/settings/platform-key').set('X-Synthetic-Role','admin')).status).toBe(403);
 expect((await request(app).put('/settings/platform-key').set('X-Synthetic-Role','super_admin')).body.route).toBe('platform');
});
