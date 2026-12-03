-- How many of a package one member may buy, counting every purchase that wasn't cancelled
-- (unpaid checkouts are cancelled automatically after a few minutes). NULL = no limit.
ALTER TABLE packages ADD COLUMN max_per_member INTEGER;
