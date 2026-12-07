CREATE TABLE `public_links` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`target` text DEFAULT '' NOT NULL,
	`title_key` text,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT `fk_public_links_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `public_links_owner` ON `public_links` (`user_id`,`kind`,`target`);