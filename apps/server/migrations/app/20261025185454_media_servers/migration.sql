CREATE TABLE `media_item_state` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`play_count` integer NOT NULL,
	`last_played_at` integer,
	CONSTRAINT `media_item_state_pk` PRIMARY KEY(`server_id`, `user_id`, `item_id`),
	CONSTRAINT `fk_media_item_state_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_item_state_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `media_links` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`remote_user_id` text NOT NULL,
	`remote_name` text NOT NULL,
	`cursor` integer,
	`imported_at` integer,
	`created_at` integer NOT NULL,
	CONSTRAINT `media_links_pk` PRIMARY KEY(`server_id`, `user_id`),
	CONSTRAINT `fk_media_links_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_links_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `media_servers` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`url` text NOT NULL,
	`sealed` text NOT NULL,
	`name` text NOT NULL,
	`version` text,
	`last_ok_at` integer,
	`last_error` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `media_unmatched` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`label` text NOT NULL,
	`raw` text NOT NULL,
	`reason` text NOT NULL,
	`seen_at` integer NOT NULL,
	`ignored_at` integer,
	CONSTRAINT `media_unmatched_pk` PRIMARY KEY(`server_id`, `user_id`, `item_id`),
	CONSTRAINT `fk_media_unmatched_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_unmatched_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_links_remote` ON `media_links` (`server_id`,`remote_user_id`);