ALTER TABLE "reader"."chapter_recaps" ADD COLUMN "mentions" jsonb;--> statement-breakpoint
ALTER TABLE "reader"."entity_digests" ADD COLUMN "input_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "reader"."entity_digests" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;