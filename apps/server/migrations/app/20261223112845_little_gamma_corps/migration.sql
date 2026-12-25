CREATE TABLE `server_titles` (
	`user_id` text NOT NULL,
	`title_key` text NOT NULL,
	`arrived_at` integer,
	`told_at` integer,
	CONSTRAINT `server_titles_pk` PRIMARY KEY(`user_id`, `title_key`),
	CONSTRAINT `fk_server_titles_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `media_index_access` ADD `arrived_at` integer;--> statement-breakpoint
ALTER TABLE `media_servers` ADD `open_url` text;--> statement-breakpoint
CREATE INDEX `server_titles_arrived` ON `server_titles` (`user_id`,`arrived_at`);