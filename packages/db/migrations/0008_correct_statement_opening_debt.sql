CREATE OR REPLACE FUNCTION protect_statement_opening_debt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.opening_debt_minor IS NOT DISTINCT FROM OLD.opening_debt_minor THEN
    RETURN NEW;
  END IF;
  IF OLD.status = NEW.status
    AND NOT EXISTS (SELECT 1 FROM statement_payments WHERE statement_id = OLD.id)
    AND (
      (OLD.status IN ('open', 'closed') AND OLD.opening_debt_minor IS NULL)
      OR (OLD.status = 'open' AND NEW.opening_debt_minor IS NULL)
    ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'opening debt changes require an eligible statement without payments' USING ERRCODE = '23514';
END;
$$;
