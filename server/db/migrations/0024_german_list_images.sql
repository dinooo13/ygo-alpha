-- #227 (ADR 0042): which German list image we have drawn for an artwork.
-- NULL = none, so the lists keep YGOPRODeck's scan.
ALTER TABLE `catalog_card_image` ADD `german_image_key` text;
