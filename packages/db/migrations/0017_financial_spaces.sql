CREATE TABLE financial_spaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CONSTRAINT financial_spaces_name_valid CHECK (length(trim(name)) > 0 AND char_length(name) <= 80),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE space_members (
  space_id uuid NOT NULL REFERENCES financial_spaces (id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth_users (id) ON DELETE RESTRICT,
  role text NOT NULL CONSTRAINT space_members_role_valid CHECK (role IN ('owner', 'editor', 'viewer')),
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id)
);
CREATE UNIQUE INDEX space_members_single_owner ON space_members (space_id) WHERE role = 'owner';
CREATE INDEX space_members_user_idx ON space_members (user_id);
--> statement-breakpoint
CREATE TABLE space_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES financial_spaces (id) ON DELETE RESTRICT,
  username text NOT NULL CONSTRAINT space_invitations_username_valid CHECK (username ~ '^[a-z0-9][a-z0-9_.-]{2,63}$'),
  role text NOT NULL CONSTRAINT space_invitations_role_valid CHECK (role IN ('editor', 'viewer')),
  invited_by uuid NOT NULL REFERENCES auth_users (id) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  CONSTRAINT space_invitations_space_username_unique UNIQUE (space_id, username)
);
CREATE INDEX space_invitations_username_idx ON space_invitations (username);
--> statement-breakpoint
-- Installation ownership stays unique, but other accounts may now exist.
ALTER TABLE auth_users DROP CONSTRAINT auth_users_owner_only, ALTER COLUMN owner SET DEFAULT false;
DROP INDEX auth_users_single_owner;
CREATE UNIQUE INDEX auth_users_single_owner ON auth_users (owner) WHERE owner;
--> statement-breakpoint
-- Every existing row joins one space. The constant column default fills them without UPDATE,
-- so append-only triggers, updated_at and the recorded history stay untouched.
DO $$
DECLARE
  scoped text[] := ARRAY[
    'institutions', 'accounts', 'credit_card_settings', 'categories', 'agent_requests', 'idempotency_claims',
    'transactions', 'account_entries', 'category_allocations', 'expense_forecasts', 'transaction_revisions',
    'installment_plans', 'card_statements', 'card_statement_items', 'statement_payments',
    'reserve_settings', 'investment_positions', 'investment_assets', 'investment_events',
    'pluggy_settings', 'pluggy_connections', 'pluggy_account_links', 'pluggy_observations',
    'pluggy_runs', 'pluggy_review_previews'
  ];
  current_space text := 'NULLIF(current_setting(''app.space_id'', true), '''')::uuid';
  initial_space uuid;
  links jsonb;
  target text;
  item record;
BEGIN
  INSERT INTO financial_spaces (name) VALUES ('Minhas finanças') RETURNING id INTO initial_space;
  INSERT INTO space_members (space_id, user_id, role) SELECT initial_space, id, 'owner' FROM auth_users WHERE owner;

  FOREACH target IN ARRAY scoped LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN space_id uuid NOT NULL DEFAULT %L::uuid REFERENCES financial_spaces (id) ON DELETE RESTRICT', target, initial_space);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN space_id SET DEFAULT %s', target, current_space);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('CREATE POLICY %I ON %I USING (space_id = (SELECT %s)) WITH CHECK (space_id = (SELECT %s))',
      target || '_space', target, current_space, current_space);
  END LOOP;

  -- Foreign key checks bypass row security. Rebuild each one between scoped tables with space_id,
  -- so a known identifier from another space can never be linked.
  -- (A variable, not a temporary table: marvin_migrator has no TEMP privilege.)
  SELECT jsonb_agg(to_jsonb(l)) INTO links FROM (SELECT c.conname, c.conrelid::regclass::text AS source, c.confrelid::regclass::text AS referenced, c.confdeltype,
    (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.position) FROM unnest(c.conkey) WITH ORDINALITY k(attnum, position)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum) AS source_columns,
    (SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY k.position) FROM unnest(c.confkey) WITH ORDINALITY k(attnum, position)
      JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum) AS referenced_columns
  FROM pg_constraint c
  WHERE c.contype = 'f' AND c.conrelid = ANY (scoped::regclass[]) AND c.confrelid = ANY (scoped::regclass[])) l;

  FOR item IN SELECT * FROM jsonb_to_recordset(links) AS l(conname text, source text, referenced text, confdeltype text, source_columns text, referenced_columns text) LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', item.source, item.conname);
  END LOOP;

  -- One Pluggy configuration per participant and space.
  ALTER TABLE pluggy_settings DROP CONSTRAINT pluggy_settings_pkey, ADD PRIMARY KEY (space_id, user_id);
  FOR item IN SELECT DISTINCT referenced, referenced_columns FROM jsonb_to_recordset(links) AS l(conname text, source text, referenced text, confdeltype text, source_columns text, referenced_columns text)
    WHERE referenced <> 'pluggy_settings' LOOP
    EXECUTE format('ALTER TABLE %s ADD UNIQUE (space_id, %s)', item.referenced, item.referenced_columns);
  END LOOP;

  FOR item IN SELECT * FROM jsonb_to_recordset(links) AS l(conname text, source text, referenced text, confdeltype text, source_columns text, referenced_columns text) LOOP
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (space_id, %s) REFERENCES %s (space_id, %s)%s',
      item.source, item.conname, item.source_columns, item.referenced, item.referenced_columns,
      CASE item.confdeltype WHEN 'r' THEN ' ON DELETE RESTRICT' ELSE '' END);
  END LOOP;
END;
$$;
--> statement-breakpoint
-- Keys chosen by clients are unique inside a space, never across spaces.
ALTER TABLE idempotency_claims DROP CONSTRAINT idempotency_claims_pkey, ADD PRIMARY KEY (space_id, key);
ALTER TABLE agent_requests DROP CONSTRAINT agent_requests_source_key_unique,
  ADD CONSTRAINT agent_requests_source_key_unique UNIQUE (space_id, source_channel, idempotency_key);
DROP INDEX transactions_source_key_unique;
CREATE UNIQUE INDEX transactions_source_key_unique ON transactions (space_id, source, idempotency_key) WHERE idempotency_key IS NOT NULL;
ALTER TABLE reserve_settings DROP CONSTRAINT reserve_settings_replaces_id_key,
  ADD CONSTRAINT reserve_settings_replaces_id_key UNIQUE NULLS NOT DISTINCT (space_id, replaces_id);
--> statement-breakpoint
ALTER TABLE pluggy_connections DROP CONSTRAINT pluggy_connections_user_item_unique,
  ADD CONSTRAINT pluggy_connections_user_item_unique UNIQUE (space_id, user_id, item_id);
-- A local account follows a single external account, whoever linked it.
ALTER TABLE pluggy_account_links DROP CONSTRAINT pluggy_account_links_local_unique,
  ADD CONSTRAINT pluggy_account_links_local_unique UNIQUE (space_id, account_id);
-- Another participant may follow the account later and reconcile the same history again.
ALTER TABLE pluggy_observations DROP CONSTRAINT pluggy_observations_linked_transaction_id_unique,
  ADD CONSTRAINT pluggy_observations_linked_transaction_id_unique UNIQUE (space_id, user_id, linked_transaction_id);
ALTER TABLE pluggy_runs DROP CONSTRAINT pluggy_runs_user_request_unique,
  ADD CONSTRAINT pluggy_runs_user_request_unique UNIQUE (space_id, user_id, request_id);
DROP INDEX pluggy_runs_user_day_unique;
CREATE UNIQUE INDEX pluggy_runs_user_day_unique ON pluggy_runs (space_id, user_id, scheduled_on);
--> statement-breakpoint
DROP INDEX transactions_occurred_on_idx;
CREATE INDEX transactions_occurred_on_idx ON transactions (space_id, occurred_on);
DROP INDEX expense_forecasts_expected_on_idx;
CREATE INDEX expense_forecasts_expected_on_idx ON expense_forecasts (space_id, expected_on);
CREATE INDEX account_entries_space_idx ON account_entries (space_id);
CREATE INDEX category_allocations_space_idx ON category_allocations (space_id);
CREATE INDEX transaction_revisions_space_idx ON transaction_revisions (space_id);
