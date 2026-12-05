-- Birthday promotions, driven by the birth month the admin records on a member's profile.

-- Packages the admin marks for the birthday discount: members in their birth month (studio time)
-- pay the discounted price.
ALTER TABLE packages ADD COLUMN birthday_discount INTEGER NOT NULL DEFAULT 0;

-- How much a purchase was discounted for the member's birthday (0 = full price), for the record.
ALTER TABLE member_packages ADD COLUMN birthday_discount_cents INTEGER NOT NULL DEFAULT 0;

-- The birthday year (studio time) a coupon was issued for, so the automatic issue gives each
-- member one coupon per birthday. NULL = an extra coupon the admin issued outside the birth month.
ALTER TABLE birthday_coupons ADD COLUMN birthday_year INTEGER;
CREATE UNIQUE INDEX idx_birthday_coupons_user_year ON birthday_coupons(user_id, birthday_year)
  WHERE birthday_year IS NOT NULL;

-- Walk-in records created for someone a member brings with their birthday coupon (no account
-- needed): this points at the member who brought them.
ALTER TABLE users ADD COLUMN guest_of_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- Birthday coupons now last until the end of the birth month (plus optional extra months), instead
-- of a number of months from the day they're issued.
DELETE FROM app_settings WHERE key = 'birthday_coupon_validity_months';

INSERT OR IGNORE INTO app_settings (key, value) VALUES
  ('birthday_coupon_extra_months', '0'),    -- 0 = coupon valid until the end of the birth month only
  ('birthday_coupon_auto_issue', '1'),      -- 1 = issue a coupon on the 1st of each member's birth month
  ('birthday_discount_type', 'percent'),    -- 'percent' or 'amount' (baht)
  ('birthday_discount_value', '0');         -- 0 = no birthday discount
