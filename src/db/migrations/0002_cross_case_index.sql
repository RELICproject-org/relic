-- RELIC migration 0002: index entity fingerprints on their own, so "does this identifier appear in
-- any other case?" is a fast lookup across the whole vault (0001's index starts with case_id).
-- Additive only: no data changes, no trigger changes.
CREATE INDEX IF NOT EXISTS idx_entities_derivative_hash ON entities(derivative_hash);
