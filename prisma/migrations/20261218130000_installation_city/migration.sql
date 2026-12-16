-- The city of an installation, picked from a list the office edits (Device options, group CITY).
ALTER TABLE "Installation" ADD COLUMN "city" TEXT;

-- Every company that already has its device lists starts with the cities of Pakistan (newer companies get them on
-- first use). The office can add, rename or turn off any of them.
INSERT INTO "DeviceOption" ("id", "companyId", "group", "name", "sortOrder", "updatedAt")
SELECT 'dopt' || md5(c."id" || 'CITY' || v."nm"), c."id", 'CITY', v."nm", v."ord", CURRENT_TIMESTAMP
FROM "Company" c
CROSS JOIN (VALUES
  ('Abbottabad', 1),
  ('Attock', 2),
  ('Bahawalnagar', 3),
  ('Bahawalpur', 4),
  ('Burewala', 5),
  ('Chaman', 6),
  ('Chiniot', 7),
  ('Dera Ghazi Khan', 8),
  ('Dera Ismail Khan', 9),
  ('Faisalabad', 10),
  ('Gilgit', 11),
  ('Gujranwala', 12),
  ('Gujrat', 13),
  ('Gwadar', 14),
  ('Hafizabad', 15),
  ('Hub', 16),
  ('Hyderabad', 17),
  ('Islamabad', 18),
  ('Jacobabad', 19),
  ('Jhang', 20),
  ('Jhelum', 21),
  ('Kamoke', 22),
  ('Karachi', 23),
  ('Kasur', 24),
  ('Khanewal', 25),
  ('Khuzdar', 26),
  ('Kohat', 27),
  ('Kotri', 28),
  ('Lahore', 29),
  ('Larkana', 30),
  ('Mandi Bahauddin', 31),
  ('Mardan', 32),
  ('Mingora', 33),
  ('Mirpur', 34),
  ('Mirpur Khas', 35),
  ('Multan', 36),
  ('Muzaffarabad', 37),
  ('Muzaffargarh', 38),
  ('Nawabshah', 39),
  ('Okara', 40),
  ('Peshawar', 41),
  ('Quetta', 42),
  ('Rahim Yar Khan', 43),
  ('Rawalpindi', 44),
  ('Sadiqabad', 45),
  ('Sahiwal', 46),
  ('Sargodha', 47),
  ('Sheikhupura', 48),
  ('Sialkot', 49),
  ('Skardu', 50),
  ('Sukkur', 51),
  ('Swabi', 52),
  ('Turbat', 53),
  ('Vehari', 54),
  ('Wah Cantonment', 55)
) AS v("nm", "ord")
WHERE EXISTS (SELECT 1 FROM "DeviceOption" x WHERE x."companyId" = c."id")
  AND NOT EXISTS (SELECT 1 FROM "DeviceOption" y WHERE y."companyId" = c."id" AND y."group" = 'CITY')
ON CONFLICT DO NOTHING;
