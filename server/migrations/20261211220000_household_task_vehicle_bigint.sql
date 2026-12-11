-- D-1995 (G2-A5): household_tasks.vehicle_id was UUID, but garage
-- vehicles (user_vehicles) have BIGSERIAL ids, so no real vehicle could
-- ever be linked and the task form asked for a bare UUID. Move the
-- column to the same BIGINT foreign key home_tasks and planned_needs
-- use. Existing UUID values referenced no vehicle row; they are kept
-- in vehicle_id_legacy_uuid rather than discarded.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'household_tasks'
       AND column_name = 'vehicle_id'
       AND data_type = 'uuid'
  ) THEN
    ALTER TABLE household_tasks RENAME COLUMN vehicle_id TO vehicle_id_legacy_uuid;
    ALTER TABLE household_tasks
      ADD COLUMN vehicle_id BIGINT REFERENCES user_vehicles(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_household_tasks_vehicle_id
  ON household_tasks (vehicle_id) WHERE vehicle_id IS NOT NULL;
