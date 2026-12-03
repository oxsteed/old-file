-- R-1: verifying a manual restaurant credit funding submission credits
-- restaurant_credit_reserves, so the maker proves a fresh TOTP step-up
-- ('restaurant_credit_funding_verify') before queueing the two-admin
-- approval. The step-up challenges table carries a CHECK enumerating the
-- allowed action types; rebuild it from the full list in
-- stepupChallengeService.STEPUP_ACTION_TYPES. The list below is a strict
-- superset of the previous constraint (20261128164725), so every existing
-- row still satisfies it. It also admits the service action types added
-- after that migration (support_resolution_approve, subscription_cancel,
-- payment_dispute_decision and the restaurant_credit_* actions), which the
-- earlier constraint would have rejected at issue time.
ALTER TABLE oxsteed_credit_stepup_challenges
  DROP CONSTRAINT IF EXISTS oxsteed_credit_stepup_challenges_action_type_check;
ALTER TABLE oxsteed_credit_stepup_challenges
  ADD CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check
  CHECK (action_type IN (
    'topup', 'restaurant_topup', 'settlement_payout', 'withdrawal', 'instant_payout',
    'agent_job_cancel', 'customer_transfer', 'restaurant_conversion',
    'pending_action_approve', 'pending_action_request', 'agent_credit_adjustment_approve',
    'compliance_verification_decision', 'compliance_sanction_decision', 'compliance_case_transition',
    'credit_account_status_update', 'credit_agreement_create', 'credit_agreement_transition',
    'credit_entitlement_upsert', 'restaurant_payout_approve', 'manual_refund', 'food_refund',
    'restaurant_topup_approve', 'fee_config_update', 'money_movement_approve',
    'settings_change_approve', 'affiliate_payout_process', 'credit_rail_unfreeze',
    'credit_card_issue', 'helper_cashout', 'account_letter',
    'support_resolution_approve', 'subscription_cancel', 'payment_dispute_decision',
    'restaurant_credit_hold_release', 'restaurant_credit_wallet_status_update',
    'restaurant_credit_load_approve', 'restaurant_credit_load_decline',
    'restaurant_credit_funding_verify'
  ));
