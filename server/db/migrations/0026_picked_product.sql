-- #229 (ADR 0044): an owned stack records the Cardmarket product the user picked
-- for its copies, part of the stack's identity. Existing rows keep NULL ("not
-- picked"). No foreign key on purpose: a price update can drop a candidate.
-- The candidates get what tells them apart with the next price update.
ALTER TABLE `cardmarket_candidate` ADD `added_on` text;--> statement-breakpoint
ALTER TABLE `cardmarket_candidate` ADD `anniversary` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `owned_card` ADD `cardmarket_product_id` integer;