ALTER TABLE `media_index_state` ADD `empty_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `media_index_state` ADD `empty_since` integer;--> statement-breakpoint
ALTER TABLE `media_index_state` ADD `empty_at` integer;