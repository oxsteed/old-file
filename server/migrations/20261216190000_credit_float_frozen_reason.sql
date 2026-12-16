-- Fix round 3 MED: float lines record why they froze. Auto-unfreeze
-- on margin recovery must only reopen margin freezes; forfeit and
-- legacy freezes require an explicit admin unfreeze, never silent
-- resurrection when a fresh bond is collected.
ALTER TABLE credit_station_float_lines
  ADD COLUMN IF NOT EXISTS frozen_reason VARCHAR(20);

UPDATE credit_station_float_lines
   SET frozen_reason = 'legacy'
 WHERE status = 'frozen' AND frozen_reason IS NULL;
