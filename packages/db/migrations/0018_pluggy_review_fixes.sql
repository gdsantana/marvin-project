ALTER TABLE "pluggy_account_links" ADD COLUMN "unreadable" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "pluggy_observations" DROP CONSTRAINT "pluggy_observations_account_transaction_unique";--> statement-breakpoint
-- One bank account keeps a single movement per entry. If a remap left two, the current one keeps the link and the other is reviewed again.
UPDATE "pluggy_observations" SET "linked_transaction_id" = NULL, "state" = 'unmatched', "version" = "version" + 1 WHERE "id" IN (
  SELECT "id" FROM (SELECT "id", row_number() OVER (PARTITION BY "connection_id", "external_account_id", "linked_transaction_id"
    ORDER BY "removed_at" NULLS FIRST, "observed_at" DESC, "id") AS "position" FROM "pluggy_observations" WHERE "linked_transaction_id" IS NOT NULL) AS "ranked"
  WHERE "position" > 1
);--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_external_transaction_unique" UNIQUE("connection_id","external_account_id","linked_transaction_id");--> statement-breakpoint
ALTER TABLE "pluggy_review_previews" DROP CONSTRAINT "pluggy_review_previews_action_valid";--> statement-breakpoint
ALTER TABLE "pluggy_review_previews" ADD CONSTRAINT "pluggy_review_previews_action_valid" CHECK ("pluggy_review_previews"."action" IN ('link', 'reject', 'defer', 'create', 'correct', 'refund', 'replace'));
