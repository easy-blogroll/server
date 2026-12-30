CREATE TABLE `admin_credential_state` (
	`admin_id` integer PRIMARY KEY NOT NULL,
	`marker` blob NOT NULL,
	FOREIGN KEY (`admin_id`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "admin_credential_marker_check" CHECK(typeof("admin_credential_state"."marker") = 'blob' AND length("admin_credential_state"."marker") = 32)
);
