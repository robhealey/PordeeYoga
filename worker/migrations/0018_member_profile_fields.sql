-- Admin-managed member profile. display_name is overwritten by the LINE name at every login, so
-- the member's real names live in their own columns. Contact phone stays in users.phone.
ALTER TABLE users ADD COLUMN nickname TEXT;
ALTER TABLE users ADD COLUMN first_name TEXT;
ALTER TABLE users ADD COLUMN last_name TEXT;
ALTER TABLE users ADD COLUMN emergency_contact_name TEXT;
ALTER TABLE users ADD COLUMN emergency_contact_phone TEXT;
-- Birth month and year only; the exact date (users.date_of_birth) is no longer collected or shown.
ALTER TABLE users ADD COLUMN birth_month INTEGER CHECK (birth_month BETWEEN 1 AND 12);
ALTER TABLE users ADD COLUMN birth_year INTEGER;

UPDATE users
SET birth_month = CAST(substr(date_of_birth, 6, 2) AS INTEGER),
    birth_year = CAST(substr(date_of_birth, 1, 4) AS INTEGER)
WHERE date_of_birth GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-*';
