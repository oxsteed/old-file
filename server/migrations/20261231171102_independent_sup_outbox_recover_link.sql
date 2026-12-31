-- Recover previously committed Customer360 email intents that did reach
-- the outbox. No historical recipient can be reconstructed for orphaned
-- records; show them as not sent so staff can explicitly confirm a new send.
UPDATE customer_outbound_messages m SET outbox_id=e.id
  FROM support_email_outbox e
  WHERE m.channel='email' AND m.outbox_id IS NULL
    AND e.idempotency_key='customer360:'||m.id::text AND e.kind='customer360';
UPDATE customer_outbound_messages SET status='not_sent',status_reason='delivery_intent_missing'
  WHERE channel='email' AND status='queued' AND outbox_id IS NULL;
