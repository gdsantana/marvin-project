CREATE TABLE reserve_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  replaces_id uuid REFERENCES reserve_settings(id) UNIQUE NULLS NOT DISTINCT,
  goal_minor bigint CONSTRAINT reserve_goal_positive CHECK (goal_minor > 0),
  essential_category_ids uuid[] NOT NULL,
  source text NOT NULL CONSTRAINT reserve_source_valid CHECK (source IN ('manual', 'hermes')),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE investment_positions ADD COLUMN purpose jsonb,
  ADD CONSTRAINT investment_purpose_valid CHECK (purpose IS NULL OR (
    jsonb_typeof(purpose) = 'object' AND purpose ? 'reserveByCategory'
    AND jsonb_typeof(purpose->'reserveByCategory') = 'object'
    AND (purpose->'reserveByCategory') - ARRAY['fixed_income','stocks','real_estate_funds','crypto'] = '{}'::jsonb
    AND NOT jsonb_path_exists(purpose, 'strict $.reserveByCategory.* ? (@.type() != "string" || !(@ like_regex "^[1-9][0-9]{0,18}$") || (@ like_regex "^[0-9]{19}$" && @ > "9223372036854775807"))')
  ));
