CREATE TABLE IF NOT EXISTS `admin_credential_state` (
	`admin_id` smallint NOT NULL,
	`marker` varbinary(32) NOT NULL,
	CONSTRAINT `admin_credential_state_admin_id` PRIMARY KEY(`admin_id`),
	CONSTRAINT `admin_credential_marker_check` CHECK(octet_length(`marker`) = 32),
	CONSTRAINT `admin_credential_state_admin_id_admins_id_fk` FOREIGN KEY (`admin_id`) REFERENCES `admins`(`id`) ON DELETE cascade ON UPDATE no action
);
