CREATE TABLE `external_ratings` (
	`title_key` text PRIMARY KEY,
	`ratings` text,
	`fetched_at` integer,
	`refresh_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `external_ratings_refresh` ON `external_ratings` (`refresh_at`);