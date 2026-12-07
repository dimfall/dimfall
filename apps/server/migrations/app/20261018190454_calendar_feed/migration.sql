CREATE TABLE `calendar_feeds` (
	`user_id` text PRIMARY KEY,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_calendar_feeds_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX `calendar_feeds_token` ON `calendar_feeds` (`token_hash`);