-- Per-member package numbers, e.g. 2026-01, 2026-02, 2027-01. The year is the studio-local
-- (Asia/Bangkok, UTC+7, no DST) year of purchased_at at the moment the number is assigned; the
-- sequence restarts at 1 each year for each member. Assigned once, when the package is paid for
-- (abandoned checkouts never get one), and never changed afterwards — editing the purchased or
-- start date doesn't renumber. Display as year || '-' || printf('%02d', seq) (3+ digits from 100).
ALTER TABLE member_packages ADD COLUMN package_year INTEGER;
ALTER TABLE member_packages ADD COLUMN package_seq INTEGER;
CREATE UNIQUE INDEX idx_member_packages_number ON member_packages(user_id, package_year, package_seq);

-- Highest number ever issued per member and year, so a number is never handed out twice even if
-- the package carrying it is later removed.
CREATE TABLE member_package_number_counters (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (user_id, year)
);

-- Backfill every package that was actually bought (paid, or past pending_payment), in purchase order.
-- Unpaid checkouts that lapsed to 'cancelled' are left unnumbered.
UPDATE member_packages
SET package_year = (SELECT n.yr FROM (
      SELECT mp.id,
             CAST(strftime('%Y', mp.purchased_at, '+7 hours') AS INTEGER) AS yr
      FROM member_packages mp) n WHERE n.id = member_packages.id),
    package_seq = (SELECT n.seq FROM (
      SELECT mp.id,
             ROW_NUMBER() OVER (
               PARTITION BY mp.user_id, strftime('%Y', mp.purchased_at, '+7 hours')
               ORDER BY datetime(mp.purchased_at), mp.id) AS seq
      FROM member_packages mp
      WHERE mp.status IN ('paid_not_activated', 'active', 'expired', 'combined')
         OR mp.activated_at IS NOT NULL
         OR EXISTS (SELECT 1 FROM payments p WHERE p.member_package_id = mp.id AND p.status = 'succeeded')
    ) n WHERE n.id = member_packages.id)
WHERE status IN ('paid_not_activated', 'active', 'expired', 'combined')
   OR activated_at IS NOT NULL
   OR EXISTS (SELECT 1 FROM payments p WHERE p.member_package_id = member_packages.id AND p.status = 'succeeded');

INSERT INTO member_package_number_counters (user_id, year, last_seq)
SELECT user_id, package_year, MAX(package_seq) FROM member_packages
WHERE package_seq IS NOT NULL
GROUP BY user_id, package_year;
