'use strict';

const { isPracticeMode } = require('./runtime');

const ISOLATION_POLICY_PREFIX = 'oxsteed_practice_world';

function quoteIdentifier(identifier) {
  return `"${String(identifier).replace(/"/g, '""')}"`;
}

function qualifiedName(schema, relation) {
  return `${quoteIdentifier(schema)}.${quoteIdentifier(relation)}`;
}

async function ensurePracticeWorldIsolation(pool, { env = process.env, appRole = env.PRACTICE_APP_DB_ROLE } = {}) {
  if (!isPracticeMode(env)) return { applied: false, tableCount: 0, viewCount: 0 };
  if (!appRole || !/^[a-zA-Z_][a-zA-Z0-9_$-]{0,62}$/.test(appRole)) {
    throw new Error('PRACTICE_APP_DB_ROLE must name the non-owner practice application role');
  }

  const client = await pool.connect();
  let transactionStarted = false;
  try {
    const { rows: roleRows } = await client.query(
      `SELECT rolname, rolsuper, rolbypassrls
         FROM pg_roles
        WHERE rolname = $1`,
      [appRole],
    );
    const appRoleRow = roleRows[0];
    if (!appRoleRow || appRoleRow.rolsuper || appRoleRow.rolbypassrls) {
      throw new Error('The practice application database role must exist and must not bypass row security');
    }
    const { rows: currentUserRows } = await client.query(
      `SELECT r.rolname AS role_name, r.rolsuper, r.rolbypassrls
         FROM pg_roles r WHERE r.rolname = current_user`,
    );
    if (currentUserRows[0]?.role_name === appRole) {
      throw new Error('The practice migration role must be separate from the practice application role');
    }
    if (!currentUserRows[0] || (!currentUserRows[0].rolsuper && !currentUserRows[0].rolbypassrls)) {
      throw new Error('The practice migration role must bypass row security to install and maintain isolation guards');
    }
    const { rows: databaseRows } = await client.query('SELECT current_database() AS database_name');
    if (databaseRows[0]?.database_name !== env.PRACTICE_DATABASE_NAME) {
      throw new Error('Practice migrations are connected to an unexpected database');
    }
    const { rows: membershipRows } = await client.query(
      `SELECT pg_has_role($1, current_user, 'MEMBER') AS can_assume_migration_role`,
      [appRole],
    );
    if (membershipRows[0]?.can_assume_migration_role) {
      throw new Error('The practice application database role must not inherit migration-role privileges');
    }
    const { rows: ownerRows } = await client.query(
      `SELECT EXISTS (
         SELECT 1
           FROM pg_class c
           JOIN pg_roles r ON r.oid = c.relowner
          WHERE r.rolname = $1 AND c.relkind IN ('r', 'p', 'v', 'm')
       ) AS owns_relations`,
      [appRole],
    );
    if (ownerRows[0]?.owns_relations) {
      throw new Error('The practice application database role must not own relations');
    }
    const { rows: versionRows } = await client.query('SHOW server_version_num');
    if (Number(versionRows[0]?.server_version_num || 0) < 150000) {
      throw new Error('Practice row isolation requires PostgreSQL 15 or newer for invoker-secure views');
    }

    await client.query('BEGIN');
    transactionStarted = true;
    await client.query("SELECT set_config('practice.app_role', $1, true)", [appRole]);
    await client.query(`DO $practice_isolation$
DECLARE
  app_role text := current_setting('practice.app_role');
  relation record;
  policy_count integer;
  has_column boolean;
  has_default boolean;
  shared_match text;
  world_match text := $$practice_world_id = NULLIF(current_setting('app.practice_world_id', true), '')::uuid$$;
  system_match text := $$current_setting('app.practice_system', true) = 'on'$$;
BEGIN
  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name,
           c.oid AS relation_oid, c.relkind, c.relispartition,
           c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p')
       AND c.relname <> '_migrations'
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
     ORDER BY c.relispartition, n.nspname, c.relname
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute a
       WHERE a.attrelid = relation.relation_oid
         AND a.attname = 'practice_world_id' AND NOT a.attisdropped
    ) INTO has_column;
    IF NOT has_column THEN
      IF relation.relispartition THEN
        RAISE EXCEPTION 'Practice partition %.% is missing its inherited practice_world_id column',
          relation.schema_name, relation.relation_name;
      END IF;
      EXECUTE format(
        'ALTER TABLE %I.%I ADD COLUMN practice_world_id uuid DEFAULT NULLIF(current_setting(''app.practice_world_id'', true), '''')::uuid',
        relation.schema_name, relation.relation_name);
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM pg_attrdef d
        JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
        WHERE d.adrelid = relation.relation_oid
          AND a.attname = 'practice_world_id'
          AND pg_get_expr(d.adbin, d.adrelid) LIKE '%app.practice_world_id%'
      ) INTO has_default;
      IF NOT relation.relispartition AND NOT has_default THEN
        EXECUTE format(
          'ALTER TABLE %I.%I ALTER COLUMN practice_world_id SET DEFAULT NULLIF(current_setting(''app.practice_world_id'', true), '''')::uuid',
          relation.schema_name, relation.relation_name);
      END IF;
    END IF;

    IF NOT relation.relrowsecurity THEN
      EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', relation.schema_name, relation.relation_name);
    END IF;
    IF NOT relation.relforcerowsecurity THEN
      EXECUTE format('ALTER TABLE %I.%I FORCE ROW LEVEL SECURITY', relation.schema_name, relation.relation_name);
    END IF;

    SELECT count(*) INTO policy_count FROM pg_policy
     WHERE polrelid = relation.relation_oid
       AND ((polname = 'oxsteed_practice_world_base_v2' AND polpermissive AND polcmd = '*')
         OR (polname = 'oxsteed_practice_world_read_v2' AND NOT polpermissive AND polcmd = 'r')
         OR (polname = 'oxsteed_practice_world_insert_v2' AND NOT polpermissive AND polcmd = 'a')
         OR (polname = 'oxsteed_practice_world_update_v2' AND NOT polpermissive AND polcmd = 'w')
         OR (polname = 'oxsteed_practice_world_delete_v2' AND NOT polpermissive AND polcmd = 'd'));
    IF policy_count <> 5 THEN
      shared_match := CASE
        WHEN relation.relation_name IN ('users', 'sessions', 'refresh_tokens', 'user_impersonation_log')
          OR left(relation.relation_name, 9) = 'practice_'
        THEN 'FALSE'
        ELSE 'practice_world_id IS NULL'
      END;
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_read', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_insert', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_update', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_delete', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_base_v2', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_read_v2', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_insert_v2', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_update_v2', relation.schema_name, relation.relation_name);
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', 'oxsteed_practice_world_delete_v2', relation.schema_name, relation.relation_name);
      -- Restrictive policies are ANDed with every permissive policy, so a
      -- future application policy cannot OR around the world boundary.
      EXECUTE format('CREATE POLICY %I ON %I.%I AS PERMISSIVE FOR ALL USING (TRUE) WITH CHECK (TRUE)',
        'oxsteed_practice_world_base_v2', relation.schema_name, relation.relation_name);
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR SELECT USING (%s OR %s OR %s)',
        'oxsteed_practice_world_read_v2', relation.schema_name, relation.relation_name, system_match, shared_match, world_match);
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR INSERT WITH CHECK (%s OR %s)',
        'oxsteed_practice_world_insert_v2', relation.schema_name, relation.relation_name, system_match, world_match);
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR UPDATE USING (%s OR %s) WITH CHECK (%s OR %s)',
        'oxsteed_practice_world_update_v2', relation.schema_name, relation.relation_name,
        system_match, world_match, system_match, world_match);
      EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR DELETE USING (%s OR %s)',
        'oxsteed_practice_world_delete_v2', relation.schema_name, relation.relation_name, system_match, world_match);
    END IF;

    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO %I',
      relation.schema_name, relation.relation_name, app_role);
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLE %I.%I FROM %I',
      relation.schema_name, relation.relation_name, app_role);
  END LOOP;

  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name, c.reloptions
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'v'
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
  LOOP
    IF NOT COALESCE(relation.reloptions, ARRAY[]::text[]) @> ARRAY['security_invoker=true']::text[] THEN
      EXECUTE format('ALTER VIEW %I.%I SET (security_invoker = true)', relation.schema_name, relation.relation_name);
    END IF;
    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO %I', relation.schema_name, relation.relation_name, app_role);
  END LOOP;

  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'm'
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
  LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I.%I FROM PUBLIC, %I', relation.schema_name, relation.relation_name, app_role);
  END LOOP;

  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'S'
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
  LOOP
    EXECUTE format('GRANT USAGE, SELECT, UPDATE ON SEQUENCE %I.%I TO %I',
      relation.schema_name, relation.relation_name, app_role);
  END LOOP;

  -- New application migrations can add owner-executed routines. Neither a
  -- direct call nor an invoker view may bypass the practice world policy.
  -- Existing triggers can still execute as PostgreSQL invokes them; review
  -- their side effects separately in the isolated full-chain acceptance.
  FOR relation IN
    SELECT n.nspname AS schema_name, p.proname AS routine_name,
           pg_get_function_identity_arguments(p.oid) AS identity_arguments
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE p.prosecdef AND p.prokind IN ('f', 'p')
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
  LOOP
    EXECUTE format('REVOKE EXECUTE ON ROUTINE %I.%I(%s) FROM PUBLIC, %I',
      relation.schema_name, relation.routine_name, relation.identity_arguments, app_role);
  END LOOP;

  FOR relation IN
    SELECT n.nspname AS schema_name
      FROM pg_namespace n
     WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
  LOOP
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', relation.schema_name, app_role);
  END LOOP;
END;
$practice_isolation$`);
    // RLS scopes reads and writes by world, but ordinary foreign keys do not
    // include the new tenant column. Reject a write that attaches a row in
    // this world to a row in another world. Shared reference rows whose world
    // is NULL (categories, currencies, and other catalog data) remain usable.
    await client.query(`CREATE OR REPLACE FUNCTION public.oxsteed_practice_guard_foreign_keys()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $practice_fk$
DECLARE
  fk record;
  child_json jsonb;
  predicate text;
  child_column record;
  parent_world uuid;
BEGIN
  child_json := to_jsonb(NEW);
  FOR fk IN
    SELECT c.oid, c.confrelid, c.conkey, c.confkey,
           pn.nspname AS parent_schema, pc.relname AS parent_table
      FROM pg_constraint c
      JOIN pg_class pc ON pc.oid = c.confrelid
      JOIN pg_namespace pn ON pn.oid = pc.relnamespace
      JOIN pg_attribute wa ON wa.attrelid = pc.oid AND wa.attname = 'practice_world_id' AND NOT wa.attisdropped
     WHERE c.contype = 'f' AND c.conrelid = TG_RELID
  LOOP
    predicate := '';
    FOR child_column IN
      SELECT ca.attname AS child_name, pa.attname AS parent_name,
             format_type(ca.atttypid, ca.atttypmod) AS child_type
        FROM unnest(fk.conkey, fk.confkey) WITH ORDINALITY AS keys(child_attnum, parent_attnum, ord)
        JOIN pg_attribute ca ON ca.attrelid = TG_RELID AND ca.attnum = keys.child_attnum
        JOIN pg_attribute pa ON pa.attrelid = fk.confrelid AND pa.attnum = keys.parent_attnum
       ORDER BY keys.ord
    LOOP
      IF child_json -> child_column.child_name = 'null'::jsonb THEN
        predicate := NULL;
        EXIT;
      END IF;
      predicate := concat_ws(' AND ', NULLIF(predicate, ''),
        format('%I = ($1 ->> %L)::%s', child_column.parent_name, child_column.child_name, child_column.child_type));
    END LOOP;
    IF predicate IS NULL OR predicate = '' THEN
      CONTINUE;
    END IF;
    parent_world := NULL;
    EXECUTE format('SELECT practice_world_id FROM %I.%I WHERE %s LIMIT 1',
      fk.parent_schema, fk.parent_table, predicate)
      INTO parent_world USING child_json;
    -- EXECUTE does not update PL/pgSQL FOUND. A non-null world id proves
    -- that a referenced row exists and belongs to a private world.
    IF parent_world IS NOT NULL AND parent_world IS DISTINCT FROM NEW.practice_world_id THEN
      RAISE EXCEPTION 'practice world foreign-key boundary violation'
        USING ERRCODE = '23514', CONSTRAINT = 'oxsteed_practice_world_foreign_key';
    END IF;
  END LOOP;
  RETURN NEW;
END;
$practice_fk$`);
    await client.query('ALTER FUNCTION public.oxsteed_practice_guard_foreign_keys() OWNER TO CURRENT_USER');
    await client.query('REVOKE ALL ON FUNCTION public.oxsteed_practice_guard_foreign_keys() FROM PUBLIC');
    await client.query(`REVOKE ALL ON FUNCTION public.oxsteed_practice_guard_foreign_keys() FROM ${quoteIdentifier(appRole)}`);
    await client.query(`DO $practice_fk_triggers$
DECLARE
  relation record;
BEGIN
  FOR relation IN
    SELECT n.nspname AS schema_name, c.relname AS relation_name
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'practice_world_id' AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p')
       AND NOT c.relispartition
       AND c.relname <> '_migrations'
       AND n.nspname NOT IN ('pg_catalog', 'information_schema')
       AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
     ORDER BY n.nspname, c.relname
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS oxsteed_practice_guard_foreign_keys ON %I.%I',
      relation.schema_name, relation.relation_name);
    EXECUTE format('CREATE TRIGGER oxsteed_practice_guard_foreign_keys BEFORE INSERT OR UPDATE ON %I.%I FOR EACH ROW EXECUTE FUNCTION public.oxsteed_practice_guard_foreign_keys()',
      relation.schema_name, relation.relation_name);
  END LOOP;
END;
$practice_fk_triggers$`);
    await client.query("SELECT set_config('app.practice_world_id', '', true)");
    await client.query("SELECT set_config('app.practice_system', 'on', true)");
    // Practice has no administrator issuance authority or certified
    // production monitoring. Keep the financial rail fail-closed until a
    // separately approved practice-only Credit simulation exists. Internal
    // Stripe-free checkout does not require this Credit rail.
    await client.query(
      `UPDATE feature_flags
          SET is_enabled = FALSE, updated_by = NULL, updated_at = NOW()
        WHERE key = 'oxsteed_credit_enabled'`,
    );
    await client.query("SELECT set_config('app.practice_system', 'off', true)");
    await client.query(`GRANT SELECT ON TABLE _migrations TO ${quoteIdentifier(appRole)}`);

    const { rows: counts } = await client.query(
      `SELECT count(*) FILTER (WHERE c.relkind IN ('r', 'p'))::integer AS table_count,
              count(*) FILTER (WHERE c.relkind = 'v')::integer AS view_count
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p', 'v')
          AND c.relname <> '_migrations'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'`,
    );

    await client.query('COMMIT');
    transactionStarted = false;
    return { applied: true, tableCount: counts[0]?.table_count || 0, viewCount: counts[0]?.view_count || 0 };
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function verifyPracticeWorldIsolation(pool, { env = process.env, appRole = env.PRACTICE_APP_DB_ROLE } = {}) {
  if (!isPracticeMode(env)) return { ready: true, practice: false, tableCount: 0 };
  const client = await pool.connect();
  try {
    const { rows: current } = await client.query(
      `SELECT current_database() AS database_name,
              current_user AS role_name,
              r.rolsuper,
              r.rolbypassrls
         FROM pg_roles r
        WHERE r.rolname = current_user`,
    );
    if (current[0]?.database_name !== env.PRACTICE_DATABASE_NAME) {
      throw new Error('Practice runtime is connected to an unexpected database');
    }
    if (!current[0] || current[0].rolsuper || current[0].rolbypassrls || current[0].role_name !== appRole) {
      throw new Error('Practice runtime must use the configured non-owner application database role without row-security bypass');
    }
    const { rows: ownerRows } = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM pg_class c
         JOIN pg_roles r ON r.oid = c.relowner
         WHERE r.rolname = current_user AND c.relkind IN ('r', 'p', 'v', 'm')
       ) AS owns_relations`,
    );
    if (ownerRows[0]?.owns_relations) throw new Error('Practice application role owns database relations');
    const { rows: unprotected } = await client.query(
      `SELECT n.nspname AS schema_name, c.relname AS relation_name
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'practice_world_id' AND NOT a.attisdropped
        WHERE c.relkind IN ('r', 'p')
          AND c.relname <> '_migrations'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
          AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity OR a.attname IS NULL)
        ORDER BY n.nspname, c.relname`,
    );
    if (unprotected.length) {
      throw new Error(`Practice row isolation is incomplete for ${unprotected.length} database tables`);
    }
    const { rows: missingGuards } = await client.query(
      `SELECT n.nspname AS schema_name, c.relname AS relation_name
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         LEFT JOIN pg_trigger t ON t.tgrelid = c.oid
           AND t.tgname = 'oxsteed_practice_guard_foreign_keys'
           AND NOT t.tgisinternal
        WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
          AND c.relname <> '_migrations'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
          AND (t.oid IS NULL OR NOT EXISTS (
            SELECT 1 FROM pg_proc p
             JOIN pg_roles owner ON owner.oid = p.proowner
             WHERE p.oid = t.tgfoid AND p.prosecdef
               AND p.proowner <> (SELECT oid FROM pg_roles WHERE rolname = current_user)
               AND (owner.rolsuper OR owner.rolbypassrls)
          ))
        ORDER BY n.nspname, c.relname`,
    );
    if (missingGuards.length) {
      throw new Error(`Practice foreign-key tenant guards are missing from ${missingGuards.length} database tables`);
    }
    const { rows: missingPolicyRows } = await client.query(
      `SELECT n.nspname AS schema_name, c.relname AS relation_name
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND c.relname <> '_migrations'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
          AND (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid
            AND ((p.polname = 'oxsteed_practice_world_base_v2' AND p.polpermissive AND p.polcmd = '*')
              OR (p.polname = 'oxsteed_practice_world_read_v2' AND NOT p.polpermissive AND p.polcmd = 'r')
              OR (p.polname = 'oxsteed_practice_world_insert_v2' AND NOT p.polpermissive AND p.polcmd = 'a')
              OR (p.polname = 'oxsteed_practice_world_update_v2' AND NOT p.polpermissive AND p.polcmd = 'w')
              OR (p.polname = 'oxsteed_practice_world_delete_v2' AND NOT p.polpermissive AND p.polcmd = 'd'))) <> 5
        ORDER BY n.nspname, c.relname`,
    );
    if (missingPolicyRows.length) {
      throw new Error(`Practice restrictive world policies are missing from ${missingPolicyRows.length} database tables`);
    }
    const { rows: unsafeViews } = await client.query(
      `SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
          AND ((c.relkind = 'v' AND NOT COALESCE(c.reloptions, ARRAY[]::text[]) @> ARRAY['security_invoker=true']::text[])
            OR (c.relkind = 'm' AND has_table_privilege(current_user, c.oid, 'SELECT')))`,
    );
    if (unsafeViews.length) throw new Error('Practice views can bypass world isolation');
    const { rows: unsafeRoutines } = await client.query(
      `SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE p.prosecdef AND p.prokind IN ('f', 'p')
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
          AND has_function_privilege(current_user, p.oid, 'EXECUTE')`,
    );
    if (unsafeRoutines.length) throw new Error('Practice role can execute an owner-privileged routine');
    const { rows: counts } = await client.query(
      `SELECT count(*) FILTER (WHERE c.relkind IN ('r', 'p'))::integer AS table_count
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind IN ('r', 'p') AND c.relname <> '_migrations'
          AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'`,
    );
    return { ready: true, practice: true, tableCount: counts[0]?.table_count || 0 };
  } finally {
    client.release();
  }
}

module.exports = {
  ISOLATION_POLICY_PREFIX,
  ensurePracticeWorldIsolation,
  verifyPracticeWorldIsolation,
};
