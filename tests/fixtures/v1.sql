-- A database written by rolodex at schema version 1 (311deb9) from tests/fixtures/basic.
-- Synthetic data. Never regenerate it with newer code.
BEGIN;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE imports (
      id INTEGER PRIMARY KEY,
      sha256 TEXT NOT NULL UNIQUE,
      source_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      export_date TEXT NOT NULL,
      imported_at TEXT NOT NULL,
      counts TEXT NOT NULL
    );
CREATE TABLE contacts (
      id INTEGER PRIMARY KEY,
      profile_key TEXT NOT NULL UNIQUE,
      profile_url TEXT,
      first_name TEXT,
      last_name TEXT,
      email TEXT,
      connected_on TEXT,
      is_connection INTEGER NOT NULL DEFAULT 0,
      first_import_id INTEGER REFERENCES imports(id),
      last_import_id INTEGER REFERENCES imports(id)
    );
CREATE TABLE employment_observations (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      company TEXT,
      company_norm TEXT,
      title TEXT,
      observed_on TEXT NOT NULL,
      import_id INTEGER NOT NULL REFERENCES imports(id),
      UNIQUE (contact_id, company_norm, title, import_id)
    );
CREATE TABLE interactions (
      id INTEGER PRIMARY KEY,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      kind TEXT NOT NULL CHECK (kind IN ('message','invitation','endorsement_received','endorsement_given')),
      direction TEXT NOT NULL CHECK (direction IN ('in','out')),
      occurred_at TEXT NOT NULL,
      source_key TEXT NOT NULL UNIQUE,
      import_id INTEGER NOT NULL REFERENCES imports(id)
    );
