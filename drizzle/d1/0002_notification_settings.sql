CREATE TABLE `notification_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`notification_enabled` integer DEFAULT false NOT NULL,
	`notification_channel` text,
	`channel_params` text,
	`notification_locale` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`last_error_code` text,
	`last_error_at` integer,
	CONSTRAINT "notification_settings_id_check" CHECK(id = 1),
	CONSTRAINT "notification_settings_enabled_check" CHECK(notification_enabled IN (0, 1))
);--> statement-breakpoint
INSERT INTO notification_settings (id) VALUES (1);
