-- RELIC migration 0001: initial schema.
--
-- How RELIC stores data, in two layers:
--   1. Every human-readable detail (titles, names, phone numbers, notes, sources) lives in the
--      `payload` column of each row, encrypted with that case's own key (XChaCha20-Poly1305).
--   2. The whole database file is then encrypted again with the vault key before it is saved,
--      so the file on disk is indistinguishable from random bytes.
-- The few plain columns below (ids, timestamps, hashes, sequence numbers) exist only so the
-- app can sort, link and look things up. They are never visible outside the encrypted file.
--
-- Append-only: triggers at the bottom refuse every DELETE and every UPDATE, with one exception:
-- `superseded_by` may be filled in once (NULL -> a newer record's id) when a record is corrected.

PRAGMA foreign_keys = ON;

-- Vault configuration (wrapped keys, salts, encrypted settings). Not case data.
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value BLOB NOT NULL
);

-- One row per case: that case's random key, encrypted ("wrapped") with the vault key.
CREATE TABLE case_keys (
  case_id     TEXT PRIMARY KEY,
  wrapped_key BLOB NOT NULL,
  created_at  INTEGER NOT NULL CHECK (created_at > 0)
);

-- The per-case hash chain: every record in a case, in the order it was written, across all tables.
-- (case_id, seq) is unique, so two records can never claim the same place in a case's history.
CREATE TABLE chain (
  case_id      TEXT NOT NULL REFERENCES case_keys(case_id),
  seq          INTEGER NOT NULL CHECK (seq >= 0),
  record_table TEXT NOT NULL CHECK (record_table IN ('cases','entities','observations','relationships','indicators')),
  record_id    TEXT NOT NULL UNIQUE,
  PRIMARY KEY (case_id, seq)
);

-- Case: an investigation container. A status change writes a new version; the old one is superseded.
CREATE TABLE cases (
  record_id        TEXT PRIMARY KEY,
  case_id          TEXT NOT NULL REFERENCES case_keys(case_id),
  seq              INTEGER NOT NULL CHECK (seq >= 0),
  created_at       INTEGER NOT NULL CHECK (created_at > 0),
  prev_record_hash TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash      TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  superseded_by    TEXT REFERENCES cases(record_id) CHECK (superseded_by IS NULL OR superseded_by <> record_id),
  payload          BLOB NOT NULL
);
CREATE INDEX idx_cases_case ON cases(case_id);

-- Entity: a person, place, business, phone, email, username, vehicle, ad account...
-- derivative_hash = salted SHA-256 of the normalized identifier; used to spot duplicates.
CREATE TABLE entities (
  record_id        TEXT PRIMARY KEY,
  case_id          TEXT NOT NULL REFERENCES case_keys(case_id),
  seq              INTEGER NOT NULL CHECK (seq >= 0),
  created_at       INTEGER NOT NULL CHECK (created_at > 0),
  prev_record_hash TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash      TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  superseded_by    TEXT REFERENCES entities(record_id) CHECK (superseded_by IS NULL OR superseded_by <> record_id),
  derivative_hash  TEXT NOT NULL CHECK (length(derivative_hash) = 64),
  payload          BLOB NOT NULL
);
CREATE INDEX idx_entities_case_hash ON entities(case_id, derivative_hash);

-- Observation: one sourced fact. captured_at is set by the app at save time, never by the user.
CREATE TABLE observations (
  record_id        TEXT PRIMARY KEY,
  case_id          TEXT NOT NULL REFERENCES case_keys(case_id),
  seq              INTEGER NOT NULL CHECK (seq >= 0),
  created_at       INTEGER NOT NULL CHECK (created_at > 0),
  captured_at      INTEGER NOT NULL CHECK (captured_at = created_at),
  prev_record_hash TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash      TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  superseded_by    TEXT REFERENCES observations(record_id) CHECK (superseded_by IS NULL OR superseded_by <> record_id),
  entity_id        TEXT NOT NULL REFERENCES entities(record_id),
  derivative_hash  TEXT NOT NULL CHECK (length(derivative_hash) = 64),
  payload          BLOB NOT NULL
);
CREATE INDEX idx_observations_derivative_hash ON observations(derivative_hash);
CREATE INDEX idx_observations_captured_at ON observations(captured_at);
CREATE INDEX idx_observations_entity ON observations(entity_id);
CREATE INDEX idx_observations_case ON observations(case_id);

-- Relationship: a typed, confidence-rated link between two entities, backed by an observation.
CREATE TABLE relationships (
  record_id                 TEXT PRIMARY KEY,
  case_id                   TEXT NOT NULL REFERENCES case_keys(case_id),
  seq                       INTEGER NOT NULL CHECK (seq >= 0),
  created_at                INTEGER NOT NULL CHECK (created_at > 0),
  prev_record_hash          TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash               TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  superseded_by             TEXT REFERENCES relationships(record_id) CHECK (superseded_by IS NULL OR superseded_by <> record_id),
  from_entity_id            TEXT NOT NULL REFERENCES entities(record_id),
  to_entity_id              TEXT NOT NULL REFERENCES entities(record_id),
  supporting_observation_id TEXT NOT NULL REFERENCES observations(record_id),
  payload                   BLOB NOT NULL,
  CHECK (from_entity_id <> to_entity_id)
);
CREATE INDEX idx_relationships_case ON relationships(case_id);

