CREATE TABLE "pluggy_account_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_account_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"checkpoint_at" timestamp with time zone,
	CONSTRAINT "pluggy_account_links_external_unique" UNIQUE("connection_id","external_account_id"),
	CONSTRAINT "pluggy_account_links_local_unique" UNIQUE("user_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "pluggy_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"name" text NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	CONSTRAINT "pluggy_connections_user_item_unique" UNIQUE("user_id","item_id"),
	CONSTRAINT "pluggy_connections_user_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "pluggy_connections_name_length" CHECK (char_length("pluggy_connections"."name") BETWEEN 1 AND 200),
	CONSTRAINT "pluggy_connections_lease_pair" CHECK (("pluggy_connections"."lease_token" IS NULL) = ("pluggy_connections"."lease_expires_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "pluggy_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"external_account_id" uuid NOT NULL,
	"external_transaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"booked_on" date,
	"occurred_on" date,
	"occurred_at" timestamp with time zone,
	"observed_at" timestamp with time zone NOT NULL,
	"amount_minor" bigint NOT NULL,
	"description" text NOT NULL,
	"kind" text NOT NULL,
	"status" text NOT NULL,
	"state" text NOT NULL,
	"candidates" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"proposal_context" text,
	"linked_transaction_id" uuid,
	CONSTRAINT "pluggy_observations_linked_transaction_id_unique" UNIQUE("linked_transaction_id"),
	CONSTRAINT "pluggy_observations_provider_unique" UNIQUE("connection_id","external_account_id","external_transaction_id"),
	CONSTRAINT "pluggy_observations_user_id_unique" UNIQUE("user_id","id"),
	CONSTRAINT "pluggy_observations_version_positive" CHECK ("pluggy_observations"."version" > 0),
	CONSTRAINT "pluggy_observations_fingerprint_valid" CHECK ("pluggy_observations"."fingerprint" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "pluggy_observations_kind_valid" CHECK ("pluggy_observations"."kind" IN ('income', 'expense', 'credit_purchase', 'transfer', 'statement_payment', 'installment', 'refund', 'unknown')),
	CONSTRAINT "pluggy_observations_status_valid" CHECK ("pluggy_observations"."status" IN ('posted', 'pending', 'unknown')),
	CONSTRAINT "pluggy_observations_state_valid" CHECK ("pluggy_observations"."state" IN ('unmatched', 'possible_duplicate', 'divergence', 'missing_local', 'resolved'))
);
--> statement-breakpoint
CREATE TABLE "pluggy_review_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"observation_id" uuid NOT NULL,
	"observation_version" integer NOT NULL,
	"revision" integer NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"transaction_id" uuid,
	CONSTRAINT "pluggy_review_previews_action_valid" CHECK ("pluggy_review_previews"."action" IN ('link', 'reject', 'defer', 'create', 'correct', 'replace')),
	CONSTRAINT "pluggy_review_previews_hash_valid" CHECK ("pluggy_review_previews"."payload_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "pluggy_runs" (
	"user_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"scheduled_on" date,
	"revision" integer NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"lease_token" uuid NOT NULL,
	"lease_expires_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"retrieved" integer DEFAULT 0 NOT NULL,
	"pending" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pluggy_runs_user_request_unique" UNIQUE("user_id","request_id"),
	CONSTRAINT "pluggy_runs_status_valid" CHECK ("pluggy_runs"."status" IN ('in_progress', 'succeeded', 'partial', 'failed')),
	CONSTRAINT "pluggy_runs_counts_nonnegative" CHECK ("pluggy_runs"."retrieved" >= 0 AND "pluggy_runs"."pending" >= 0)
);
--> statement-breakpoint
CREATE TABLE "pluggy_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"encrypted_secret" text NOT NULL,
	"reconciliation_enabled" boolean DEFAULT false NOT NULL,
	"from_on" date,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "pluggy_settings_revision_positive" CHECK ("pluggy_settings"."revision" > 0),
	CONSTRAINT "pluggy_settings_secret_envelope" CHECK ("pluggy_settings"."encrypted_secret" ~ '^[1-9][0-9]{0,8}[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]{22}[.][A-Za-z0-9_-][A-Za-z0-9_-]+$' AND char_length("encrypted_secret") <= 6194)
);
--> statement-breakpoint
ALTER TABLE "pluggy_account_links" ADD CONSTRAINT "pluggy_account_links_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_account_links" ADD CONSTRAINT "pluggy_account_links_connection_fk" FOREIGN KEY ("user_id","connection_id") REFERENCES "pluggy_connections"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_connections" ADD CONSTRAINT "pluggy_connections_user_id_pluggy_settings_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "pluggy_settings"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_linked_transaction_id_transactions_id_fk" FOREIGN KEY ("linked_transaction_id") REFERENCES "transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_observations" ADD CONSTRAINT "pluggy_observations_connection_fk" FOREIGN KEY ("user_id","connection_id") REFERENCES "pluggy_connections"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_review_previews" ADD CONSTRAINT "pluggy_review_previews_transaction_id_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_review_previews" ADD CONSTRAINT "pluggy_review_previews_observation_fk" FOREIGN KEY ("user_id","observation_id") REFERENCES "pluggy_observations"("user_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_runs" ADD CONSTRAINT "pluggy_runs_user_id_pluggy_settings_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "pluggy_settings"("user_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pluggy_settings" ADD CONSTRAINT "pluggy_settings_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "auth_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pluggy_observations_queue" ON "pluggy_observations" USING btree ("user_id","state","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "pluggy_runs_user_day_unique" ON "pluggy_runs" USING btree ("user_id","scheduled_on");--> statement-breakpoint
CREATE INDEX "pluggy_runs_last_finished" ON "pluggy_runs" USING btree ("user_id","finished_at");