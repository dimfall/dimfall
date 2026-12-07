CREATE TABLE `comment_reports` (
	`id` text PRIMARY KEY,
	`comment_id` text NOT NULL,
	`reporter_id` text,
	`reason` text NOT NULL,
	`note` text,
	`created_at` integer NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`handled_at` integer,
	CONSTRAINT `fk_comment_reports_comment_id_comments_id_fk` FOREIGN KEY (`comment_id`) REFERENCES `comments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comment_reports_reporter_id_user_id_fk` FOREIGN KEY (`reporter_id`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `moderation_actions` (
	`id` text PRIMARY KEY,
	`at` integer NOT NULL,
	`actor_id` text,
	`action` text NOT NULL,
	`comment_id` text,
	`user_id` text,
	`reason` text,
	CONSTRAINT `fk_moderation_actions_actor_id_user_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `user`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_moderation_actions_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `comments` ADD `state` text DEFAULT 'visible' NOT NULL;--> statement-breakpoint
ALTER TABLE `comments` ADD `hidden_reason` text;--> statement-breakpoint
ALTER TABLE `comments` ADD `hidden_at` integer;--> statement-breakpoint
ALTER TABLE `comments` ADD `hidden_by` text;--> statement-breakpoint
CREATE UNIQUE INDEX `comment_reports_once` ON `comment_reports` (`comment_id`,`reporter_id`);--> statement-breakpoint
CREATE INDEX `comment_reports_status` ON `comment_reports` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `moderation_actions_at` ON `moderation_actions` (`at`);