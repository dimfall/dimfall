CREATE TABLE `media_index_access` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`seasons` text NOT NULL,
	CONSTRAINT `media_index_access_pk` PRIMARY KEY(`user_id`, `server_id`, `item_id`),
	CONSTRAINT `fk_media_index_access_server_id_user_id_media_links_server_id_user_id_fk` FOREIGN KEY (`server_id`,`user_id`) REFERENCES `media_links`(`server_id`,`user_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_media_index_access_server_id_item_id_media_index_items_server_id_item_id_fk` FOREIGN KEY (`server_id`,`item_id`) REFERENCES `media_index_items`(`server_id`,`item_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `media_index_items` (
	`server_id` text NOT NULL,
	`item_id` text NOT NULL,
	`kind` text NOT NULL,
	`ref` text NOT NULL,
	`lookup` text NOT NULL,
	`name` text NOT NULL,
	`year` integer,
	`title_key` text,
	`added_at` integer,
	`seen_at` integer NOT NULL,
	`matched_at` integer,
	`facts_at` integer,
	CONSTRAINT `media_index_items_pk` PRIMARY KEY(`server_id`, `item_id`),
	CONSTRAINT `fk_media_index_items_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `media_index_state` (
	`server_id` text NOT NULL,
	`user_id` text NOT NULL,
	`full_at` integer,
	`looked_at` integer NOT NULL,
	`newest` integer,
	`error` text,
	CONSTRAINT `media_index_state_pk` PRIMARY KEY(`server_id`, `user_id`),
	CONSTRAINT `fk_media_index_state_server_id_user_id_media_links_server_id_user_id_fk` FOREIGN KEY (`server_id`,`user_id`) REFERENCES `media_links`(`server_id`,`user_id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `media_index_access_item` ON `media_index_access` (`server_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `media_index_items_title` ON `media_index_items` (`title_key`);--> statement-breakpoint
CREATE INDEX `media_index_items_ref` ON `media_index_items` (`server_id`,`ref`);