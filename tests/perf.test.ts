import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { addTarget, importExport, lostTouch, openExport, reconnectList } from "../src/core/bun";
import { generateExport, writeFolder } from "./fixtures/generate";
import { cleanup, count, freshDb, tmpDir } from "./helpers";

afterEach(cleanup);

test.skipIf(process.env.ROLODEX_PERF !== "1")(
  "imports 5000 connections and 20000 messages under 10s",
  async () => {
    const files = generateExport({ seed: 42, connections: 5000, messages: 20000 });
    const dir = writeFolder(join(tmpDir(), "Complete_LinkedInDataExport_12-15-2026"), files);
    const { db } = freshDb();
    const start = performance.now();
    const res = importExport(db, await openExport(dir));
    const ms = performance.now() - start;
    console.log(`perf: import took ${ms.toFixed(0)} ms`);
    expect(res.status).toBe("imported");
    expect(count(db, "SELECT COUNT(*) AS n FROM contacts")).toBe(5000);
    expect(res.counts.interactions).toBeGreaterThan(19000);
    expect(ms).toBeLessThan(10_000);
  },
  30_000,
);

test.skipIf(process.env.ROLODEX_PERF !== "1")(
  "reconnectList on 10000 connections takes no longer than a second, like lostTouch",
  async () => {
    const files = generateExport({ seed: 7, connections: 10000, messages: 40000 });
    const dir = writeFolder(join(tmpDir(), "Complete_LinkedInDataExport_12-15-2026"), files);
    const { db } = freshDb();
    importExport(db, await openExport(dir));
    for (const name of ["Acme", "Globex", "Initech", "Hooli", "Umbrella"]) addTarget(db, name);
    const time = (fn: () => unknown) => {
      const start = performance.now();
      fn();
      return performance.now() - start;
    };
    const lost = time(() => lostTouch(db, { limit: 25 }));
    const reconnect = time(() => reconnectList(db, { today: "2026-12-28", limit: 25 }));
    console.log(`perf: lostTouch ${lost.toFixed(0)} ms, reconnectList ${reconnect.toFixed(0)} ms`);
    expect(lost).toBeLessThan(1000);
    expect(reconnect).toBeLessThan(1000);
  },
  60_000,
);
