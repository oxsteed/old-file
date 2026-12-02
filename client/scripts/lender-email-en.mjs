/** English lender lifecycle email copy (merged into all locale catalogs). */
export const lenderEmailEn = {
  ctaDashboard: 'Open Lender dashboard',
  lifecycle: {
    lender_invite_sent: {
      title: 'Your OxSteed Lender invitation',
      eyebrow: 'LENDER',
      intro: 'An administrator approved and sent your invite-only Lender workspace invitation.',
    },
    lender_funds_confirmed: {
      title: 'Your lender funding is confirmed',
      eyebrow: 'LENDER',
      intro: 'Interest accrues from today. Review your payout schedule on the Lender dashboard.',
    },
    lender_payout_released: {
      title: 'A lender payout was released',
      eyebrow: 'LENDER',
      intro: 'A scheduled payout was released to your linked bank destination after administrator approval.',
    },
    lender_funding_failed: {
      title: 'Lender funding could not be completed',
      eyebrow: 'LENDER',
      intro: 'A card or ACH attempt for your lender slice did not complete. Your reservation may have been released.',
      tone: 'warning',
    },
    lender_funding_disputed: {
      title: 'Lender funding dispute opened',
      eyebrow: 'LENDER',
      intro: 'A payment dispute was opened on your lender funding. OxSteed administrators are reviewing the commitment.',
      tone: 'danger',
    },
    lender_funding_refunded: {
      title: 'Lender funding was refunded',
      eyebrow: 'LENDER',
      intro: 'A refund was applied to your lender funding. Scheduled payouts for this slice were cancelled.',
      tone: 'warning',
    },
    lender_withdrawal_requested: {
      title: 'Withdrawal notice started',
      eyebrow: 'LENDER',
      intro: 'Your withdrawal request is in the 30-day notice period before administrators can approve release.',
    },
    lender_withdrawal_released: {
      title: 'Withdrawal released',
      eyebrow: 'LENDER',
      intro: 'Your withdrawal was approved by two administrators and marked released.',
    },
    lender_raise_opened: {
      title: 'A lender raise is now open',
      eyebrow: 'LENDER',
      intro: 'A raise you are eligible to view is now open for funding.',
    },
  },
  invite: {
    title: 'Your private OxSteed Lender invitation',
    eyebrow: 'PRIVATE INVITATION',
    preheader: 'Use your one-time code to open the invite-only Lender workspace.',
    intro: 'You have been invited to OxSteed\'s invite-only Lender sector.',
    codeLabel: 'ONE-TIME CODE',
    bodyHtml: '<p>Enter this code on the invitation page after you open the link below.</p>',
    ctaLabel: 'Open your invitation',
    expiresNote: 'Expires {{expiresAt}}',
  },
};