-- Indicator: a shareable derivative (hash / fingerprint / coarse grid). Never a raw identifier.
CREATE TABLE indicators (
  record_id        TEXT PRIMARY KEY,
  case_id          TEXT NOT NULL REFERENCES case_keys(case_id),
  seq              INTEGER NOT NULL CHECK (seq >= 0),
  created_at       INTEGER NOT NULL CHECK (created_at > 0),
  prev_record_hash TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash      TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  superseded_by    TEXT REFERENCES indicators(record_id) CHECK (superseded_by IS NULL OR superseded_by <> record_id),
  payload          BLOB NOT NULL
);
CREATE INDEX idx_indicators_case ON indicators(case_id);

-- Activity log: unlocks, Classified reveals, exports. Its own hash chain; payload encrypted with the vault key.
CREATE TABLE audit_log (
  record_id        TEXT PRIMARY KEY,
  seq              INTEGER NOT NULL UNIQUE CHECK (seq >= 0),
  created_at       INTEGER NOT NULL CHECK (created_at > 0),
  prev_record_hash TEXT NOT NULL CHECK (length(prev_record_hash) = 64),
  record_hash      TEXT NOT NULL UNIQUE CHECK (length(record_hash) = 64),
  payload          BLOB NOT NULL
);

-- ---------------------------------------------------------------------------
-- Append-only enforcement
-- ---------------------------------------------------------------------------

CREATE TRIGGER case_keys_no_update BEFORE UPDATE ON case_keys
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: case keys cannot be changed'); END;
CREATE TRIGGER case_keys_no_delete BEFORE DELETE ON case_keys
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: case keys cannot be deleted'); END;

CREATE TRIGGER chain_no_update BEFORE UPDATE ON chain
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: history cannot be rewritten'); END;
CREATE TRIGGER chain_no_delete BEFORE DELETE ON chain
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: history cannot be deleted'); END;

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: the activity log cannot be changed'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: the activity log cannot be deleted'); END;

-- For the five record tables: no deletes ever; the only permitted update is filling an empty superseded_by.
CREATE TRIGGER cases_no_delete BEFORE DELETE ON cases
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be deleted'); END;
CREATE TRIGGER cases_supersede_only BEFORE UPDATE ON cases
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.record_id IS NOT OLD.record_id OR NEW.case_id IS NOT OLD.case_id OR NEW.seq IS NOT OLD.seq
  OR NEW.created_at IS NOT OLD.created_at OR NEW.prev_record_hash IS NOT OLD.prev_record_hash
  OR NEW.record_hash IS NOT OLD.record_hash OR NEW.payload IS NOT OLD.payload
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be edited (add a correction instead)'); END;

CREATE TRIGGER entities_no_delete BEFORE DELETE ON entities
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be deleted'); END;
CREATE TRIGGER entities_supersede_only BEFORE UPDATE ON entities
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.record_id IS NOT OLD.record_id OR NEW.case_id IS NOT OLD.case_id OR NEW.seq IS NOT OLD.seq
  OR NEW.created_at IS NOT OLD.created_at OR NEW.prev_record_hash IS NOT OLD.prev_record_hash
  OR NEW.record_hash IS NOT OLD.record_hash OR NEW.derivative_hash IS NOT OLD.derivative_hash
  OR NEW.payload IS NOT OLD.payload
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be edited (add a correction instead)'); END;

CREATE TRIGGER observations_no_delete BEFORE DELETE ON observations
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be deleted'); END;
CREATE TRIGGER observations_supersede_only BEFORE UPDATE ON observations
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.record_id IS NOT OLD.record_id OR NEW.case_id IS NOT OLD.case_id OR NEW.seq IS NOT OLD.seq
  OR NEW.created_at IS NOT OLD.created_at OR NEW.captured_at IS NOT OLD.captured_at
  OR NEW.prev_record_hash IS NOT OLD.prev_record_hash OR NEW.record_hash IS NOT OLD.record_hash
  OR NEW.entity_id IS NOT OLD.entity_id OR NEW.derivative_hash IS NOT OLD.derivative_hash
  OR NEW.payload IS NOT OLD.payload
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be edited (add a correction instead)'); END;

CREATE TRIGGER relationships_no_delete BEFORE DELETE ON relationships
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be deleted'); END;
CREATE TRIGGER relationships_supersede_only BEFORE UPDATE ON relationships
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.record_id IS NOT OLD.record_id OR NEW.case_id IS NOT OLD.case_id OR NEW.seq IS NOT OLD.seq
  OR NEW.created_at IS NOT OLD.created_at OR NEW.prev_record_hash IS NOT OLD.prev_record_hash
  OR NEW.record_hash IS NOT OLD.record_hash OR NEW.from_entity_id IS NOT OLD.from_entity_id
  OR NEW.to_entity_id IS NOT OLD.to_entity_id OR NEW.supporting_observation_id IS NOT OLD.supporting_observation_id
  OR NEW.payload IS NOT OLD.payload
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be edited (add a correction instead)'); END;

CREATE TRIGGER indicators_no_delete BEFORE DELETE ON indicators
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be deleted'); END;
CREATE TRIGGER indicators_supersede_only BEFORE UPDATE ON indicators
WHEN OLD.superseded_by IS NOT NULL OR NEW.superseded_by IS NULL
  OR NEW.record_id IS NOT OLD.record_id OR NEW.case_id IS NOT OLD.case_id OR NEW.seq IS NOT OLD.seq
  OR NEW.created_at IS NOT OLD.created_at OR NEW.prev_record_hash IS NOT OLD.prev_record_hash
  OR NEW.record_hash IS NOT OLD.record_hash OR NEW.payload IS NOT OLD.payload
BEGIN SELECT RAISE(ABORT, 'RELIC is append-only: records cannot be edited (add a correction instead)'); END;
