CREATE TABLE `friend_invites` (
	`token_hash` text PRIMARY KEY,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	CONSTRAINT `fk_friend_invites_created_by_user_id_fk` FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `friendships` (
	`user_a` text NOT NULL,
	`user_b` text NOT NULL,
	`requested_by` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`accepted_at` integer,
	CONSTRAINT `friendships_pk` PRIMARY KEY(`user_a`, `user_b`),
	CONSTRAINT `fk_friendships_user_a_user_id_fk` FOREIGN KEY (`user_a`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_friendships_user_b_user_id_fk` FOREIGN KEY (`user_b`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `list_members` (
	`list_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`added_at` integer NOT NULL,
	CONSTRAINT `list_members_pk` PRIMARY KEY(`list_id`, `user_id`),
	CONSTRAINT `fk_list_members_list_id_lists_id_fk` FOREIGN KEY (`list_id`) REFERENCES `lists`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_list_members_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `together_requests` (
	`id` text PRIMARY KEY,
	`from_user` text NOT NULL,
	`to_user` text NOT NULL,
	`source_event_id` text NOT NULL,
	`title_key` text NOT NULL,
	`episode_id` integer,
	`watched_at` integer,
	`precision` text NOT NULL,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`answered_at` integer,
	CONSTRAINT `fk_together_requests_from_user_user_id_fk` FOREIGN KEY (`from_user`) REFERENCES `user`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_together_requests_to_user_user_id_fk` FOREIGN KEY (`to_user`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `findable_by_email` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `friendships_b` ON `friendships` (`user_b`);--> statement-breakpoint
CREATE INDEX `list_members_user` ON `list_members` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `together_once` ON `together_requests` (`source_event_id`,`to_user`);--> statement-breakpoint
CREATE INDEX `together_to` ON `together_requests` (`to_user`,`status`);