INSERT INTO meta VALUES ('created_at', '2026-12-18 17:30:38');
INSERT INTO meta VALUES ('self_url', 'linkedin.com/in/test-self');
INSERT INTO imports VALUES (1, '856d94b893d878d62da17623686c48880c7be033d5e68702fedb9a792be2019e', 'basic', 'unknown', '2026-12-15', '2026-12-18T17:30:38.885Z', '{"contacts":10,"newContacts":10,"observations":7,"interactions":10,"skippedRows":0,"skippedNoUrl":0}');
INSERT INTO contacts VALUES (1, 'linkedin.com/in/test-ada', 'linkedin.com/in/test-ada', 'Ada', 'Example', 'ada@example.com', '2026-12-07', 1, 1, 1);
INSERT INTO contacts VALUES (2, 'linkedin.com/in/test-ben', 'linkedin.com/in/test-ben', 'Ben', 'Sample', NULL, '2025-03-15', 1, 1, 1);
INSERT INTO contacts VALUES (3, 'linkedin.com/in/test-chloé', 'linkedin.com/in/test-chloé', 'Chloé', 'Exemplo', NULL, '2024-01-01', 1, 1, 1);
INSERT INTO contacts VALUES (4, 'linkedin.com/in/test-dan', 'linkedin.com/in/test-dan', 'Dan', 'Placeholder', NULL, '2023-02-10', 1, 1, 1);
INSERT INTO contacts VALUES (5, 'linkedin.com/in/test-eve', 'linkedin.com/in/test-eve', 'Eve', 'Demo', NULL, '2022-06-20', 1, 1, 1);
INSERT INTO contacts VALUES (6, 'noprofile:beed2b888ea201b1', NULL, 'Finn', 'Fixture', NULL, '2021-05-05', 1, 1, 1);
INSERT INTO contacts VALUES (7, 'linkedin.com/in/test-gail', 'linkedin.com/in/test-gail', 'Gail', 'Mock', NULL, '2020-11-11', 1, 1, 1);
INSERT INTO contacts VALUES (8, 'linkedin.com/in/test-hal', 'linkedin.com/in/test-hal', 'Hal', 'Stub', NULL, '2020-03-03', 1, 1, 1);
INSERT INTO contacts VALUES (9, 'linkedin.com/in/test-ivy', 'linkedin.com/in/test-ivy', 'Ivy', 'Visitor', NULL, NULL, 0, 1, 1);
INSERT INTO contacts VALUES (10, 'linkedin.com/in/test-jo', 'linkedin.com/in/test-jo', 'Jo', 'Visitor', NULL, NULL, 0, 1, 1);
INSERT INTO employment_observations VALUES (1, 1, 'Acme, Inc.', 'acme', 'Staff Engineer', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (2, 2, 'Acme Robotics', 'acme robotics', 'Product Manager', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (3, 3, 'Globex Corporation', 'globex', 'Designer', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (4, 4, 'Initech LLC', 'initech', 'Engineer', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (5, 5, 'Globex', 'globex', 'Recruiter', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (6, 6, 'Umbrella Ltd', 'umbrella', 'Analyst', '2026-12-15', 1);
INSERT INTO employment_observations VALUES (7, 8, 'Hooli', 'hooli', 'Engineering Manager', '2026-12-15', 1);
INSERT INTO interactions VALUES (1, 1, 'message', 'in', '2026-12-10T10:00:00Z', '0dfab12148e6b3411af563b80a3b0ccd7449b932391bbb514c15d3e0ae204dd7', 1);
INSERT INTO interactions VALUES (2, 1, 'message', 'out', '2026-12-11T09:00:00Z', '1fb2ecf2a433abe14c14006e477fe64e380efc9e5cdfa8f5cdedc0ccb5e81b1b', 1);
INSERT INTO interactions VALUES (3, 2, 'message', 'out', '2025-01-15T12:00:00Z', '1c325ba414a54abcbd1b5284354756a8981f7b3959df87be0f110c5a326b4287', 1);
INSERT INTO interactions VALUES (4, 4, 'message', 'out', '2025-01-15T12:00:00Z', '72db9adfd1956d17afcecf0ee4c8c3f8b5e06a20a99d99eda01c655d000f615c', 1);
INSERT INTO interactions VALUES (5, 9, 'message', 'in', '2024-06-01T08:00:00Z', 'ffeff3a541ea1b6b34af98f6ec48ebfbfdab6f6b82aed392085ebb743ef05232', 1);
INSERT INTO interactions VALUES (6, 8, 'message', 'in', '2023-05-01T17:30:00Z', 'b24fc609ef2d831725e69053becba817616125d79965f0e3f4d6207a5f26abc5', 1);
INSERT INTO interactions VALUES (7, 1, 'invitation', 'out', '2026-12-07', 'c2591d9bac5e25cd771feb0b6700c42ca14692191b76033162ac13326d304124', 1);
INSERT INTO interactions VALUES (8, 10, 'invitation', 'in', '2026-10-12', '5d6387d7e95062416e70be84b53bed268d69c6742ee9081f40103f86ded05317', 1);
INSERT INTO interactions VALUES (9, 4, 'endorsement_received', 'in', '2025-08-31T20:34:44Z', 'bc3b4ffd9522c4bdb4c80683a01004a79a9de8245c6d51048e08aeac0b6d426e', 1);
INSERT INTO interactions VALUES (10, 3, 'endorsement_given', 'out', '2024-02-02T10:00:00Z', '3b7c1d8cfc9f53b6324ca954ebaa1766a2f4b3424a55710697880debb4f67e18', 1);
CREATE INDEX idx_obs_company ON employment_observations(company_norm);
CREATE INDEX idx_obs_contact_date ON employment_observations(contact_id, observed_on);
CREATE INDEX idx_int_contact_date ON interactions(contact_id, occurred_at);
CREATE VIEW current_employment AS
      SELECT o.* FROM employment_observations o
      WHERE o.id = (
        SELECT o2.id FROM employment_observations o2
        WHERE o2.contact_id = o.contact_id
        ORDER BY o2.observed_on DESC, o2.import_id DESC, o2.id DESC
        LIMIT 1
      );
PRAGMA user_version = 1;
COMMIT;
