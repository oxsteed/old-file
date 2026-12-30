'use strict';
const fs = require('node:fs');
const path = require('node:path');
const modulePath = process.env.AUDIT_SCHEDULE_PGLITE_MODULE;
const run = modulePath ? test : test.skip;
const load = name => fs.readFileSync(path.join(__dirname, '../migrations', name), 'utf8');

// A disposable embedded PG engine validates actual migration SQL and the
// persisted revision/default/constraint semantics. No production connection.
run('audit migration rehearsal against synthetic predecessor tables', async () => {
  const { PGlite } = require(modulePath);
  const pg = new PGlite();
  try {
    await pg.exec(`
      CREATE TABLE appointments(id bigint PRIMARY KEY, status text);
      CREATE TABLE appointment_reschedule_requests(id serial PRIMARY KEY, appointment_id integer REFERENCES appointments(id),
        status varchar(20), created_at timestamptz DEFAULT now());
      CREATE TABLE calendar_notifications(id bigserial PRIMARY KEY, notification_type varchar(30)
        CHECK(notification_type IN ('appointment_requested','appointment_confirmed','appointment_cancelled','appointment_rescheduled',
        'reminder_24h','reminder_2h','reminder_same_day','appointment_completed')),
        status varchar(20), attempts integer DEFAULT 0);
      CREATE TABLE consulting_sessions_scheduled(id bigint PRIMARY KEY, scheduled_date date, scheduled_time time,
        timezone text, reminder_sent_at timestamp, updated_at timestamp DEFAULT now());
      CREATE TABLE business_appointment_reminders(id uuid PRIMARY KEY, delivery_status text);
      CREATE TABLE quote_requests(id bigint PRIMARY KEY, scheduled_start_at timestamp, scheduled_end_at timestamp);
      CREATE TABLE direct_calendar_reminder_deliveries(id bigserial PRIMARY KEY,request_id bigint REFERENCES quote_requests(id),
        reminder_type varchar(24),recipient_email varchar(255),created_at timestamp DEFAULT now(),
        UNIQUE(request_id,reminder_type,recipient_email));
      INSERT INTO appointments VALUES(1,'confirmed'),(2,'cancelled');
      INSERT INTO appointment_reschedule_requests(appointment_id,status,created_at)
      VALUES(1,'pending',now()-interval '1 hour'),(1,'pending',now()),(2,'pending',now());
      INSERT INTO calendar_notifications(notification_type,status,attempts) VALUES('reminder_2h','pending',5);
      INSERT INTO consulting_sessions_scheduled VALUES(1,'2030-01-09','10:00','America/New_York',NULL,now());
      INSERT INTO quote_requests VALUES(1,now()+interval '24 hours',now()+interval '25 hours');
      INSERT INTO direct_calendar_reminder_deliveries(request_id, reminder_type,recipient_email) VALUES(1,'24_hour','fixture@example.invalid');
    `);
    for (const name of [
      '20261230174831_calendar_proposal_delivery.sql',
      '20261230174832_consulting_reminder_revision.sql',
      '20261230174833_business_reminder_claim.sql',
      '20261230174834_direct_reminder_revision.sql',
    ]) await pg.exec(load(name));
    expect((await pg.query('SELECT id,status FROM appointment_reschedule_requests ORDER BY id')).rows)
      .toEqual([{id:1,status:'expired'},{id:2,status:'pending'},{id:3,status:'cancelled'}]);
    await expect(pg.exec("INSERT INTO appointment_reschedule_requests(appointment_id,status) VALUES(1,'pending')")).rejects.toThrow();
    expect((await pg.query('SELECT attempts,delivered_channels FROM calendar_notifications')).rows[0])
      .toMatchObject({attempts:0,delivered_channels:[]});
    await pg.exec("INSERT INTO calendar_notifications(notification_type,status) VALUES('reschedule_proposed','pending'),('reschedule_declined','pending')");
    await pg.exec('UPDATE consulting_sessions_scheduled SET reminder_24h_sent_at=now(),reminder_1h_sent_at=now() WHERE id=1; UPDATE consulting_sessions_scheduled SET scheduled_date=scheduled_date+7 WHERE id=1');
    expect((await pg.query('SELECT reminder_schedule_revision,reminder_24h_sent_at,reminder_1h_sent_at FROM consulting_sessions_scheduled')).rows[0])
      .toEqual({reminder_schedule_revision:1,reminder_24h_sent_at:null,reminder_1h_sent_at:null});
    await pg.exec("INSERT INTO business_appointment_reminders(id,delivery_status) VALUES('00000000-0000-4000-8000-000000000001','pending')");
    expect((await pg.query('SELECT delivery_attempts,retry_after,customer_delivered,owner_delivered FROM business_appointment_reminders')).rows[0])
      .toEqual({delivery_attempts:0,retry_after:null,customer_delivered:false,owner_delivered:false});
    await pg.exec("UPDATE quote_requests SET scheduled_start_at=scheduled_start_at+interval '7 days',scheduled_end_at=scheduled_end_at+interval '7 days'");
    expect((await pg.query('SELECT calendar_schedule_revision FROM quote_requests')).rows[0]).toEqual({calendar_schedule_revision:1});
    await pg.exec("INSERT INTO direct_calendar_reminder_deliveries(request_id,reminder_type,recipient_email,schedule_revision) VALUES(1,'24_hour','fixture@example.invalid',1)");
    await expect(pg.exec("INSERT INTO direct_calendar_reminder_deliveries(request_id,reminder_type,recipient_email,schedule_revision) VALUES(1,'24_hour','fixture@example.invalid',1)")).rejects.toThrow();
  } finally { await pg.close(); }
}, 60000);

run('consulting stored wall-clock instant is independent of database time zone across DST', async () => {
  const { PGlite } = require(modulePath);
  const pg = new PGlite();
  try {
    const query = "SELECT (d::date+t::time) AT TIME ZONE z AS starts_at FROM (VALUES ('2030-01-09','10:00','America/New_York'),('2030-03-10','10:00','America/New_York'),('2030-11-03','10:00','America/New_York')) AS fixture(d,t,z)";
    await pg.exec("SET TIME ZONE 'UTC'");
    const utc = (await pg.query(query)).rows.map(r=>new Date(r.starts_at).toISOString());
    await pg.exec("SET TIME ZONE 'America/New_York'");
    const ny = (await pg.query(query)).rows.map(r=>new Date(r.starts_at).toISOString());
    expect(utc).toEqual(['2030-01-09T15:00:00.000Z','2030-03-10T14:00:00.000Z','2030-11-03T15:00:00.000Z']);
    expect(ny).toEqual(utc);
  } finally { await pg.close(); }
}, 60000);
