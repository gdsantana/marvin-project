ALTER TABLE transactions DROP CONSTRAINT transactions_kind_valid,
  ADD CONSTRAINT transactions_kind_valid CHECK (kind IN ('expense','income','transfer','refund','adjustment','investment'));
--> statement-breakpoint
CREATE TABLE investment_assets (
  id uuid PRIMARY KEY,
  issuer_id uuid REFERENCES institutions(id),
  name text NOT NULL CHECK (length(trim(name)) > 0),
  category text NOT NULL CHECK (category IN ('fixed_income','stocks','real_estate_funds','crypto')),
  type text NOT NULL CHECK (length(trim(type)) > 0),
  code text, series text, coupon text,
  source text NOT NULL CHECK (source IN ('manual','hermes')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (category <> 'fixed_income' OR issuer_id IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE investment_events (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  account_type text NOT NULL DEFAULT 'investment' CHECK (account_type = 'investment'),
  FOREIGN KEY (account_id,account_type) REFERENCES accounts(id,type),
  asset_id uuid REFERENCES investment_assets(id),
  version integer NOT NULL CHECK (version >= 0),
  UNIQUE (account_id,version),
  effective_on date NOT NULL,
  reference text NOT NULL CHECK (length(trim(reference)) > 0),
  action jsonb NOT NULL CHECK (jsonb_typeof(action) = 'object' AND action ? 'kind' AND action->>'kind' IN ('buy','opening','valuation','reclassify','payment','exit','terms')),
  effect jsonb NOT NULL CHECK (jsonb_typeof(effect) = 'object' AND effect ? 'cashMinor'),
  source text NOT NULL CHECK (source IN ('manual','hermes')),
  recorded_at timestamptz NOT NULL,
  transaction_id uuid UNIQUE REFERENCES transactions(id),
  transfer_id uuid REFERENCES transactions(id),
  CHECK ((action->>'kind' IN ('opening','buy')) = (asset_id IS NOT NULL)),
  CHECK (asset_id IS NULL OR (action->>'assetId')::uuid IS NOT DISTINCT FROM asset_id),
  CHECK ((effect->>'cashMinor')::bigint = 0 AND transaction_id IS NULL OR (effect->>'cashMinor')::bigint <> 0 AND transaction_id IS NOT NULL)
);
--> statement-breakpoint
CREATE INDEX investment_events_date_idx ON investment_events(effective_on,account_id);
--> statement-breakpoint
CREATE INDEX investment_events_transfer_idx ON investment_events(transfer_id) WHERE transfer_id IS NOT NULL;
