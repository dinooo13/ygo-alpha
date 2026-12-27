-- #226 (ADR 0041): an owned stack records the artwork the user picked for its
-- copies, part of the stack's identity. Existing rows keep NULL ("standard").
-- No foreign key on purpose: a catalog update can drop an artwork.
ALTER TABLE `owned_card` ADD `artwork_id` integer;
