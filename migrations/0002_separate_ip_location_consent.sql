ALTER TABLE visitors ADD COLUMN ip_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE visitors ADD COLUMN location_consent INTEGER NOT NULL DEFAULT 0;

UPDATE visitors
SET ip_consent = ip_location_consent,
    location_consent = ip_location_consent;
