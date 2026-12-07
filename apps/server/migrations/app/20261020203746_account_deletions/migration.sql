CREATE TABLE `account_deletions` (
	`user_id` text PRIMARY KEY,
	`requested_at` integer NOT NULL,
	`due_at` integer NOT NULL,
	CONSTRAINT `fk_account_deletions_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `account_deletions_due` ON `account_deletions` (`due_at`);