-- ADR 0036: physical and virtual decks (#184). A physical deck holds on to
-- its copies, so other physical decks see fewer free copies of a card; a
-- virtual deck ignores the inventory. Every existing deck becomes physical
-- through the column default, as do new decks.
ALTER TABLE `deck` ADD `physical` integer DEFAULT true NOT NULL;
