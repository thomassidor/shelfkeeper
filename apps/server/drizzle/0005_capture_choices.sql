ALTER TABLE `items` ADD `capture_id` text;--> statement-breakpoint
ALTER TABLE `items` ADD `quantity_given` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `items` ADD `product_known` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `items_capture` ON `items` (`capture_id`);