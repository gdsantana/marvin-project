ALTER TABLE "pluggy_connections" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD COLUMN "provider_id" text;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD COLUMN "deferred_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "pluggy_observations" DROP CONSTRAINT "pluggy_observations_linked_transaction_id_unique";--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_account_transaction_unique" UNIQUE("account_id","linked_transaction_id");--> statement-breakpoint
ALTER TABLE "pluggy_observations" DROP CONSTRAINT "pluggy_observations_status_valid";--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_status_valid" CHECK ("pluggy_observations"."status" IN ('posted', 'open_bill', 'pending', 'unknown'));
