ALTER TABLE auth_users
  ADD COLUMN financial_cycle_start_day integer NOT NULL DEFAULT 1,
  ADD COLUMN dashboard_period_mode text NOT NULL DEFAULT 'calendar',
  ADD CONSTRAINT auth_users_financial_cycle_start_day_valid CHECK (financial_cycle_start_day BETWEEN 1 AND 31),
  ADD CONSTRAINT auth_users_dashboard_period_mode_valid CHECK (dashboard_period_mode IN ('calendar', 'financial'));
