-- Run in the D1 console (or via wrangler) after previous migrations.
-- Adds an explicit within-day tiebreaker (sort_order) for reordering photos
-- and normalizes legacy ISO timestamps in taken_at to plain YYYY-MM-DD dates.

ALTER TABLE photos ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;

UPDATE photos
SET sort_order = (
    SELECT COUNT(*)
    FROM photos AS older
    WHERE substr(older.taken_at, 1, 10) = substr(photos.taken_at, 1, 10)
      AND (
          older.taken_at < photos.taken_at
          OR (older.taken_at = photos.taken_at AND older.uploaded_at < photos.uploaded_at)
          OR (
              older.taken_at = photos.taken_at
              AND older.uploaded_at = photos.uploaded_at
              AND older.id < photos.id
          )
      )
);

UPDATE photos
SET taken_at = substr(taken_at, 1, 10)
WHERE length(taken_at) > 10
  AND taken_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*';

CREATE INDEX IF NOT EXISTS idx_photos_chronology_order
ON photos (taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_country_order
ON photos (LOWER(TRIM(country)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_state_order
ON photos (LOWER(TRIM(state)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_location_order
ON photos (LOWER(TRIM(location)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_country_state_order
ON photos (LOWER(TRIM(country)), LOWER(TRIM(state)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_country_state_location_order
ON photos (LOWER(TRIM(country)), LOWER(TRIM(state)), LOWER(TRIM(location)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_camera_order
ON photos (LOWER(TRIM(camera)), taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_photos_geo_order
ON photos (taken_at ASC, sort_order ASC, uploaded_at ASC, id ASC)
WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
