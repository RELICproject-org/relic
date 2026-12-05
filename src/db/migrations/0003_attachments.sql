-- RELIC migration 0003: attachments (photos imported from DARKROOM, docs/INTEROP.md §7 and §10).
-- The image bytes are NOT stored in this database: each one is a separate encrypted blob (its own
-- browser-storage entry, or a section after the database in the .relic file), because this database
-- is re-encrypted as a whole on every save. This table holds each photo's own key, wrapped by the
-- case key (or, for Classified photos, sealed to the Classified tier's key), plus a fingerprint.
-- The observation that shows the photo carries attachment_ref and the same sha256, so the case
-- history covers the image content too.
CREATE TABLE IF NOT EXISTS attachments (
  attachment_id TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES case_keys(case_id),
  created_at    INTEGER NOT NULL CHECK (created_at > 0),
  classified    INTEGER NOT NULL CHECK (classified IN (0, 1)),
  wrapped_key   BLOB NOT NULL,
  byte_length   INTEGER NOT NULL CHECK (byte_length > 0),
  sha256        TEXT NOT NULL CHECK (length(sha256) = 64)
);
CREATE INDEX IF NOT EXISTS idx_attachments_case ON attachments(case_id);

CREATE TRIGGER IF NOT EXISTS attachments_no_update BEFORE UPDATE ON attachments
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: attachments cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS attachments_no_delete BEFORE DELETE ON attachments
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: attachments cannot be deleted'); END;
