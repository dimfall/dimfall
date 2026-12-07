CREATE TABLE `media_matches` (
	`server_id` text NOT NULL,
	`ref` text NOT NULL,
	`title_key` text NOT NULL,
	`chosen_at` integer NOT NULL,
	CONSTRAINT `media_matches_pk` PRIMARY KEY(`server_id`, `ref`),
	CONSTRAINT `fk_media_matches_server_id_media_servers_id_fk` FOREIGN KEY (`server_id`) REFERENCES `media_servers`(`id`) ON DELETE CASCADE
);
