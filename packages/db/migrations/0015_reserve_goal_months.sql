ALTER TABLE reserve_settings
  ADD COLUMN goal_months integer,
  ADD CONSTRAINT reserve_month_goal CHECK (goal_months IS NULL OR (goal_months > 0 AND goal_minor IS NULL));
