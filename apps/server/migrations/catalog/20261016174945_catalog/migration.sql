CREATE TABLE `availability` (
	`title_key` text NOT NULL,
	`country` text NOT NULL,
	`provider_id` integer NOT NULL,
	`provider_name` text NOT NULL,
	`logo_path` text,
	`type` text NOT NULL,
	`priority` integer NOT NULL,
	CONSTRAINT `availability_pk` PRIMARY KEY(`title_key`, `country`, `provider_id`, `type`)
);
--> statement-breakpoint
CREATE TABLE `episode_texts` (
	`episode_id` integer NOT NULL,
	`lang` text NOT NULL,
	`name` text,
	`overview` text,
	CONSTRAINT `episode_texts_pk` PRIMARY KEY(`episode_id`, `lang`)
);
--> statement-breakpoint
CREATE TABLE `episodes` (
	`id` integer PRIMARY KEY,
	`title_key` text NOT NULL,
	`season` integer NOT NULL,
	`number` integer NOT NULL,
	`air_date` text,
	`airstamp` integer,
	`runtime` integer,
	`runtime_source` text NOT NULL,
	`still_path` text
);
--> statement-breakpoint
CREATE TABLE `image_cache` (
	`path` text PRIMARY KEY,
	`bytes` integer NOT NULL,
	`last_used_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `seasons` (
	`title_key` text NOT NULL,
	`number` integer NOT NULL,
	`tmdb_id` integer,
	`name` text,
	`air_date` text,
	`episode_count` integer NOT NULL,
	`poster_path` text,
	CONSTRAINT `seasons_pk` PRIMARY KEY(`title_key`, `number`)
);
--> statement-breakpoint
CREATE TABLE `title_texts` (
	`title_key` text NOT NULL,
	`lang` text NOT NULL,
	`name` text,
	`overview` text,
	`tagline` text,
	CONSTRAINT `title_texts_pk` PRIMARY KEY(`title_key`, `lang`)
);
--> statement-breakpoint
CREATE TABLE `titles` (
	`key` text PRIMARY KEY,
	`kind` text NOT NULL,
	`tmdb_id` integer NOT NULL,
	`imdb_id` text,
	`tvdb_id` integer,
	`original_title` text NOT NULL,
	`original_language` text,
	`first_date` text,
	`last_air_date` text,
	`next_episode_air_date` text,
	`tmdb_status` text,
	`genre_ids` text NOT NULL,
	`runtime` integer,
	`poster_path` text,
	`backdrop_path` text,
	`collection_id` integer,
	`vote_average` real,
	`vote_count` integer,
	`season_count` integer,
	`cast` text NOT NULL,
	`fetched_at` integer NOT NULL,
	`refresh_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `episodes_title` ON `episodes` (`title_key`,`season`,`number`);--> statement-breakpoint
CREATE INDEX `image_cache_lru` ON `image_cache` (`last_used_at`);--> statement-breakpoint
CREATE INDEX `titles_refresh` ON `titles` (`refresh_at`);