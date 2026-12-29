import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { importExport, openExportBytes, timeApart } from "../src/core/index";
import { exportNameDay, generateExport, toZip } from "../src/sample/generate";
import { cleanup, freshDb } from "./helpers";

afterEach(cleanup);

const hash = (files: Map<string, string>) => {
  const h = createHash("sha256");
  for (const [k, v] of files) h.update(`${k}\n${v}\n`);
  return h.digest("hex");
};

const ANCHOR = "2026-12-29";

/** Every message date (`YYYY-MM-DD`) in a generated messages.csv. */
const messageDays = (files: Map<string, string>) =>
  [...(files.get("messages.csv") ?? "").matchAll(/(\d{4}-\d{2}-\d{2}) \d{2}:\d{2}:\d{2} UTC/g)].map(
    (m) => m[1] as string,
  );

describe("generateExport (F-234)", () => {
  test("without an anchor the output is byte for byte as before", () => {
    // Hashes taken before F-234: tests rely on the fixed dates.
    expect(hash(generateExport({ seed: 203, connections: 180, messages: 700 }))).toBe(
      "dd874a16a7bdf4aa2d5101476f9659dcbf9c169dba0c1dd6cbf1c44cc7b48f20",
    );
    expect(hash(generateExport({ seed: 7, connections: 50, messages: 120, thin: true }))).toBe(
      "da03794bd5c49f7fbaa00abef997b073f958438158ad52f5b48cc2d2239cffc2",
    );
  });

  test("with an anchor the connections are the same, and no message is after it", () => {
    const plain = generateExport({ seed: 203, connections: 180, messages: 700 });
    const dated = generateExport({ seed: 203, connections: 180, messages: 700, anchor: ANCHOR });
    expect(dated.get("Connections.csv")).toBe(plain.get("Connections.csv") as string);
    const days = messageDays(dated);
    expect(days).toHaveLength(700);
    expect(days.every((d) => d <= ANCHOR)).toBe(true);
    expect([...days].sort()).toEqual(days); // oldest first
    expect(exportNameDay(ANCHOR)).toBe("12-29-2026");
  });

  test("with an anchor every time-apart bucket has people, and some have no date", async () => {
    const { db } = freshDb();
    const files = generateExport({ seed: 203, connections: 180, messages: 700, anchor: ANCHOR });
    const src = await openExportBytes(
      toZip(files),
      `Complete_LinkedInDataExport_${exportNameDay(ANCHOR)}.zip`,
    );
    expect(src.exportDate).toBe(ANCHOR);
    importExport(db, src);
    const t = timeApart(db, { today: ANCHOR });
    for (const c of t.counts) expect(c.count, `bucket ${c.minDays}`).toBeGreaterThan(0);
    const at365 = t.counts.find((c) => c.minDays === 365)?.count ?? 0;
    expect(at365).toBeLessThan(t.known);
    expect(t.known).toBeLessThan(180);
  });
});
