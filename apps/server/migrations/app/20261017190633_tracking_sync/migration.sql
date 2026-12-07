CREATE TABLE `event_tombstones` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`deleted_at` integer NOT NULL,
	CONSTRAINT `fk_event_tombstones_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `sync_counter` (
	`id` integer PRIMARY KEY,
	`value` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_titles` ADD `seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `watch_events` ADD `runtime_estimated` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `watch_events` ADD `seq` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `user_titles_user_seq` ON `user_titles` (`user_id`,`seq`);--> statement-breakpoint
CREATE INDEX `watch_events_user_seq` ON `watch_events` (`user_id`,`seq`);