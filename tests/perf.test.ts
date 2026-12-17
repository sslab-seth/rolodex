import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { importExport, openExport } from "../src/core/index";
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
