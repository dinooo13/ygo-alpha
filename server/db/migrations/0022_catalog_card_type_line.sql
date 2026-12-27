-- ADR 0038: the printed monster type line ("Dragon/Synchro/Effect"), needed to
-- draw a printing. NULL until the next catalog sync fills it.
ALTER TABLE `catalog_card` ADD `type_line` text;