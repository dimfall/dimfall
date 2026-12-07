CREATE TABLE `list_items` (
	`list_id` text NOT NULL,
	`title_key` text NOT NULL,
	`position` integer NOT NULL,
	`added_at` integer NOT NULL,
	CONSTRAINT `list_items_pk` PRIMARY KEY(`list_id`, `title_key`),
	CONSTRAINT `fk_list_items_list_id_lists_id_fk` FOREIGN KEY (`list_id`) REFERENCES `lists`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `lists` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_lists_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `list_items_order` ON `list_items` (`list_id`,`position`);--> statement-breakpoint
CREATE INDEX `lists_user` ON `lists` (`user_id`,`updated_at`);