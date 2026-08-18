CREATE TABLE "reader"."chapter_recaps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"chapter" integer NOT NULL,
	"body" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chapter_recaps_chapter_positive" CHECK ("reader"."chapter_recaps"."chapter" > 0),
	CONSTRAINT "chapter_recaps_body_nonempty" CHECK (length(trim("reader"."chapter_recaps"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "reader"."entity_digests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"as_of_chapter" integer NOT NULL,
	"status" text NOT NULL,
	"portrait" text NOT NULL,
	"model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_digests_chapter_positive" CHECK ("reader"."entity_digests"."as_of_chapter" > 0),
	CONSTRAINT "entity_digests_status_nonempty" CHECK (length(trim("reader"."entity_digests"."status")) > 0),
	CONSTRAINT "entity_digests_portrait_nonempty" CHECK (length(trim("reader"."entity_digests"."portrait")) > 0)
);
--> statement-breakpoint
ALTER TABLE "reader"."chapter_recaps" ADD CONSTRAINT "chapter_recaps_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader"."entity_digests" ADD CONSTRAINT "entity_digests_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader"."entity_digests" ADD CONSTRAINT "entity_digests_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "chapter_recaps_book_chapter_idx" ON "reader"."chapter_recaps" USING btree ("book_id","chapter");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_digests_entity_chapter_idx" ON "reader"."entity_digests" USING btree ("entity_id","as_of_chapter");--> statement-breakpoint
CREATE INDEX "entity_digests_book_idx" ON "reader"."entity_digests" USING btree ("book_id");