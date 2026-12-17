import { expect, test } from "bun:test";
import { printJson, printTable } from "../src/cli/format";

test("aligns columns", () => {
  const out = printTable(
    [
      { a: "x", b: 1 },
      { a: "longer", b: null },
    ],
    [
      { key: "a", header: "A" },
      { key: "b", header: "B" },
    ],
  );
  expect(out).toBe("A       B\n------  -\nx       1\nlonger\n");
});

test("truncates long cells", () => {
  const out = printTable([{ a: "y".repeat(60) }], [{ key: "a", header: "A" }]);
  const last = out.trimEnd().split("\n").at(-1) as string;
  expect([...last].length).toBe(40);
  expect(last.endsWith("…")).toBe(true);
});

test("arrays join and json has trailing newline", () => {
  expect(printTable([{ t: ["a", "b"] }], [{ key: "t", header: "T" }])).toContain("a, b");
  expect(printJson({ a: 1 })).toBe('{\n  "a": 1\n}\n');
});
