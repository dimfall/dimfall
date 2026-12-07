CREATE TABLE `new_episode_dismissals` (
	`user_id` text NOT NULL,
	`episode_id` integer NOT NULL,
	`dismissed_at` integer NOT NULL,
	CONSTRAINT `new_episode_dismissals_pk` PRIMARY KEY(`user_id`, `episode_id`),
	CONSTRAINT `fk_new_episode_dismissals_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `last_seen_new_at` integer;