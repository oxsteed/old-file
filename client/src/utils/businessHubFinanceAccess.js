// UI mirrors existing server grants; never used as an authorization authority.
export function businessHubFinanceAccess(role, permissions, active = true) {
  const grants = new Set(Array.isArray(permissions) ? permissions : []);
  const has = code => active && (role === 'owner' || grants.has(code));
  const invoiceRead = ['invoices.view', 'payments.view', 'payouts.view'].some(has);
  const invoiceWrite = invoiceRead && has('invoices.create');
  const roleCanFund = active && ['owner', 'manager'].includes(role);
  return {
    invoiceRead, invoiceWrite,
    creditRevenueRead: roleCanFund && invoiceRead,
    creditFundingRead: roleCanFund && has('credit.view'),
    creditFundingWrite: roleCanFund && has('credit.view') && has('credit.manage'),
  };
}
export function invoiceActions(invoice, allowed) {
  if (!allowed) return { edit: false, send: false, pay: false, remove: false, link: false, unlink: false };
  const status = invoice?.status;
  const draft = status === 'draft';
  const open = ['draft','sent','partial','overdue'].includes(status);
  return {
    edit: open,
    send: draft,
    pay: open,
    remove: draft && invoice.sent_at === null,
    link: ['draft','sent','partial','overdue','paid'].includes(status),
    // Unlink is an existing independently gated reversible bookkeeping
    // action. The Hub historically hides it for cancelled invoices.
    unlink: ['draft','sent','partial','overdue','paid'].includes(status),
  };
}
