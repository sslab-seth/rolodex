import { describe, expect, test } from "bun:test";
import sqlite3InitModule, { type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import { openBrowserDb } from "../src/core/browser";
import { RolodexError, SCHEMA_VERSION } from "../src/core/index";

// Bun loads the node build of SQLite WASM, which has no opfs-sahpool VFS.
const node = await sqlite3InitModule();

/** The node build plus an `installOpfsSAHPoolVfs` that rejects like a pool held by another tab. */
function rejecting(): { sqlite3: Sqlite3Static; calls: () => number } {
  let calls = 0;
  const sqlite3 = Object.create(node) as Sqlite3Static;
  sqlite3.installOpfsSAHPoolVfs = async () => {
    calls++;
    throw new Error("NoModificationAllowedError: secret-driver-detail");
  };
  return { sqlite3, calls: () => calls };
}

describe("openBrowserDb", () => {
  test("falls back to memory when OPFS VFS is absent", async () => {
    expect(typeof node.installOpfsSAHPoolVfs).not.toBe("function");
    const b = await openBrowserDb({ sqlite3: node });
    expect(b.storage).toBe("memory");
    await b.destroy();
  });

  test("falls back to memory when install rejects", async () => {
    const { sqlite3, calls } = rejecting();
    const b = await openBrowserDb({ sqlite3 });
    expect(calls()).toBe(1);
    expect(b.storage).toBe("memory");
    await b.destroy();
  });

  test("fallback:false throws STORAGE_UNAVAILABLE without the driver message", async () => {
    const { sqlite3 } = rejecting();
    let err: unknown;
    try {
      await openBrowserDb({ sqlite3, fallback: false });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RolodexError);
    const r = err as RolodexError;
    expect(r.code).toBe("STORAGE_UNAVAILABLE");
    expect(r.message).not.toContain("secret-driver-detail");
    expect(String((r.cause as Error).message)).toContain("secret-driver-detail");

    // Same when the VFS is missing entirely.
    await expect(openBrowserDb({ sqlite3: node, fallback: false })).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
    });
  });

  test("a failed open never deletes stored data", async () => {
    const seen: unknown[] = [];
    const sqlite3 = Object.create(node) as Sqlite3Static;
    sqlite3.installOpfsSAHPoolVfs = async (opts) => {
      seen.push(opts);
      throw new Error("locked");
    };
    await expect(openBrowserDb({ sqlite3, fallback: false })).rejects.toThrow();
    expect(seen).toEqual([{ name: "rolodex-sahpool", preserveOnInitFailure: true }]);
  });

  test("memory:true never calls install", async () => {
    const { sqlite3, calls } = rejecting();
    const b = await openBrowserDb({ sqlite3, memory: true, fallback: false });
    expect(calls()).toBe(0);
    expect(b.storage).toBe("memory");
    await b.destroy();
  });

  test("opened DB is migrated", async () => {
    const b = await openBrowserDb({ sqlite3: node });
    expect(b.db.get<{ user_version: number }>("PRAGMA user_version")?.user_version).toBe(
      SCHEMA_VERSION,
    );
    expect(b.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM contacts")?.n).toBe(0);
    await b.destroy();
  });

  test("destroy closes", async () => {
    const b = await openBrowserDb({ sqlite3: node });
    await b.destroy();
    expect(() => b.db.get("SELECT 1")).toThrow();
  });

  test("default init loads the module itself", async () => {
    const b = await openBrowserDb();
    expect(b.storage).toBe("memory");
    await b.destroy();
  });
});
