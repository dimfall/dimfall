CREATE TABLE `jellyfin_events` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`id` text NOT NULL,
	`type` text NOT NULL,
	`item_id` text NOT NULL,
	`at` integer NOT NULL,
	`started_at` integer,
	`counted` integer DEFAULT false NOT NULL,
	`lifted` integer DEFAULT false NOT NULL,
	`item` text NOT NULL,
	`handled_at` integer,
	`viewings` text,
	CONSTRAINT `jellyfin_events_pk` PRIMARY KEY(`server_id`, `id`),
	CONSTRAINT `fk_jellyfin_events_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_jellyfin_events_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `jellyfin_plugins` (
	`server_id` text PRIMARY KEY,
	`key_hash` text NOT NULL,
	`plugin_version` text NOT NULL,
	`server_version` text,
	`paired_at` integer NOT NULL,
	`status_at` integer,
	`last_event_at` integer,
	`waiting` integer DEFAULT 0 NOT NULL,
	`playing` text DEFAULT '[]' NOT NULL,
	`clock_skew_ms` integer,
	CONSTRAINT `fk_jellyfin_plugins_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `media_item_state` ADD `written_at` integer;--> statement-breakpoint
ALTER TABLE `media_item_state` ADD `written_played` integer;--> statement-breakpoint
CREATE INDEX `jellyfin_events_item` ON `jellyfin_events` (`server_id`,`user_id`,`item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `jellyfin_plugins_key` ON `jellyfin_plugins` (`key_hash`);