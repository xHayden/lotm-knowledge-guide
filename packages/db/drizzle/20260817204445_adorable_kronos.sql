CREATE TABLE "reader"."accounts" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"email" text,
	"chapter" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounts_chapter_positive" CHECK ("reader"."accounts"."chapter" is null or "reader"."accounts"."chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "reader"."chat_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chat_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"sources" jsonb,
	"follow_ups" jsonb,
	"steps" jsonb,
	"chapter" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_messages_role_known" CHECK ("reader"."chat_messages"."role" in ('user', 'assistant')),
	CONSTRAINT "chat_messages_chapter_positive" CHECK ("reader"."chat_messages"."chapter" > 0)
);
--> statement-breakpoint
CREATE TABLE "reader"."chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"title" text NOT NULL,
	"chapter" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chats_title_nonempty" CHECK (length(trim("reader"."chats"."title")) > 0),
	CONSTRAINT "chats_chapter_positive" CHECK ("reader"."chats"."chapter" > 0)
);
--> statement-breakpoint
ALTER TABLE "reader"."chat_messages" ADD CONSTRAINT "chat_messages_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "reader"."chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader"."chats" ADD CONSTRAINT "chats_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "source"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_chat_idx" ON "reader"."chat_messages" USING btree ("chat_id","created_at");--> statement-breakpoint
CREATE INDEX "chats_account_idx" ON "reader"."chats" USING btree ("account_id","updated_at");