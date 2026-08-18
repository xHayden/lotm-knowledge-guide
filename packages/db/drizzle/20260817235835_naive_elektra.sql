CREATE TABLE "reader"."admin_emails" (
	"email" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader"."corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"book_slug" text NOT NULL,
	"artifact_slug" text,
	"entity_id" uuid,
	"chapter" integer NOT NULL,
	"body" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolution" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corrections_body_nonempty" CHECK (length(trim("reader"."corrections"."body")) > 0),
	CONSTRAINT "corrections_status_known" CHECK ("reader"."corrections"."status" in ('open', 'accepted', 'declined')),
	CONSTRAINT "corrections_chapter_positive" CHECK ("reader"."corrections"."chapter" > 0)
);
--> statement-breakpoint
CREATE INDEX "corrections_status_idx" ON "reader"."corrections" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "corrections_account_idx" ON "reader"."corrections" USING btree ("account_id","created_at");