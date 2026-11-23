-- Members-only packages: a package can be limited to members who hold one of a set of other packages
-- (JSON array of package ids; NULL = anyone can buy). Such a member can buy it on or before the expiry
-- of their latest qualifying package; after that it disappears for them (see worker/lib/packageEligibility.ts).
ALTER TABLE packages ADD COLUMN requires_package_ids TEXT;

-- Admin per-member adjustments to the rule above: allowed = 1 lets the member buy (until the end of
-- eligible_until, studio-local, or indefinitely when NULL); allowed = 0 blocks them outright.
CREATE TABLE package_eligibility_overrides (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
  eligible_until TEXT, -- YYYY-MM-DD, inclusive
  admin_user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, package_id)
);

-- The discounted monthly ("Recurring Monthly") becomes "1 Month (Renewal)", open only to current members on a month-based package (1, 2 or 3 Months).
UPDATE packages SET name = '1 Month (Renewal)' WHERE name = 'Recurring Monthly';
UPDATE packages
SET requires_package_ids = (
  SELECT json_group_array(id) FROM packages
  WHERE name IN ('1 Month', 'Monthly', '1 Month (Renewal)', '2 Months', '3 Months', 'Monthly (11th Anniversary, +1/day)')
)
WHERE name = '1 Month (Renewal)';
