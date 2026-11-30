ALTER TABLE "accounts" ADD COLUMN "opening_investments" jsonb;
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_type_valid", ADD CONSTRAINT "accounts_type_valid" CHECK ("type" IN ('checking', 'savings', 'cash', 'credit_card', 'investment'));
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_investment_institution" CHECK ("type" <> 'investment' OR "institution_id" IS NOT NULL);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_opening_investments_valid" CHECK ("opening_investments" IS NULL OR (
  "type" = 'investment'
  AND jsonb_typeof("opening_investments") = 'object'
  AND "opening_investments" <> '{}'::jsonb
  AND "opening_investments" - ARRAY['fixed_income', 'stocks', 'real_estate_funds', 'crypto'] = '{}'::jsonb
  AND NOT jsonb_path_exists("opening_investments", 'strict $.* ? (@.type() != "string" || !(@ like_regex "^[1-9][0-9]{0,18}$") || (@ like_regex "^[0-9]{19}$" && @ > "9223372036854775807"))')
));
