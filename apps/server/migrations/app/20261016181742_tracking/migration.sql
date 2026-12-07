CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY,
	`spoiler_shield` integer DEFAULT true NOT NULL,
	`country` text,
	`timezone` text,
	`stopped_after_months` integer DEFAULT 6 NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_user_preferences_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `user_titles` (
	`user_id` text NOT NULL,
	`title_key` text NOT NULL,
	`kind` text NOT NULL,
	`manual_status` text,
	`manual_status_at` integer,
	`include_specials` integer DEFAULT false NOT NULL,
	`added_at` integer NOT NULL,
	`status` text,
	`watched_count` integer DEFAULT 0 NOT NULL,
	`aired_count` integer DEFAULT 0 NOT NULL,
	`total_count` integer DEFAULT 0 NOT NULL,
	`next_episode_id` integer,
	`viewing_count` integer DEFAULT 0 NOT NULL,
	`last_viewing_at` integer,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `user_titles_pk` PRIMARY KEY(`user_id`, `title_key`),
	CONSTRAINT `fk_user_titles_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `watch_events` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`item_id` text NOT NULL,
	`title_key` text NOT NULL,
	`episode_id` integer,
	`season` integer,
	`episode_number` integer,
	`watched_at` integer,
	`precision` text NOT NULL,
	`source` text NOT NULL,
	`source_ref` text,
	`runtime_minutes` integer NOT NULL,
	`together_group` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_watch_events_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `user_titles_user_updated` ON `user_titles` (`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `watch_events_user_title` ON `watch_events` (`user_id`,`title_key`);--> statement-breakpoint
CREATE INDEX `watch_events_user_updated` ON `watch_events` (`user_id`,`updated_at`);