CREATE TABLE `job_runs` (
	`name` text PRIMARY KEY NOT NULL,
	`last_date` text NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `notified` (
	`item_id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL
);
