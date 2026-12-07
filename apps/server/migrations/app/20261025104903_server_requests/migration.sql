CREATE TABLE `server_requests` (
	`user_id` text NOT NULL,
	`title_key` text NOT NULL,
	`requested_at` integer NOT NULL,
	`notified_at` integer,
	CONSTRAINT `server_requests_pk` PRIMARY KEY(`user_id`, `title_key`),
	CONSTRAINT `fk_server_requests_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `server_requests_waiting` ON `server_requests` (`notified_at`);