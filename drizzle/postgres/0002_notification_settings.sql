CREATE TABLE "notification_settings" (
	"id" smallint PRIMARY KEY NOT NULL,
	"notification_enabled" boolean DEFAULT false NOT NULL,
	"notification_channel" varchar(64) COLLATE "C",
	"channel_params" text,
	"notification_locale" varchar(16) COLLATE "C",
	"revision" integer DEFAULT 0 NOT NULL,
	"last_error_code" varchar(64) COLLATE "C",
	"last_error_at" timestamp with time zone,
	CONSTRAINT "notification_settings_id_check" CHECK (id = 1)
);--> statement-breakpoint
INSERT INTO notification_settings (id) VALUES (1);
