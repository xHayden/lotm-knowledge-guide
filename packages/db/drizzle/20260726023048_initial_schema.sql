CREATE SCHEMA "knowledge";
--> statement-breakpoint
CREATE SCHEMA "source";
--> statement-breakpoint
CREATE TYPE "knowledge"."asset_visibility_state" AS ENUM('quarantined', 'candidate', 'published', 'rejected');--> statement-breakpoint
CREATE TYPE "source"."document_kind" AS ENUM('frontmatter', 'chapter', 'side_story', 'backmatter', 'unknown');--> statement-breakpoint
CREATE TYPE "knowledge"."entity_kind" AS ENUM('term', 'person', 'identity', 'place', 'organization', 'event', 'item', 'artifact', 'material', 'deity', 'mythical_figure', 'pathway', 'sequence', 'potion', 'ability', 'recipe', 'ingredient', 'ritual', 'requirement', 'species', 'creature', 'document', 'language', 'symbol', 'currency', 'measurement', 'other', 'unknown');--> statement-breakpoint
CREATE TYPE "knowledge"."epistemic_status" AS ENUM('observed', 'claimed', 'rumored', 'deduced', 'confirmed', 'disputed');--> statement-breakpoint
CREATE TYPE "knowledge"."importance" AS ENUM('context', 'notable', 'critical');--> statement-breakpoint
CREATE TYPE "knowledge"."ingestion_stage" AS ENUM('parse', 'extract', 'validate', 'snapshot', 'embed', 'image', 'publish');--> statement-breakpoint
CREATE TYPE "source"."parse_state" AS ENUM('pending', 'parsed', 'quarantined', 'failed');--> statement-breakpoint
CREATE TYPE "knowledge"."publication_state" AS ENUM('candidate', 'quarantined', 'published', 'rejected');--> statement-breakpoint
CREATE TYPE "knowledge"."run_state" AS ENUM('pending', 'running', 'succeeded', 'failed', 'quarantined');--> statement-breakpoint
CREATE TYPE "knowledge"."structured_detail_kind" AS ENUM('classification', 'definition', 'event_participant', 'event_cause', 'event_consequence', 'event_outcome', 'place_parent', 'place_origin', 'organization_membership', 'organization_role', 'ownership', 'possession', 'creation', 'use', 'transfer', 'destruction', 'title', 'domain', 'symbol', 'pathway_sequence', 'pathway_compatibility', 'recipe_ingredient', 'recipe_quantity', 'recipe_instruction', 'recipe_substitution', 'ritual_prerequisite', 'ritual_step', 'ritual_risk', 'ritual_result', 'ability_effect', 'ability_cost', 'ability_limit', 'ability_countermeasure', 'other');--> statement-breakpoint
CREATE TABLE "knowledge"."entities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"stable_key" uuid DEFAULT gen_random_uuid() NOT NULL,
	"internal_kind_hint" "knowledge"."entity_kind" DEFAULT 'unknown' NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entities_origin_positive" CHECK ("knowledge"."entities"."origin_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."entity_names" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"display_name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"slug" text NOT NULL,
	"name_kind" text DEFAULT 'name' NOT NULL,
	"is_preferred" boolean DEFAULT false NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_names_display_nonempty" CHECK (length(trim("knowledge"."entity_names"."display_name")) > 0),
	CONSTRAINT "entity_names_normalized_nonempty" CHECK (length(trim("knowledge"."entity_names"."normalized_name")) > 0),
	CONSTRAINT "entity_names_slug_nonempty" CHECK (length(trim("knowledge"."entity_names"."slug")) > 0),
	CONSTRAINT "entity_names_confidence_valid" CHECK ("knowledge"."entity_names"."confidence" between 0 and 1),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."entity_names"."visible_from_chapter" >= "knowledge"."entity_names"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."entity_names"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."entity_names"."visible_from_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."entity_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"summary" text NOT NULL,
	"key_points" text[] DEFAULT '{}'::text[] NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"model_version_id" uuid,
	"prompt_version_id" uuid,
	"input_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_snapshots_summary_nonempty" CHECK (length(trim("knowledge"."entity_snapshots"."summary")) > 0),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."entity_snapshots"."visible_from_chapter" >= "knowledge"."entity_snapshots"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."entity_snapshots"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."entity_snapshots"."visible_from_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."ingestion_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"document_id" uuid,
	"chapter" integer,
	"stage" "knowledge"."ingestion_stage" NOT NULL,
	"state" "knowledge"."run_state" DEFAULT 'pending' NOT NULL,
	"model_version_id" uuid,
	"prompt_version_id" uuid,
	"input_hash" text,
	"output_hash" text,
	"diagnostic_code" text,
	"candidate_count" integer DEFAULT 0 NOT NULL,
	"accepted_count" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_runs_chapter_positive" CHECK ("knowledge"."ingestion_runs"."chapter" is null or "knowledge"."ingestion_runs"."chapter" > 0),
	CONSTRAINT "ingestion_runs_candidate_count_nonnegative" CHECK ("knowledge"."ingestion_runs"."candidate_count" >= 0),
	CONSTRAINT "ingestion_runs_accepted_count_valid" CHECK ("knowledge"."ingestion_runs"."accepted_count" >= 0 and "knowledge"."ingestion_runs"."accepted_count" <= "knowledge"."ingestion_runs"."candidate_count")
);
--> statement-breakpoint
CREATE TABLE "knowledge"."model_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" text NOT NULL,
	"provider" text DEFAULT 'ollama' NOT NULL,
	"model_tag" text NOT NULL,
	"model_digest" text,
	"dimensions" integer,
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_versions_role_known" CHECK ("knowledge"."model_versions"."role" in ('extraction', 'validation', 'vision', 'embedding')),
	CONSTRAINT "model_versions_dimensions_positive" CHECK ("knowledge"."model_versions"."dimensions" is null or "knowledge"."model_versions"."dimensions" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"sequence_in_chapter" integer NOT NULL,
	"reader_text" text NOT NULL,
	"importance" "knowledge"."importance" DEFAULT 'context' NOT NULL,
	"epistemic_status" "knowledge"."epistemic_status" DEFAULT 'observed' NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"source_locator" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence_text" text,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "observations_sequence_nonnegative" CHECK ("knowledge"."observations"."sequence_in_chapter" >= 0),
	CONSTRAINT "observations_reader_text_nonempty" CHECK (length(trim("knowledge"."observations"."reader_text")) > 0),
	CONSTRAINT "observations_confidence_valid" CHECK ("knowledge"."observations"."confidence" between 0 and 1),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."observations"."visible_from_chapter" >= "knowledge"."observations"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."observations"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."observations"."visible_from_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."prompt_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" text NOT NULL,
	"version" text NOT NULL,
	"content_hash" text NOT NULL,
	"template" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_versions_role_known" CHECK ("knowledge"."prompt_versions"."role" in ('extraction', 'validation', 'snapshot', 'vision_caption'))
);
--> statement-breakpoint
CREATE TABLE "knowledge"."relationship_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"subject_entity_id" uuid NOT NULL,
	"object_entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"sequence_in_chapter" integer NOT NULL,
	"predicate" text NOT NULL,
	"reader_text" text,
	"importance" "knowledge"."importance" DEFAULT 'context' NOT NULL,
	"epistemic_status" "knowledge"."epistemic_status" DEFAULT 'observed' NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"source_locator" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence_text" text,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "relationships_sequence_nonnegative" CHECK ("knowledge"."relationship_observations"."sequence_in_chapter" >= 0),
	CONSTRAINT "relationships_predicate_nonempty" CHECK (length(trim("knowledge"."relationship_observations"."predicate")) > 0),
	CONSTRAINT "relationships_confidence_valid" CHECK ("knowledge"."relationship_observations"."confidence" between 0 and 1),
	CONSTRAINT "relationships_self_reference_explicit" CHECK ("knowledge"."relationship_observations"."subject_entity_id" <> "knowledge"."relationship_observations"."object_entity_id" or "knowledge"."relationship_observations"."predicate" in ('same_as', 'self_reference')),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."relationship_observations"."visible_from_chapter" >= "knowledge"."relationship_observations"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."relationship_observations"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."relationship_observations"."visible_from_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."structured_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"subject_entity_id" uuid NOT NULL,
	"related_entity_id" uuid,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"sequence_in_chapter" integer NOT NULL,
	"detail_kind" "knowledge"."structured_detail_kind" NOT NULL,
	"position" integer,
	"reader_text" text NOT NULL,
	"amount" text,
	"unit" text,
	"importance" "knowledge"."importance" DEFAULT 'context' NOT NULL,
	"epistemic_status" "knowledge"."epistemic_status" DEFAULT 'observed' NOT NULL,
	"confidence" real DEFAULT 1 NOT NULL,
	"source_locator" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence_text" text,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "structured_sequence_nonnegative" CHECK ("knowledge"."structured_observations"."sequence_in_chapter" >= 0),
	CONSTRAINT "structured_position_nonnegative" CHECK ("knowledge"."structured_observations"."position" is null or "knowledge"."structured_observations"."position" >= 0),
	CONSTRAINT "structured_reader_text_nonempty" CHECK (length(trim("knowledge"."structured_observations"."reader_text")) > 0),
	CONSTRAINT "structured_confidence_valid" CHECK ("knowledge"."structured_observations"."confidence" between 0 and 1),
	CONSTRAINT "visible_from_not_before_origin" CHECK ("knowledge"."structured_observations"."visible_from_chapter" >= "knowledge"."structured_observations"."origin_chapter"),
	CONSTRAINT "origin_chapter_positive" CHECK ("knowledge"."structured_observations"."origin_chapter" > 0),
	CONSTRAINT "visible_from_chapter_positive" CHECK ("knowledge"."structured_observations"."visible_from_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."asset_annotations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"source_document_id" uuid,
	"origin_chapter" integer,
	"visible_from_chapter" integer,
	"visibility_state" "knowledge"."asset_visibility_state" DEFAULT 'quarantined' NOT NULL,
	"literal_description" text,
	"context_caption" text,
	"source_credit" text,
	"model_version_id" uuid,
	"extraction_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_annotations_publish_requires_origin" CHECK (
        "knowledge"."asset_annotations"."visibility_state" in ('quarantined', 'rejected')
        or (
          "knowledge"."asset_annotations"."origin_chapter" is not null
          and "knowledge"."asset_annotations"."visible_from_chapter" is not null
          and "knowledge"."asset_annotations"."visible_from_chapter" >= "knowledge"."asset_annotations"."origin_chapter"
          and length(trim(coalesce("knowledge"."asset_annotations"."context_caption", ''))) > 0
        )
      )
);
--> statement-breakpoint
CREATE TABLE "knowledge"."asset_entities" (
	"annotation_id" uuid NOT NULL,
	"entity_id" uuid NOT NULL,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_entities_visibility_not_before_origin" CHECK ("knowledge"."asset_entities"."visible_from_chapter" >= "knowledge"."asset_entities"."origin_chapter"),
	CONSTRAINT "asset_entities_origin_positive" CHECK ("knowledge"."asset_entities"."origin_chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge"."search_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"entity_id" uuid,
	"asset_annotation_id" uuid,
	"source_document_id" uuid NOT NULL,
	"origin_chapter" integer NOT NULL,
	"visible_from_chapter" integer NOT NULL,
	"document_kind" text NOT NULL,
	"title" text NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"content_hash" text NOT NULL,
	"embedding_model_version_id" uuid,
	"embedding" vector(1024),
	"fts" "tsvector" GENERATED ALWAYS AS (
        setweight(to_tsvector('english', coalesce("title", '')), 'A')
        || setweight(to_tsvector('english', coalesce("body", '')), 'B')
      ) STORED,
	"publication_state" "knowledge"."publication_state" DEFAULT 'candidate' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "search_documents_kind_known" CHECK ("knowledge"."search_documents"."document_kind" in ('entity_name', 'observation', 'relationship', 'structured_detail', 'snapshot', 'image_caption')),
	CONSTRAINT "search_documents_visibility_not_before_origin" CHECK ("knowledge"."search_documents"."visible_from_chapter" >= "knowledge"."search_documents"."origin_chapter"),
	CONSTRAINT "search_documents_origin_positive" CHECK ("knowledge"."search_documents"."origin_chapter" > 0),
	CONSTRAINT "search_documents_title_nonempty" CHECK (length(trim("knowledge"."search_documents"."title")) > 0)
);
--> statement-breakpoint
CREATE TABLE "source"."asset_placements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"dom_order" integer NOT NULL,
	"source_locator" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"nearby_text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_placements_order_nonnegative" CHECK ("source"."asset_placements"."dom_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "source"."assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"source_path" text NOT NULL,
	"content_hash" text NOT NULL,
	"media_type" text NOT NULL,
	"byte_length" bigint NOT NULL,
	"width" integer,
	"height" integer,
	"storage_object_path" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assets_byte_length_nonnegative" CHECK ("source"."assets"."byte_length" >= 0),
	CONSTRAINT "assets_width_positive" CHECK ("source"."assets"."width" is null or "source"."assets"."width" > 0),
	CONSTRAINT "assets_height_positive" CHECK ("source"."assets"."height" is null or "source"."assets"."height" > 0)
);
--> statement-breakpoint
CREATE TABLE "source"."books" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"author" text,
	"language" text DEFAULT 'en' NOT NULL,
	"edition" text,
	"source_hash" text,
	"expected_chapters" integer,
	"parsed_through_chapter" integer DEFAULT 0 NOT NULL,
	"published_through_chapter" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "books_expected_chapters_positive" CHECK ("source"."books"."expected_chapters" is null or "source"."books"."expected_chapters" > 0),
	CONSTRAINT "books_parsed_through_nonnegative" CHECK ("source"."books"."parsed_through_chapter" >= 0),
	CONSTRAINT "books_published_through_nonnegative" CHECK ("source"."books"."published_through_chapter" >= 0),
	CONSTRAINT "books_publication_not_ahead_of_parse" CHECK ("source"."books"."published_through_chapter" <= "source"."books"."parsed_through_chapter")
);
--> statement-breakpoint
CREATE TABLE "source"."documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"spine_index" integer NOT NULL,
	"source_path" text NOT NULL,
	"kind" "source"."document_kind" DEFAULT 'unknown' NOT NULL,
	"canonical_chapter" integer,
	"title" text,
	"normalized_text" text,
	"content_hash" text NOT NULL,
	"parse_state" "source"."parse_state" DEFAULT 'pending' NOT NULL,
	"diagnostic_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_spine_nonnegative" CHECK ("source"."documents"."spine_index" >= 0),
	CONSTRAINT "documents_chapter_positive" CHECK ("source"."documents"."canonical_chapter" is null or "source"."documents"."canonical_chapter" > 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge"."entities" ADD CONSTRAINT "entities_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entities" ADD CONSTRAINT "entities_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_names" ADD CONSTRAINT "entity_names_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."entity_snapshots" ADD CONSTRAINT "entity_snapshots_prompt_version_id_prompt_versions_id_fk" FOREIGN KEY ("prompt_version_id") REFERENCES "knowledge"."prompt_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."ingestion_runs" ADD CONSTRAINT "ingestion_runs_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."ingestion_runs" ADD CONSTRAINT "ingestion_runs_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "source"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."ingestion_runs" ADD CONSTRAINT "ingestion_runs_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."ingestion_runs" ADD CONSTRAINT "ingestion_runs_prompt_version_id_prompt_versions_id_fk" FOREIGN KEY ("prompt_version_id") REFERENCES "knowledge"."prompt_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD CONSTRAINT "observations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD CONSTRAINT "observations_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD CONSTRAINT "observations_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."observations" ADD CONSTRAINT "observations_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_subject_entity_id_entities_id_fk" FOREIGN KEY ("subject_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_object_entity_id_entities_id_fk" FOREIGN KEY ("object_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."relationship_observations" ADD CONSTRAINT "relationship_observations_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_subject_entity_id_entities_id_fk" FOREIGN KEY ("subject_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_related_entity_id_entities_id_fk" FOREIGN KEY ("related_entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."structured_observations" ADD CONSTRAINT "structured_observations_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "source"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_model_version_id_model_versions_id_fk" FOREIGN KEY ("model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_annotations" ADD CONSTRAINT "asset_annotations_extraction_run_id_ingestion_runs_id_fk" FOREIGN KEY ("extraction_run_id") REFERENCES "knowledge"."ingestion_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_entities" ADD CONSTRAINT "asset_entities_annotation_id_asset_annotations_id_fk" FOREIGN KEY ("annotation_id") REFERENCES "knowledge"."asset_annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_entities" ADD CONSTRAINT "asset_entities_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."asset_entities" ADD CONSTRAINT "asset_entities_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_entity_id_entities_id_fk" FOREIGN KEY ("entity_id") REFERENCES "knowledge"."entities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_asset_annotation_id_asset_annotations_id_fk" FOREIGN KEY ("asset_annotation_id") REFERENCES "knowledge"."asset_annotations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "source"."documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge"."search_documents" ADD CONSTRAINT "search_documents_embedding_model_version_id_model_versions_id_fk" FOREIGN KEY ("embedding_model_version_id") REFERENCES "knowledge"."model_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."asset_placements" ADD CONSTRAINT "asset_placements_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "source"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."asset_placements" ADD CONSTRAINT "asset_placements_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "source"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."assets" ADD CONSTRAINT "assets_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."documents" ADD CONSTRAINT "documents_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "entities_book_stable_key_idx" ON "knowledge"."entities" USING btree ("book_id","stable_key");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_names_book_slug_idx" ON "knowledge"."entity_names" USING btree ("book_id","slug");--> statement-breakpoint
CREATE INDEX "entity_names_entity_chapter_idx" ON "knowledge"."entity_names" USING btree ("entity_id","visible_from_chapter");--> statement-breakpoint
CREATE UNIQUE INDEX "entity_snapshots_identity_idx" ON "knowledge"."entity_snapshots" USING btree ("entity_id","visible_from_chapter","input_hash");--> statement-breakpoint
CREATE INDEX "entity_snapshots_lookup_idx" ON "knowledge"."entity_snapshots" USING btree ("entity_id","visible_from_chapter" DESC NULLS LAST) WHERE "knowledge"."entity_snapshots"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "ingestion_runs_chapter_stage_idx" ON "knowledge"."ingestion_runs" USING btree ("book_id","chapter","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "model_versions_identity_idx" ON "knowledge"."model_versions" USING btree ("role","provider","model_tag",coalesce("model_digest", ''));--> statement-breakpoint
CREATE INDEX "observations_entity_chapter_idx" ON "knowledge"."observations" USING btree ("entity_id","visible_from_chapter","sequence_in_chapter") WHERE "knowledge"."observations"."publication_state" = 'published';--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_versions_role_version_idx" ON "knowledge"."prompt_versions" USING btree ("role","version");--> statement-breakpoint
CREATE INDEX "relationships_subject_chapter_idx" ON "knowledge"."relationship_observations" USING btree ("subject_entity_id","visible_from_chapter") WHERE "knowledge"."relationship_observations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "relationships_object_chapter_idx" ON "knowledge"."relationship_observations" USING btree ("object_entity_id","visible_from_chapter") WHERE "knowledge"."relationship_observations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "structured_subject_kind_chapter_idx" ON "knowledge"."structured_observations" USING btree ("subject_entity_id","detail_kind","visible_from_chapter") WHERE "knowledge"."structured_observations"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "asset_annotations_book_visibility_idx" ON "knowledge"."asset_annotations" USING btree ("book_id","visible_from_chapter","visibility_state");--> statement-breakpoint
CREATE UNIQUE INDEX "asset_entities_identity_idx" ON "knowledge"."asset_entities" USING btree ("annotation_id","entity_id","visible_from_chapter");--> statement-breakpoint
CREATE UNIQUE INDEX "search_documents_identity_idx" ON "knowledge"."search_documents" USING btree ("document_kind","content_hash","visible_from_chapter");--> statement-breakpoint
CREATE INDEX "search_documents_fts_idx" ON "knowledge"."search_documents" USING gin ("fts") WHERE "knowledge"."search_documents"."publication_state" = 'published';--> statement-breakpoint
CREATE INDEX "search_documents_embedding_idx" ON "knowledge"."search_documents" USING hnsw ("embedding" vector_cosine_ops) WHERE "knowledge"."search_documents"."publication_state" = 'published' and "knowledge"."search_documents"."embedding" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_placements_unique_idx" ON "source"."asset_placements" USING btree ("asset_id","document_id","dom_order");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_book_path_idx" ON "source"."assets" USING btree ("book_id","source_path");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_book_hash_idx" ON "source"."assets" USING btree ("book_id","content_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "books_slug_idx" ON "source"."books" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_book_spine_idx" ON "source"."documents" USING btree ("book_id","spine_index");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_book_path_idx" ON "source"."documents" USING btree ("book_id","source_path");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_canonical_chapter_idx" ON "source"."documents" USING btree ("book_id","canonical_chapter") WHERE "source"."documents"."canonical_chapter" is not null and "source"."documents"."kind" = 'chapter';--> statement-breakpoint
CREATE INDEX "documents_parse_state_idx" ON "source"."documents" USING btree ("book_id","parse_state");