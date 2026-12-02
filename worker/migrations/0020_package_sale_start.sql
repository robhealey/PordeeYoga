-- Promotional packages can go on sale at a set moment (UTC ISO timestamp; the admin enters it in
-- Thailand time). Until then the package is hidden from members and can't be bought.
ALTER TABLE packages ADD COLUMN sale_starts_at TEXT;
