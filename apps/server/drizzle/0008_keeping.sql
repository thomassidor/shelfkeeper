CREATE TABLE `keeping` (
	`key` text PRIMARY KEY NOT NULL,
	`good_days` integer,
	`limit_days` integer,
	`why` text,
	`look` text,
	`smell` text,
	`taste` text,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
