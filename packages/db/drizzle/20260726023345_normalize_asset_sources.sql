CREATE TABLE "source"."asset_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"book_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"source_path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "source"."assets_book_path_idx";--> statement-breakpoint
ALTER TABLE "source"."asset_sources" ADD CONSTRAINT "asset_sources_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source"."asset_sources" ADD CONSTRAINT "asset_sources_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "source"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "asset_sources_book_path_idx" ON "source"."asset_sources" USING btree ("book_id","source_path");--> statement-breakpoint
CREATE INDEX "asset_sources_asset_idx" ON "source"."asset_sources" USING btree ("asset_id");--> statement-breakpoint
ALTER TABLE "source"."assets" DROP COLUMN "source_path";