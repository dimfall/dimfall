CREATE TABLE `opinions` (
	`user_id` text NOT NULL,
	`target` text NOT NULL,
	`title_key` text NOT NULL,
	`season` integer,
	`episode_number` integer,
	`rating_halves` integer,
	`rating_at` integer,
	`reaction` text,
	`reaction_at` integer,
	`review_text` text,
	`review_spoilers` integer DEFAULT false NOT NULL,
	`review_visibility` text DEFAULT 'private' NOT NULL,
	`review_at` integer,
	`review_created_at` integer,
	`updated_at` integer NOT NULL,
	`seq` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `opinions_pk` PRIMARY KEY(`user_id`, `target`),
	CONSTRAINT `fk_opinions_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `opinions_user_title` ON `opinions` (`user_id`,`title_key`);--> statement-breakpoint
CREATE INDEX `opinions_user_seq` ON `opinions` (`user_id`,`seq`);