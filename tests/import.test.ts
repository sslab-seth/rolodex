import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ImportError, importExport, openExport } from "../src/core/index";
import { generateExport, writeFolder } from "./fixtures/generate";
import {
  cleanup,
  count,
  FIXTURE_DATE,
  FIXTURE_DIR,
  fixtureFiles,
  freshDb,
  tmpDir,
  withEdit,
} from "./helpers";

afterEach(cleanup);

async function importFolder(db: Database, files: Map<string, string>, name: string) {
  const dir = writeFolder(join(tmpDir(), name), files);
  return importExport(db, await openExport(dir));
}

const current = (db: Database) =>
  db
    .query(
      `SELECT c.profile_key AS k, e.company AS company FROM contacts c
       LEFT JOIN current_employment e ON e.contact_id = c.id ORDER BY c.profile_key`,
    )
    .all();

describe("importExport", () => {
  test("imports basic fixture counts", async () => {
    const { db } = freshDb();
    const res = importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    expect(res.status).toBe("imported");
    expect(res.counts).toEqual({
      contacts: 10,
      newContacts: 10,
      observations: 7,
      interactions: 10,
      skippedRows: 0,
      skippedNoUrl: 0,
    });
    expect(res.warnings).toEqual([]);
    expect(count(db, "SELECT COUNT(*) AS n FROM contacts WHERE is_connection = 1")).toBe(8);
    const imp = db.query("SELECT kind, export_date, counts FROM imports").get() as {
      kind: string;
      export_date: string;
      counts: string;
    };
    expect(imp.export_date).toBe(FIXTURE_DATE);
    expect(JSON.parse(imp.counts).interactions).toBe(10);
    const chloe = db
      .query("SELECT first_name FROM contacts WHERE profile_key = 'linkedin.com/in/test-chloé'")
      .get();
    expect(chloe).toEqual({ first_name: "Chloé" });
  });

  test("reimport same export is duplicate with no writes", async () => {
    const { db } = freshDb();
    const src = await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE });
    importExport(db, src);
    const before = (db.query("PRAGMA data_version").get() as { data_version: number }).data_version;
    const changesBefore = db.query("SELECT total_changes() AS n").get();
    const again = importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    expect(again.status).toBe("duplicate");
    expect(again.importId).toBeUndefined();
    expect(db.query("SELECT total_changes() AS n").get()).toEqual(changesBefore);
    expect((db.query("PRAGMA data_version").get() as { data_version: number }).data_version).toBe(
      before,
    );
    expect(count(db, "SELECT COUNT(*) AS n FROM imports")).toBe(1);
  });

  test("thin export keeps prior company", async () => {
    const { db } = freshDb();
    await importFolder(
      db,
      generateExport({ seed: 7, connections: 50, messages: 30 }),
      "Complete_12-15-2026",
    );
    const before = current(db);
    expect(count(db, "SELECT COUNT(*) AS n FROM current_employment")).toBe(50);
    const res = await importFolder(
      db,
      generateExport({ seed: 7, connections: 50, messages: 30, thin: true }),
      "Complete_12-21-2026",
    );
    expect(res.status).toBe("imported");
    expect(res.counts.observations).toBe(0);
    expect(current(db)).toEqual(before);
  });

  test("older export imported after newer does not change current", async () => {
    const { db } = freshDb();
    await importFolder(db, fixtureFiles(), "Complete_12-15-2026");
    const older = withEdit(
      fixtureFiles(),
      "Connections.csv",
      '"Acme, Inc.",Staff Engineer',
      "Oldco,Intern",
    );
    const res = await importFolder(db, older, "Complete_01-15-2025");
    expect(res.counts.observations).toBe(7);
    const ada = db
      .query(
        `SELECT e.company FROM current_employment e JOIN contacts c ON c.id = e.contact_id
         WHERE c.profile_key = 'linkedin.com/in/test-ada'`,
      )
      .get();
    expect(ada).toEqual({ company: "Acme, Inc." });
    expect(
      count(db, "SELECT COUNT(*) AS n FROM employment_observations WHERE company = 'Oldco'"),
    ).toBe(1);
  });

  test("email not erased by blank", async () => {
    const { db } = freshDb();
    await importFolder(db, fixtureFiles(), "Complete_12-15-2026");
    const blank = withEdit(fixtureFiles(), "Connections.csv", "ada@example.com", "");
    await importFolder(db, blank, "Complete_12-21-2026");
    expect(
      db.query("SELECT email FROM contacts WHERE profile_key = 'linkedin.com/in/test-ada'").get(),
    ).toEqual({ email: "ada@example.com" });
  });

  test("self never becomes a contact", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    expect(db.query("SELECT value FROM meta WHERE key = 'self_url'").get()).toEqual({
      value: "linkedin.com/in/test-self",
    });
    expect(
      count(db, "SELECT COUNT(*) AS n FROM contacts WHERE profile_key LIKE '%test-self'"),
    ).toBe(0);
  });

  test("self falls back to most frequent message participant", async () => {
    const { db } = freshDb();
    const files = new Map(fixtureFiles());
    files.delete("Invitations.csv");
    await importFolder(db, files, "Complete_12-15-2026");
    expect(db.query("SELECT value FROM meta WHERE key = 'self_url'").get()).toEqual({
      value: "linkedin.com/in/test-self",
    });
  });

  test("no self found warns and keeps going", async () => {
    const { db } = freshDb();
    const files = new Map([["Connections.csv", fixtureFiles().get("Connections.csv") as string]]);
    const res = await importFolder(db, files, "Complete_12-15-2026");
    expect(res.warnings.length).toBe(1);
    expect(res.counts.contacts).toBe(8);
  });

  test("spam messages skipped", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    expect(
      count(db, "SELECT COUNT(*) AS n FROM contacts WHERE profile_key LIKE '%test-spammer'"),
    ).toBe(0);
  });

  test("group message creates interaction per recipient", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    const rows = db
      .query(
        `SELECT c.profile_key AS k, i.direction AS d FROM interactions i JOIN contacts c ON c.id = i.contact_id
         WHERE i.kind = 'message' AND i.occurred_at = '2025-01-15T12:00:00Z' ORDER BY k`,
      )
      .all();
    expect(rows).toEqual([
      { k: "linkedin.com/in/test-ben", d: "out" },
      { k: "linkedin.com/in/test-dan", d: "out" },
    ]);
  });

  test("overlapping exports do not double count interactions", async () => {
    const { db } = freshDb();
    await importFolder(db, fixtureFiles(), "Basic_LinkedInDataExport_12-14-2026");
    const n = count(db, "SELECT COUNT(*) AS n FROM interactions");
    const complete = withEdit(
      fixtureFiles(),
      "Connections.csv",
      "Hal,Stub",
      "Ian,New,https://www.linkedin.com/in/test-ian,,Hooli,Engineer,01 Dec 2026\nHal,Stub",
    );
    const res = await importFolder(db, complete, "Complete_LinkedInDataExport_12-15-2026");
    expect(res.status).toBe("imported");
    expect(res.counts.interactions).toBe(0);
    expect(res.counts.newContacts).toBe(1);
    expect(count(db, "SELECT COUNT(*) AS n FROM interactions")).toBe(n);
  });

  test("no profile url gets noprofile key", async () => {
    const { db } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    const finn = db
      .query("SELECT profile_key, profile_url FROM contacts WHERE first_name = 'Finn'")
      .get() as {
      profile_key: string;
      profile_url: string | null;
    };
    expect(finn.profile_key).toMatch(/^noprofile:[0-9a-f]{16}$/);
    expect(finn.profile_url).toBeNull();
  });

  test("rows with no url and no date are skipped", async () => {
    const { db } = freshDb();
    const files = withEdit(
      fixtureFiles(),
      "Connections.csv",
      "Finn,Fixture,,,Umbrella Ltd,Analyst,05 May 2021",
      "Finn,Fixture,,,Umbrella Ltd,Analyst,",
    );
    const res = await importFolder(db, files, "Complete_12-15-2026");
    expect(res.counts.skippedRows).toBe(1);
    expect(res.counts.contacts).toBe(9);
  });

  test("missing required header rolls back with ImportError", async () => {
    const { db } = freshDb();
    const files = withEdit(fixtureFiles(), "messages.csv", '"DATE",', '"WHEN",');
    await expect(importFolder(db, files, "Complete_12-15-2026")).rejects.toBeInstanceOf(
      ImportError,
    );
    expect(count(db, "SELECT COUNT(*) AS n FROM imports")).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM contacts")).toBe(0);
    expect(count(db, "SELECT COUNT(*) AS n FROM meta WHERE key = 'self_url'")).toBe(0);
  });

  test("message and invitation text never stored", async () => {
    const { db, path } = freshDb();
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }));
    const scan = () => {
      for (const p of [path, `${path}-wal`, `${path}-shm`]) {
        if (!existsSync(p)) continue;
        const text = readFileSync(p).toString("latin1");
        expect(text).not.toContain("ROLODEX-SENTINEL-BODY");
        expect(text).not.toContain("ROLODEX-SENTINEL-INVITE");
        expect(text).not.toContain("multi-line body");
        expect(text).not.toContain("Catch up"); // conversation title
      }
    };
    scan();
    db.close();
    scan();
  });
});
