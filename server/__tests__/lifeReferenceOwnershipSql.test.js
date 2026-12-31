'use strict';
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
jest.unmock('../utils/transaction');
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../growth/emit', () => ({ emitDomainEvent: jest.fn() }));
// Historical pre-shadow PGlite reference fixture. The activated native
// home-address suite uses the real successor and exact linked readers.
jest.mock('../security/userHomeAddressActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
const tasks = require('../controllers/lifeDashboardController');
const planned = require('../controllers/plannedNeedsController');
const house = require('../controllers/houseController');
const vehicles = require('../controllers/vehicleController');
const A = '00000000-0000-4000-8000-000000000111';
const B = '00000000-0000-4000-8000-000000000222';
const adjacent = '9007199254740992';
const exact = '9007199254740993';
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const req = (body = {}, id, userId = A) => ({ user: { id: userId }, body, params: { id }, query: {} });
const future = '2099-01-01';
const modulePath = process.env.LIFE_REFERENCE_PGLITE_MODULE;
(modulePath ? describe : describe.skip)('actual PG private life reference scope', () => {
  let pg;
  beforeAll(async () => {
    const { PGlite } = require(modulePath);
    pg = new PGlite();
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY, first_name text, last_name text, display_name_preference text);
      CREATE TABLE jobs(id uuid PRIMARY KEY);
      CREATE TABLE businesses(user_id uuid,business_name text,is_primary boolean,is_active boolean);
      CREATE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=now(); RETURN NEW; END $$;`);
    for (const migration of ['031_life_dashboard_tables.sql','041_planned_needs.sql','042_planned_needs_preferred_helper.sql','045_home_tasks_section.sql','047_recurring_frequency.sql','057_user_vehicles.sql','058_user_homes.sql','069_home_tasks_fks.sql','070_planned_needs_fks.sql','156_planned_needs_pause.sql','299_life_local_pillars_sync.sql'])
      await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8'));
    await pg.query('INSERT INTO users(id) VALUES($1),($2)',[A,B]);
    await pg.query(`INSERT INTO user_homes(id,user_id,address,nickname) VALUES
      ($1,$3,'OWN ADJACENT',NULL),($2,$3,'OWN EXACT',NULL),(99,$4,'FOREIGN ADDRESS','FOREIGN NICKNAME')`,[adjacent,exact,A,B]);
    await pg.query(`INSERT INTO user_vehicles(id,user_id,make_id,make_name,model_id,model_name,nickname) VALUES
      ($1,$3,1,'Own',1,'Adjacent',NULL),($2,$3,2,'Own',2,'Exact',NULL),(99,$4,3,'Foreign',3,'Vehicle','FOREIGN VEHICLE')`,[adjacent,exact,A,B]);
  }, 20000);
  afterAll(async () => { if (pg) await pg.close(); });
  beforeEach(async () => {
    resetMocks();
    await pg.exec('TRUNCATE home_tasks,planned_needs RESTART IDENTITY');
    mockQuery.mockImplementation(async(sql, params=[]) => {
      const result = await pg.query(sql, params.map(v => v === undefined ? null : v), { parsers: {20: String} });
      return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({ query:mockQuery, release:jest.fn() });
  });
  test('historical foreign references expose neither home nor vehicle labels; same-owner fallback preserved',async()=>{
    await pg.query("INSERT INTO home_tasks(user_id,title,vehicle_id,home_id) VALUES($1,'foreign',99,99),($1,'mine',$2,$2)",[A,exact]);
    await pg.query("INSERT INTO planned_needs(user_id,title,due_date,vehicle_id,home_id) VALUES($1,'foreign',$3,99,99),($1,'mine',$3,$2,$2)",[A,exact,future]);
    const r1=response(),r2=response(),next=jest.fn();
    await tasks.getHomeTasks(req(),r1); await planned.listPlannedNeeds(req(),r2,next);
    expect(next).not.toHaveBeenCalled();
    for(const rows of [r1.json.mock.calls[0][0].home_tasks,r2.json.mock.calls[0][0].planned_needs]){
      expect(rows.find(r=>r.title==='foreign')).toMatchObject({home_name:null,vehicle_name:null});
      expect(rows.find(r=>r.title==='mine')).toMatchObject({home_name:'OWN EXACT',vehicle_name:'Own Exact'});
    }
  });
  test('create and update planned needs reject foreign home and vehicle without mutation',async()=>{
    for(const field of ['home_id','vehicle_id']){
      const next=jest.fn(),res=response();
      await planned.createPlannedNeed(req({title:'bad',due_date:future,[field]:99}),res,next);
      expect(next.mock.calls[0][0]).toMatchObject({statusCode:400});
      expect(res.json).not.toHaveBeenCalled();
    }
    await pg.query("INSERT INTO planned_needs(user_id,title,due_date,home_id,vehicle_id) VALUES($1,'original',$2,$3,$3)",[A,future,exact]);
    for(const field of ['home_id','vehicle_id']){
      const next=jest.fn(),res=response();
      await planned.updatePlannedNeed(req({title:'bad',[field]:99},1),res,next);
      expect(next.mock.calls[0][0]).toMatchObject({statusCode:400});
      expect(res.json).not.toHaveBeenCalled();
    }
    expect((await pg.query('SELECT title,home_id::text,vehicle_id::text FROM planned_needs')).rows).toEqual([{title:'original',home_id:exact,vehicle_id:exact}]);
  });
  test('life and planned writes persist the exact checked bigint; malformed/unsafe inputs fail',async()=>{
    const r1=response(),r2=response(),next=jest.fn();
    await tasks.createHomeTask(req({title:'task',home_id:exact,vehicle_id:exact}),r1);
    await planned.createPlannedNeed(req({title:'need',due_date:future,home_id:exact,vehicle_id:exact}),r2,next);
    expect(next).not.toHaveBeenCalled();
    expect(r1.status).toHaveBeenCalledWith(201);expect(r2.status).toHaveBeenCalledWith(201);
    for(const t of ['home_tasks','planned_needs'])
      expect((await pg.query('SELECT home_id::text,vehicle_id::text FROM '+t)).rows).toEqual([{home_id:exact,vehicle_id:exact}]);
    for(const bad of [9007199254740992,'1suffix','9223372036854775808']){
      const r=response(),n=jest.fn();
      await tasks.updateHomeTask(req({home_id:bad},1),r);
      await planned.updatePlannedNeed(req({vehicle_id:bad},1),response(),n);
      expect(r.status).toHaveBeenCalledWith(400);expect(n.mock.calls[0][0]).toMatchObject({statusCode:400});
    }
    await tasks.updateHomeTask(req({home_id:adjacent,vehicle_id:adjacent},1),response());
    await planned.updatePlannedNeed(req({home_id:adjacent,vehicle_id:adjacent},1),response(),next);
    for(const t of ['home_tasks','planned_needs'])
      expect((await pg.query('SELECT home_id::text,vehicle_id::text FROM '+t)).rows).toEqual([{home_id:adjacent,vehicle_id:adjacent}]);
  });
  test('planned partial updates preserve historical invalid link; explicit null/zero clears',async()=>{
    await pg.query("INSERT INTO planned_needs(user_id,title,due_date,home_id,vehicle_id) VALUES($1,'original',$2,99,99)",[A,future]);
    const next=jest.fn();
    await planned.updatePlannedNeed(req({title:'edited'},1),response(),next);
    expect(next).not.toHaveBeenCalled();
    expect((await pg.query('SELECT title,home_id::text,vehicle_id::text FROM planned_needs')).rows).toEqual([{title:'edited',home_id:'99',vehicle_id:'99'}]);
    await planned.updatePlannedNeed(req({home_id:0,vehicle_id:null},1),response(),next);
    expect(next).not.toHaveBeenCalled();
    expect((await pg.query('SELECT home_id,vehicle_id FROM planned_needs')).rows).toEqual([{home_id:null,vehicle_id:null}]);
  });
  test('house CRUD mutates only exact same-owner row; foreign ID and malformed rejected',async()=>{
    const r=response();
    await house.updateHome(req({nickname:'exact edited'},exact),r);
    expect((await pg.query('SELECT id::text,nickname FROM user_homes WHERE user_id=$1 ORDER BY id',[A])).rows).toEqual([{id:adjacent,nickname:null},{id:exact,nickname:'exact edited'}]);
    const r2=response(),r3=response();
    await house.deleteHome(req({},99),r2);
    await house.deleteHome(req({},'99trash'),r3);
    expect(r2.status).toHaveBeenCalledWith(404);expect(r3.status).toHaveBeenCalledWith(404);
    await house.deleteHome(req({},exact),response());
    expect((await pg.query('SELECT id::text FROM user_homes WHERE user_id=$1',[A])).rows).toEqual([{id:adjacent}]);
  });
  test('vehicle CRUD exact ID preserves adjacent row and mileage, foreign and malformed rejected',async()=>{
    const r=response();
    await vehicles.updateVehicle(req({nickname:'edited', mileage:123},exact),r);
    expect((await pg.query('SELECT id::text,nickname,mileage FROM user_vehicles WHERE user_id=$1 ORDER BY id',[A])).rows).toEqual([{id:adjacent,nickname:null,mileage:0},{id:exact,nickname:'edited',mileage:123}]);
    const r2=response(),r3=response();
    await vehicles.deleteVehicle(req({},99),r2);
    await vehicles.deleteVehicle(req({},'99trash'),r3);
    expect(r2.status).toHaveBeenCalledWith(404);expect(r3.status).toHaveBeenCalledWith(404);
    await vehicles.deleteVehicle(req({},exact),response());
    expect((await pg.query('SELECT id::text FROM user_vehicles WHERE user_id=$1',[A])).rows).toEqual([{id:adjacent}]);
  });

  test('persisted canonical zero BIGSERIAL primary keys remain addressable; references still clear on zero',async()=>{
    await pg.query("INSERT INTO user_homes(id,user_id,address) VALUES(0,$1,'zero fixture')",[A]);
    await pg.query("INSERT INTO user_vehicles(id,user_id,make_id,make_name,model_id,model_name) VALUES(0,$1,777,'Zero',777,'Fixture')",[A]);
    const h=response(),v=response();
    await house.updateHome(req({nickname:'zero home'},' +000 '),h);
    await vehicles.updateVehicle(req({nickname:'zero vehicle'},'-0'),v);
    expect(h.json.mock.calls[0][0].nickname).toBe('zero home');
    expect(v.json.mock.calls[0][0].nickname).toBe('zero vehicle');
    for(const api of [house.deleteHome,vehicles.deleteVehicle]){
      const foreign=response();await api(req({},'0',B),foreign);expect(foreign.status).toHaveBeenCalledWith(404);
      const own=response();await api(req({},'0'),own);expect(own.json).toHaveBeenCalledWith({success:true});
    }
    expect((await pg.query('SELECT id FROM user_homes WHERE id=0')).rows).toEqual([]);
    expect((await pg.query('SELECT id FROM user_vehicles WHERE id=0')).rows).toEqual([]);
  });

});
