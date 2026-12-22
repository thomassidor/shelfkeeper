-- Nothing reads the photos' path (the file is found by the id), so the app no longer has the column.
-- It is made again, empty by default, rather than only dropped: version 0.11.0 and older name it
-- when they read and save photos, and would fail on every list after going back to them.
ALTER TABLE `photos` DROP COLUMN `path`;--> statement-breakpoint
ALTER TABLE `photos` ADD `path` text DEFAULT '' NOT NULL;
