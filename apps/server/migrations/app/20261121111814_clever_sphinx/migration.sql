ALTER TABLE `opinions` ADD `character_id` integer;--> statement-breakpoint
ALTER TABLE `opinions` ADD `character_at` integer;--> statement-breakpoint
CREATE INDEX `opinions_target_character` ON `opinions` (`target`,`character_id`);