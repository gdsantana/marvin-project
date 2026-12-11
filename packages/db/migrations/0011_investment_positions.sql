CREATE TABLE investment_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  account_type text NOT NULL DEFAULT 'investment' CHECK (account_type = 'investment'),
  reference_on date NOT NULL,
  cash_minor bigint NOT NULL,
  by_category jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('manual', 'hermes')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  replaces_id uuid,
  CONSTRAINT investment_positions_account_fk FOREIGN KEY (account_id, account_type) REFERENCES accounts (id, type),
  CONSTRAINT investment_positions_id_account_date_unique UNIQUE (id, account_id, reference_on),
  CONSTRAINT investment_positions_replacement_fk FOREIGN KEY (replaces_id, account_id, reference_on) REFERENCES investment_positions (id, account_id, reference_on),
  CONSTRAINT investment_positions_replacement_unique UNIQUE (replaces_id),
  CONSTRAINT investment_positions_no_self_replacement CHECK (replaces_id IS DISTINCT FROM id),
  CONSTRAINT investment_positions_categories_valid CHECK (
    jsonb_typeof(by_category) = 'object'
    AND by_category - array['fixed_income', 'stocks', 'real_estate_funds', 'crypto'] = '{}'::jsonb
    AND NOT jsonb_path_exists(by_category, 'strict $.* ? (@.type() != "string" || !(@ like_regex "^(0|[1-9][0-9]{0,18})$") || (@ like_regex "^[0-9]{19}$" && @ > "9223372036854775807"))')
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX investment_positions_root_unique ON investment_positions (account_id, reference_on) WHERE replaces_id IS NULL;
--> statement-breakpoint
CREATE INDEX investment_positions_account_date_idx ON investment_positions (account_id, reference_on);
