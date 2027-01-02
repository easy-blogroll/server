CREATE TABLE `notification_settings` (
	`id` smallint NOT NULL,
	`notification_enabled` boolean NOT NULL DEFAULT false,
	`notification_channel` varchar(64) COLLATE utf8mb4_0900_bin,
	`channel_params` text,
	`notification_locale` varchar(16) COLLATE utf8mb4_0900_bin,
	`revision` int NOT NULL DEFAULT 0,
	`last_error_code` varchar(64) COLLATE utf8mb4_0900_bin,
	`last_error_at` datetime(6),
	CONSTRAINT `notification_settings_id` PRIMARY KEY(`id`),
	CONSTRAINT `notification_settings_id_check` CHECK(id = 1),
	CONSTRAINT `notification_settings_notification_enabled_check` CHECK(`notification_enabled` IN (TRUE, FALSE))
);--> statement-breakpoint
INSERT INTO notification_settings (id) VALUES (1);
