'use strict';

const pool=require('../db');
const chat=require('../services/deliveryAssignmentChatService');

// No delivery or message content is pushed through sockets, notifications,
// tracking links, public events or logs. Polling reauthorizes each read.
async function execute(req,res,next,write){
  let client;
  try{
    if(!write&&!chat.enabled()){res.set('Cache-Control','no-store');return res.json({enabled:false,available:false});}
    client=await pool.connect();
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout='10s'");
    await client.query("SET LOCAL lock_timeout='2s'");
    const context={jobId:req.params.id,actorId:req.user.id};
    const result=write
      ? await chat.send(client,{...context,expectedReservationId:req.body?.expectedReservationId,clientMessageId:req.body?.clientMessageId,content:req.body?.content})
      : await chat.read(client,{...context,beforeId:req.query?.beforeId,expectedReservationId:req.query?.expectedReservationId});
    await client.query('COMMIT');
    res.set('Cache-Control','private, no-store');
    return res.status(write&&!result.duplicate?201:200).json(result);
  }catch(error){
    try{if(client)await client.query('ROLLBACK');}catch{/* preserve original */}
    // Avoid a database lock error (including account erasure) exposing
    // database details or creating a stale successful response.
    if(error.code==='55P03')return next(new (require('../utils/appError'))('Delivery messages are unavailable',503,'delivery_chat_unavailable'));
    return next(error);
  }finally{client?.release();}
}
exports.read=(req,res,next)=>execute(req,res,next,false);
exports.send=(req,res,next)=>execute(req,res,next,true);

exports.listInbox=async(req,res,next)=>{
  let client;
  try{
    res.set('Cache-Control','private, no-store');
    if(!chat.inboxEnabled())return res.json({enabled:false,assignments:[],hasMore:false});
    client=await pool.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='10s'");
    const result=await chat.listInbox(client,{actorId:req.user.id,side:req.query?.side??'all'});
    await client.query('COMMIT');
    return res.json(result);
  }catch(error){
    try{if(client)await client.query('ROLLBACK');}catch{/* preserve original */}
    return next(error);
  }finally{client?.release();}
};
