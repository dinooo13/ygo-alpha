CREATE TABLE `card_price_update` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	`status` text NOT NULL,
	`price_date` text,
	`single_count` integer,
	`priced_count` integer,
	`sealed_count` integer,
	`error` text
);
--> statement-breakpoint
CREATE TABLE `cardmarket_candidate` (
	`card_id` integer NOT NULL,
	`set_code` text NOT NULL,
	`rarity` text NOT NULL,
	`product_id` integer NOT NULL,
	PRIMARY KEY(`card_id`, `set_code`, `rarity`, `product_id`),
	FOREIGN KEY (`card_id`) REFERENCES `catalog_card`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `cardmarket_price` (
	`product_id` integer PRIMARY KEY NOT NULL,
	`trend_cents` integer NOT NULL
);
