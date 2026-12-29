import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb } from "../src/core/bun";
import { RolodexError } from "../src/core/errors";
import { MIGRATIONS, SCHEMA_VERSION } from "../src/core/schema";
import { cleanup, bunDb as freshDb, tmpDir } from "./helpers";

afterEach(cleanup);

const mode = (p: string) => statSync(p).mode & 0o777;

/**
 * Rows read before an upgrade, as they read after it: version 5 adds three empty contact
 * columns (from a file older than 5), and version 6 an empty target role.
 */
const withNewColumns = (tables: string[], before: unknown[][], from = 1) =>
  before.map((rows, i) =>
    tables[i] === "contacts" && from < 5
      ? rows.map((r) => ({
          ...(r as object),
          added_at: null,
          how_known: null,
          name_by_you_at: null,
        }))
      : tables[i] === "targets"
        ? rows.map((r) => ({ ...(r as object), role: null }))
        : rows,
  );

describe("openDb", () => {
  test("creates file with mode 0600", () => {
    const { path } = freshDb();
    expect(mode(path)).toBe(0o600);
  });

  test("wal file mode 0600", () => {
    const { db, path } = freshDb();
    db.exec("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    expect(existsSync(`${path}-wal`)).toBe(true);
    expect(mode(`${path}-wal`)).toBe(0o600);
    expect(mode(`${path}-shm`)).toBe(0o600);
  });

  test("tightens existing 0644 file to 0600", () => {
    const path = join(tmpDir(), "old.db");
    writeFileSync(path, "", { mode: 0o644 });
    expect(mode(path)).toBe(0o644);
    openDb(path).close();
    expect(mode(path)).toBe(0o600);
  });

  test("parent dir mode 0700", () => {
    const { path } = freshDb();
    expect(mode(dirname(path))).toBe(0o700);
  });

  test("migrates to the current version", () => {
    const { db } = freshDb();
    expect(SCHEMA_VERSION).toBe(10);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    const tables = db
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name",
      )
      .map((r) => r.name);
    expect(tables).toEqual([
      "application_events",
      "application_people",
      "applications",
      "contact_notes",
      "contact_roles",
      "contacts",
      "current_employment",
      "deleted_people",
      "employment",
      "employment_observations",
      "imports",
      "interactions",
      "last_in_touch",
      "merge_dismissed",
      "meta",
      "outreach",
      "outreach_events",
      "reconnect_skips",
      "targets",
    ]);
    expect(
      db.raw.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get()?.journal_mode,
    ).toBe("wal");
  });

  test("reopening keeps data and version", () => {
    const { db, path } = freshDb();
    db.exec("INSERT INTO meta (key, value) VALUES ('k', 'v')");
    db.close();
    const again = openDb(path);
    expect(again.get("SELECT value FROM meta WHERE key = 'k'")).toEqual({ value: "v" });
    again.close();
  });

  test("upgrades a version 1 file without changing its data", () => {
    const path = join(tmpDir(), "v1.db");
    const raw = new Database(path);
    raw.exec(readFileSync(join(import.meta.dir, "fixtures", "v1.sql"), "utf8"));
    const tables = ["meta", "imports", "contacts", "employment_observations", "interactions"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    expect(raw.query("PRAGMA user_version").get()).toEqual({ user_version: 1 });
    expect(before.map((rows) => rows.length)).toEqual([2, 1, 10, 7, 10]);
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(
      withNewColumns(tables, before),
    );
    expect(db.all("SELECT * FROM contact_notes")).toEqual([]);
    expect(db.all("SELECT * FROM targets")).toEqual([]);
    db.close();
  });

  test("upgrades a version 2 file without changing its data", () => {
    const path = join(tmpDir(), "v2.db");
    const raw = new Database(path);
    raw.exec(MIGRATIONS[1] as string);
    raw.exec(MIGRATIONS[2] as string);
    raw.exec("PRAGMA user_version = 2");
    raw.exec(`
      INSERT INTO imports VALUES (1, 'sha', 'x.zip', 'full', '2026-12-15', '2026-12-16T00:00:00.000Z', '{}');
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO employment_observations VALUES (1, 1, 'Acme', 'acme', 'Engineer', '2026-12-15', 1);
      INSERT INTO contact_notes VALUES (1, 4, 'kept', '2026-12-16T00:00:00.000Z');
      INSERT INTO targets VALUES (1, 'Acme', 'acme', '2026-12-16T00:00:00.000Z');
    `);
    const tables = ["imports", "contacts", "employment_observations", "contact_notes", "targets"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    const current = raw.query("SELECT * FROM current_employment").all();
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(
      withNewColumns(tables, before),
    );
    expect(db.all("SELECT * FROM contact_roles")).toEqual([]);
    expect(
      db.all(
        "SELECT contact_id, company, company_norm, title, observed_on FROM current_employment",
      ),
    ).toEqual(
      current.map((r) => {
        const { id: _id, import_id: _imp, ...rest } = r as Record<string, unknown>;
        return rest;
      }),
    );
    db.close();
  });

  test("upgrades a version 3 file: a title-only role keeps the imported company", () => {
    const path = join(tmpDir(), "v3.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 3");
    raw.exec(`
      INSERT INTO imports VALUES (1, 'sha', 'x.zip', 'full', '2026-12-15', '2026-12-16T00:00:00.000Z', '{}');
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES
        (1, 'linkedin.com/in/test-a', 'A', 1), (2, 'linkedin.com/in/test-b', 'B', 1);
      INSERT INTO employment_observations VALUES
        (1, 1, 'Acme', 'acme', 'Engineer', '2026-12-15', 1),
        (2, 2, 'Globex', 'globex', 'Analyst', '2026-12-15', 1);
      INSERT INTO contact_roles VALUES
        (1, NULL, NULL, 'Staff Engineer', '2026-12-22T00:00:00.000Z'),
        (2, 'Hooli', 'hooli', NULL, '2026-12-22T00:00:00.000Z');
    `);
    // Before: the title-only role blanked Acme.
    expect(raw.query("SELECT company FROM current_employment WHERE contact_id = 1").get()).toEqual({
      company: null,
    });
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(
      db.all(
        "SELECT contact_id, company, company_norm, title, manual FROM current_employment ORDER BY contact_id",
      ),
    ).toEqual([
      { contact_id: 1, company: "Acme", company_norm: "acme", title: "Staff Engineer", manual: 1 },
      { contact_id: 2, company: "Hooli", company_norm: "hooli", title: null, manual: 1 },
    ]);
    db.close();
  });

  test("upgrades a version 4 file: contacts gain empty columns, new tables are empty", () => {
    const path = join(tmpDir(), "v4.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 4");
    raw.exec(`
      INSERT INTO imports VALUES (1, 'sha', 'x.zip', 'full', '2026-12-15', '2026-12-16T00:00:00.000Z', '{}');
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO contact_notes VALUES (1, 4, 'kept', '2026-12-16T00:00:00.000Z');
    `);
    const tables = ["imports", "contacts", "contact_notes"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(
      withNewColumns(tables, before),
    );
    expect(db.all("SELECT * FROM deleted_people")).toEqual([]);
    expect(db.all("SELECT * FROM merge_dismissed")).toEqual([]);
    db.close();
  });

  test("upgrades a version 5 file: targets gain an empty role", () => {
    const path = join(tmpDir(), "v5.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4, 5]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 5");
    raw.exec(`
      INSERT INTO contacts (id, profile_key, first_name, is_connection, added_at) VALUES
        (1, 'person:0123456789abcdef', 'A', 0, '2026-12-20T00:00:00.000Z');
      INSERT INTO targets VALUES (1, 'Acme', 'acme', '2026-12-16T00:00:00.000Z');
    `);
    const tables = ["contacts", "targets"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(
      withNewColumns(tables, before, 5),
    );
    expect(db.get("SELECT role FROM targets")).toEqual({ role: null });
    db.close();
  });

  test("upgrades a version 6 file: outreach tables start empty", () => {
    const path = join(tmpDir(), "v6.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4, 5, 6]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 6");
    raw.exec(`
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES
        (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO targets VALUES (1, 'Acme', 'acme', '2026-12-16T00:00:00.000Z', 'Engineer');
    `);
    const tables = ["contacts", "targets"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(before);
    expect(db.all("SELECT * FROM outreach")).toEqual([]);
    expect(db.all("SELECT * FROM outreach_events")).toEqual([]);
    db.close();
  });

  test("upgrades a version 7 file: application tables start empty", () => {
    const path = join(tmpDir(), "v7.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4, 5, 6, 7]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 7");
    raw.exec(`
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES
        (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO outreach VALUES (1, 'contacted', 'Acme', '2026-12-01', '2026-12-01', '2026-12-08',
        '2026-12-01T00:00:00.000Z');
      INSERT INTO outreach_events (contact_id, stage, on_day) VALUES (1, 'contacted', '2026-12-01');
    `);
    const tables = ["contacts", "outreach", "outreach_events"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(before);
    for (const t of ["applications", "application_events", "application_people"]) {
      expect(db.all(`SELECT * FROM ${t}`)).toEqual([]);
    }
    db.close();
  });
  test("upgrades a version 8 file: reconnect skips start empty", () => {
    const path = join(tmpDir(), "v8.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4, 5, 6, 7, 8]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 8");
    raw.exec(`
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES
        (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO applications VALUES (1, 'Acme', 'acme', NULL, '2026-12-01', 'direct', 'applied',
        '2026-12-01', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
      INSERT INTO application_people VALUES (1, 1, 'contact');
    `);
    const tables = ["contacts", "applications", "application_people"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(before);
    expect(db.all("SELECT * FROM reconnect_skips")).toEqual([]);
    db.close();
  });

  test("upgrades a version 9 file: last-in-touch days start empty", () => {
    const path = join(tmpDir(), "v9.db");
    const raw = new Database(path);
    for (const v of [1, 2, 3, 4, 5, 6, 7, 8, 9]) raw.exec(MIGRATIONS[v] as string);
    raw.exec("PRAGMA user_version = 9");
    raw.exec(`
      INSERT INTO contacts (id, profile_key, first_name, is_connection) VALUES
        (1, 'linkedin.com/in/test-a', 'A', 1);
      INSERT INTO reconnect_skips VALUES (1, '2026-12-21', '2026-12-28');
    `);
    const tables = ["contacts", "reconnect_skips"];
    const before = tables.map((t) => raw.query(`SELECT * FROM ${t} ORDER BY rowid`).all());
    raw.close();

    const db = openDb(path);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(tables.map((t) => db.all(`SELECT * FROM ${t} ORDER BY rowid`))).toEqual(before);
    expect(db.all("SELECT * FROM last_in_touch")).toEqual([]);
    db.close();
  });

  test("refuses newer schema", () => {
    const dir = join(tmpDir(), "d");
    mkdirSync(dir);
    const path = join(dir, "new.db");
    const raw = new Database(path);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    expect(() => openDb(path)).toThrow(RolodexError);
    expect(() => openDb(path)).toThrow(/newer rolodex/);
  });
});
