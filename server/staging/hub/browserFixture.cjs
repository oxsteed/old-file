'use strict';
// A real Express/SQL round trip with isolated, server-supplied identities.
// The browser cannot choose its user, privileges or database.
const express=require('express');
const request=require('supertest');
const {router}=require('./router');
const gate=require('../../services/dockGate');

function session(f,role) {
  if(process.env.NODE_ENV!=='test')throw Error('Tests only');
  const app=express(),manage=role==='operator'||role==='qa';
  const pass=(req,res,next)=>next();
  app.use(express.json());
  app.use('/logistics/hub',router(f.pool,{
    auth(req,res,next){req.user={id:f[role]};next();},
    country(req,res,next){req.buyerCountry='HT';next();},
    view(req,res,next){req.logisticsCapabilities={warehouse:{manage}};next();},
    operate(req,res,next){return manage?next():res.sendStatus(403);},
    checkout:[pass],
  }));
  if(role==='operator')app.post('/logistics/dock-scheduling/operator/'+f.staff+'/arrival',async(req,res,next)=>{
    try {
      const actor={userId:f.operator,country:'HT',mode:'operator'};
      res.json({data:await gate.recordArrival(f.pool,actor,f.staff,req.body)});
    }catch(error){next(error);}
  });
  return async(path,body)=>{
    const response=await (body?request(app).post(path).send(body):request(app).get(path));
    if(response.status!==200)throw Error([role,body?.kind||'read',response.status,response.body.code].join(' '));
    return {data:response.body};
  };
}
module.exports={session};
