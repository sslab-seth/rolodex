import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { openExport } from "../src/core/bun";
import { createSha256, sha256Hex } from "../src/core/hash";
import {
  importExport,
  lostTouch,
  migrate,
  RolodexError,
  SCHEMA_VERSION,
  type SqlDatabase,
  show,
  stats,
  where,
  whoAt,
} from "../src/core/index";
import { openDb as openNodeDb } from "../src/core/node";
import { bunDb, cleanup, FIXTURE_DATE, FIXTURE_DIR, tmpDir, wasmDb } from "./helpers";

afterEach(() => {
  for (const db of nodeDbs.splice(0)) {
    try {
      db.close();
    } catch {
      // already closed
    }
  }
  cleanup();
});

const makeBun = async (): Promise<SqlDatabase> => bunDb().db;
const nodeDbs: SqlDatabase[] = [];
const makeNode = async (): Promise<SqlDatabase> => {
  const db = openNodeDb(join(tmpDir(), "data", "rolodex.db"));
  nodeDbs.push(db);
  return db;
};
const makeWasm = (): Promise<SqlDatabase> => wasmDb();

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const INSERT_META = "INSERT INTO meta (key, value) VALUES ($k, $v)";

describe.each([
  ["bun", makeBun],
  ["node", makeNode],
  ["wasm", makeWasm],
] as const)("%s adapter", (_name, make) => {
  test("get returns null for no row", async () => {
    const db = await make();
    expect(db.get("SELECT value FROM meta WHERE key = $k", { k: "missing" })).toBeNull();
    expect(db.get("SELECT 1 AS one WHERE 0")).toBeNull();
  });

  test("get/all bind bare keys", async () => {
    const db = await make();
    db.run(INSERT_META, { k: "a", v: "1" });
    db.run(INSERT_META, { k: "b", v: "2" });
    expect(plain(db.get("SELECT value FROM meta WHERE key = $k", { k: "b" }))).toEqual({
      value: "2",
    });
    const rows = db.all<{ key: string }>(
      "SELECT key FROM meta WHERE key IN ($x, $y) ORDER BY key",
      { x: "a", y: "b" },
    );
    expect(rows.map((r) => r.key)).toEqual(["a", "b"]);
    expect(db.all("SELECT key FROM meta WHERE key = $k", { k: "zzz" })).toEqual([]);
  });

  test("run reports changes", async () => {
    const db = await make();
    expect(db.run(INSERT_META, { k: "a", v: "1" }).changes).toBe(1);
    const ignore = "INSERT OR IGNORE INTO meta (key, value) VALUES ($k, $v)";
    expect(db.run(ignore, { k: "a", v: "2" }).changes).toBe(0);
    expect(db.run(ignore, { k: "b", v: "2" }).changes).toBe(1);
    expect(db.run("UPDATE meta SET value = 'x' WHERE key IN ('a', 'b')").changes).toBe(2);
  });

  test("RETURNING id via get", async () => {
    const db = await make();
    const sql = `INSERT INTO imports (sha256, source_name, kind, export_date, imported_at, counts)
                 VALUES ($sha, 'n', 'basic', '2026-12-15', 't', '{}') RETURNING id`;
    const a = db.get<{ id: number }>(sql, { sha: "a" });
    const b = db.get<{ id: number }>(sql, { sha: "b" });
    expect(typeof a?.id).toBe("number");
    expect(b?.id).toBe((a?.id as number) + 1);
  });

  test("transaction commits and returns value", async () => {
    const db = await make();
    const out = db.transaction(() => {
      db.run(INSERT_META, { k: "t", v: "1" });
      return 42;
    });
    expect(out).toBe(42);
    expect(plain(db.get("SELECT value FROM meta WHERE key = 't'"))).toEqual({ value: "1" });
  });

  test("transaction rolls back on throw and rethrows the same error", async () => {
    const db = await make();
    const boom = new Error("boom");
    let caught: unknown;
    try {
      db.transaction(() => {
        db.run(INSERT_META, { k: "t", v: "1" });
        throw boom;
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBe(boom);
    expect(db.get("SELECT value FROM meta WHERE key = 't'")).toBeNull();
    // The connection is usable for a new transaction afterwards.
    db.transaction(() => db.run(INSERT_META, { k: "u", v: "2" }));
    expect(db.get("SELECT 1 FROM meta WHERE key = 'u'")).not.toBeNull();
  });

  test("statement reused after a throwing get", async () => {
    const db = await make();
    const sql = "INSERT INTO meta (key, value) VALUES ($k, $v) RETURNING key";
    expect(plain(db.get(sql, { k: "a", v: "1" }))).toEqual({ key: "a" });
    expect(() => db.get(sql, { k: "a", v: "1" })).toThrow(/UNIQUE/);
    expect(plain(db.get(sql, { k: "b", v: "2" }))).toEqual({ key: "b" });
    // No read transaction left open by the failed statement.
    db.transaction(() => db.run(INSERT_META, { k: "c", v: "3" }));
    expect(
      db.get<{ n: number }>("SELECT COUNT(*) AS n FROM meta WHERE key IN ('a','b','c')")?.n,
    ).toBe(3);
  });

  test("json_each bound param", async () => {
    const db = await make();
    const rows = db.all<{ value: string }>("SELECT value FROM json_each($list) ORDER BY value", {
      list: JSON.stringify(["globex", "acme"]),
    });
    expect(rows.map((r) => r.value)).toEqual(["acme", "globex"]);
  });

  test("foreign_keys on", async () => {
    const db = await make();
    expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")?.foreign_keys).toBe(1);
    expect(() =>
      db.run(
        `INSERT INTO interactions (contact_id, kind, direction, occurred_at, source_key, import_id)
         VALUES (999, 'message', 'in', 't', 'k', 999)`,
      ),
    ).toThrow(/FOREIGN KEY/);
  });

  test("close finalizes; later call throws", async () => {
    const db = await make();
    db.get("SELECT 1 AS one");
    db.close();
    expect(() => db.get("SELECT 1 AS one")).toThrow();
  });

  test("migrate is idempotent and refuses newer schema", async () => {
    const db = await make();
    migrate(db);
    migrate(db);
    expect(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    db.exec("PRAGMA user_version = 99");
    let err: unknown;
    try {
      migrate(db);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RolodexError);
    expect((err as RolodexError).code).toBe("SCHEMA_TOO_NEW");
  });
});

test("sha256Hex matches node:crypto", () => {
  const big = new Uint8Array(1024 * 1024);
  for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
  for (const input of ["linkedin.com/in/test-ada", "chloé|ü", "", big]) {
    expect(sha256Hex(input)).toBe(createHash("sha256").update(input).digest("hex"));
  }
  const inc = createSha256();
  const ref = createHash("sha256");
  for (const part of ["Connections.csv", "\0", big, "\0", "chloé"]) {
    inc.update(part);
    ref.update(part);
  }
  expect(inc.hex()).toBe(ref.digest("hex"));
});

test("bun, node and wasm give identical results for the fixture", async () => {
  const now = new Date("2026-12-17T12:00:00Z");
  const dump = async (db: SqlDatabase) => {
    importExport(db, await openExport(FIXTURE_DIR, { exportDate: FIXTURE_DATE }), now);
    return JSON.stringify({
      stats: stats(db),
      where: where(db),
      lostTouch: lostTouch(db, { now, minDays: 30 }),
      whoAcme: whoAt(db, "Acme"),
      whoGlobex: whoAt(db, "Globex"),
      show: show(db, "Ada"),
      tables: ["contacts", "employment_observations", "interactions", "imports"].map((t) =>
        db.all(`SELECT * FROM ${t} ORDER BY id`),
      ),
    });
  };
  const a = await dump(await makeBun());
  expect(await dump(await makeNode())).toBe(a);
  expect(await dump(await makeWasm())).toBe(a);
  expect(a).toContain("Acme");
});
