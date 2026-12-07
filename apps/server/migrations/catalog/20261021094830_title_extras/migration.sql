ALTER TABLE `titles` ADD `extras` text;
--> statement-breakpoint
-- Fetch every title again soon (200 an hour, by the refresh job), so facts and trailers fill in.
UPDATE `titles` SET `refresh_at` = 0;
