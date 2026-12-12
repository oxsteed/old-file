-- Translator product surface deletion (Emile, 2026-12-11). The translator
-- sector leaves the catalog in code; this migration retires its seeded
-- platform_sectors row safely instead of deleting it: deleting the row
-- would cascade-delete platform_sector_grants and
-- platform_sector_level_changes, destroying the audit history of who held
-- translator access. The row is set to 'off' and kept inert (the registry
-- ignores sector rows with no catalog definition), so grants and history
-- survive and the sector could be restored by re-adding the catalog entry.
-- Chat translation (/api/translate) is unaffected: it was never
-- sector-gated. The migration 275 translation tables are untouched.
--
-- Pending invites that name the translator sector: the sector is stripped
-- from multi-sector invites; an invite naming only the translator sector
-- is revoked, since it can no longer grant anything. Redeemed and revoked
-- invites keep their original sector list as history. The starter set
-- drops the sector too (the registry already filters unknown keys, this
-- keeps the stored config honest).

UPDATE platform_sectors
   SET access_level = 'off', updated_at = NOW()
 WHERE key = 'translator' AND access_level <> 'off';

UPDATE platform_sector_invites
   SET sector_keys = array_remove(sector_keys, 'translator')
 WHERE status = 'sent'
   AND 'translator' = ANY (sector_keys)
   AND cardinality(sector_keys) > 1;

UPDATE platform_sector_invites
   SET status = 'revoked', revoked_at = NOW()
 WHERE status = 'sent'
   AND sector_keys = ARRAY['translator']::TEXT[];

UPDATE platform_starter_set
   SET sector_keys = array_remove(sector_keys, 'translator'),
       updated_at = NOW()
 WHERE 'translator' = ANY (sector_keys);
