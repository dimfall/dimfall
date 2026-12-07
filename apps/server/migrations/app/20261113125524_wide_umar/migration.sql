CREATE TABLE `comments` (
	`id` text PRIMARY KEY,
	`user_id` text,
	`title_key` text NOT NULL,
	`target` text NOT NULL,
	`parent_id` text,
	`text` text NOT NULL,
	`contains_spoilers` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`removed_at` integer,
	CONSTRAINT `fk_comments_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `comments_target` ON `comments` (`target`);--> statement-breakpoint
CREATE INDEX `comments_user` ON `comments` (`user_id`);