CREATE SCHEMA "reader";
--> statement-breakpoint
CREATE TABLE "reader"."artifact_slugs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"entity_name_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "artifact_slugs_slug_nonempty" CHECK (length(trim("reader"."artifact_slugs"."slug")) > 0),
	CONSTRAINT "artifact_slugs_slug_shape" CHECK ("reader"."artifact_slugs"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$')
);
--> statement-breakpoint
ALTER TABLE "reader"."artifact_slugs" ADD CONSTRAINT "artifact_slugs_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader"."artifact_slugs" ADD CONSTRAINT "artifact_slugs_entity_name_id_entity_names_id_fk" FOREIGN KEY ("entity_name_id") REFERENCES "knowledge"."entity_names"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_slugs_book_slug_idx" ON "reader"."artifact_slugs" USING btree ("book_id","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_slugs_designation_idx" ON "reader"."artifact_slugs" USING btree ("entity_name_id");--> statement-breakpoint
CREATE INDEX "artifact_slugs_book_idx" ON "reader"."artifact_slugs" USING btree ("book_id");