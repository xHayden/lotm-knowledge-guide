CREATE TABLE "knowledge"."entity_presentation_builds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"boundary_chapter" integer NOT NULL,
	"source_state_hash" text NOT NULL,
	"compiler_fingerprint" text NOT NULL,
	"input_hash" text NOT NULL,
	"presentation_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_presentation_builds_boundary_positive" CHECK ("knowledge"."entity_presentation_builds"."boundary_chapter" > 0),
	CONSTRAINT "entity_presentation_builds_source_hash_nonempty" CHECK (length(trim("knowledge"."entity_presentation_builds"."source_state_hash")) > 0),
	CONSTRAINT "entity_presentation_builds_compiler_nonempty" CHECK (length(trim("knowledge"."entity_presentation_builds"."compiler_fingerprint")) > 0),
	CONSTRAINT "entity_presentation_builds_input_hash_nonempty" CHECK (length(trim("knowledge"."entity_presentation_builds"."input_hash")) > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentation_builds" ADD CONSTRAINT "entity_presentation_builds_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentation_builds" ADD CONSTRAINT "entity_presentation_builds_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_presentation_builds" ADD CONSTRAINT "entity_presentation_builds_presentation_id_entity_presentations_id_fk" FOREIGN KEY ("presentation_id") REFERENCES "knowledge"."entity_presentations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entity_presentation_builds_identity_idx" ON "knowledge"."entity_presentation_builds" USING btree ("entity_id","boundary_chapter","input_hash");--> statement-breakpoint
CREATE INDEX "entity_presentation_builds_lookup_idx" ON "knowledge"."entity_presentation_builds" USING btree ("entity_id","boundary_chapter" DESC NULLS LAST);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION knowledge.assert_entity_presentation_build()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  presentation_book_id uuid;
  presentation_entity_id uuid;
  presentation_chapter integer;
  presentation_state text;
BEGIN
  SELECT
    book_id,
    entity_id,
    visible_from_chapter,
    publication_state
  INTO
    presentation_book_id,
    presentation_entity_id,
    presentation_chapter,
    presentation_state
  FROM knowledge.entity_presentations
  WHERE id = NEW.presentation_id;

  IF presentation_book_id IS NULL
    OR presentation_book_id <> NEW.book_id
    OR presentation_entity_id <> NEW.entity_id
    OR presentation_chapter > NEW.boundary_chapter
    OR presentation_state <> 'published'
  THEN
    RAISE EXCEPTION 'ENTITY_PRESENTATION_BUILD_OUTPUT_INVALID';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER entity_presentation_build_output_guard
AFTER INSERT OR UPDATE ON knowledge.entity_presentation_builds
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION knowledge.assert_entity_presentation_build();
