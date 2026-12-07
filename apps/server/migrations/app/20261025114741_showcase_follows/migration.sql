CREATE TABLE `followed_people` (
	`user_id` text NOT NULL,
	`person_id` integer NOT NULL,
	`name` text NOT NULL,
	`profile_path` text,
	`known` text DEFAULT '[]' NOT NULL,
	`followed_at` integer NOT NULL,
	`checked_at` integer,
	CONSTRAINT `followed_people_pk` PRIMARY KEY(`user_id`, `person_id`),
	CONSTRAINT `fk_followed_people_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `user_preferences` ADD `showcase` text DEFAULT '{"movies":[],"series":[]}' NOT NULL;--> statement-breakpoint
CREATE INDEX `followed_people_person` ON `followed_people` (`person_id`);