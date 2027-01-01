'use strict';
const gates=require('../security/messageOwnerMaintenanceGates');
const primary=require('../security/primaryMessageContentEncryption');
const history=require('../security/messageEditHistoryEncryption');
const scheduled=require('../security/scheduledMessageContentEncryption');
const outbox=require('../security/messageNotificationOutboxEncryption');
const notification=require('../security/newMessageNotificationEncryption');
test('writer stage and operator approvals are separate, all source OFF, no NODE_ENV fixture override',()=>{
 expect(Object.isFrozen(gates)).toBe(true);
 expect(gates.PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED).toBe(false);
 expect(gates.MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED).toBe(false);
 expect(gates.SCHEDULED_MESSAGE_OWNER_MAINTENANCE_APPROVED).toBe(false);
 expect(gates.MESSAGE_NOTIFICATION_OUTBOX_OWNER_MAINTENANCE_APPROVED).toBe(false);
 expect(gates.NEW_MESSAGE_NOTIFICATION_OWNER_MAINTENANCE_APPROVED).toBe(false);
 expect(gates.primaryOwnerMaintenanceEnabled(true)).toBe(false);
 expect(gates.editHistoryOwnerMaintenanceEnabled()).toBe(false);
 expect(gates.scheduledMessageOwnerMaintenanceEnabled()).toBe(false);
 expect(gates.notificationOutboxOwnerMaintenanceEnabled()).toBe(false);
 expect(gates.newMessageNotificationOwnerMaintenanceEnabled()).toBe(false);
 expect(primary.STAGE_PRIMARY_MESSAGES).toBe(false);
 expect(history.STAGE_MESSAGE_EDIT_HISTORY).toBe(false);
 expect(scheduled.STAGE_SCHEDULED_MESSAGES).toBe(false);
 expect(scheduled.READ_SCHEDULED_MESSAGES).toBe(false);
 expect(outbox.STAGE_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);
 expect(outbox.READ_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);
 expect(notification.STAGE_NEW_MESSAGE_NOTIFICATIONS).toBe(false);
 expect(notification.READ_NEW_MESSAGE_NOTIFICATIONS).toBe(false);
 expect(primary.testOnlyErasureV2).toBeUndefined();
});
test.each([
 [primary,'primary_message_encryption_owner_maintenance_disabled'],
 [history,'message_edit_history_encryption_owner_maintenance_disabled'],
 [scheduled,'scheduled_message_encryption_owner_maintenance_disabled'],
 [outbox,'message_notification_outbox_owner_maintenance_disabled'],
 [notification,'new_message_notification_owner_maintenance_disabled'],
])('direct owner operator and batch refuse before inspecting supplied params or touching DB',async(module,code)=>{
 const deny=()=>{throw Error('unexpected property access')};
 const params=new Proxy({}, {get:deny});
 await expect(module.ownerRun(params)).rejects.toMatchObject({code});
 await expect(module.ownerBatch(params)).rejects.toMatchObject({code});
});
test.each([
 ['../scripts/primaryMessageContentEncryption','primary_message_encryption_owner_maintenance_disabled'],
 ['../scripts/messageEditHistoryEncryption','message_edit_history_encryption_owner_maintenance_disabled'],
 ['../scripts/scheduledMessageContentEncryption','scheduled_message_encryption_owner_maintenance_disabled'],
 ['../scripts/messageNotificationOutboxEncryption','message_notification_outbox_owner_maintenance_disabled'],
 ['../scripts/newMessageNotificationEncryption','new_message_notification_owner_maintenance_disabled'],
])('owner CLI refuses even a syntactically accepted owner operation',async(path,code)=>{
 await expect(require(path).main(['--backfill','--owner-approved-bounded-run','--after-id','START','--limit','100']))
  .rejects.toMatchObject({code});
});
