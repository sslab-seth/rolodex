import { describe, expect, test } from "bun:test";
import { parseCsv, readTable } from "../src/core/csv";
import { CsvError, ImportError } from "../src/core/errors";

const enc = (s: string) => new TextEncoder().encode(s);

describe("parseCsv", () => {
  test("parses quoted multi-line fields", () => {
    const rows = parseCsv('a,b\n"line1\nline2, with comma","say ""hi"""\n', "t.csv");
    expect(rows).toEqual([
      ["a", "b"],
      ["line1\nline2, with comma", 'say "hi"'],
    ]);
  });

  test("handles BOM and CRLF", () => {
    expect(parseCsv("\uFEFFa,b\r\n1,2\r\n", "t.csv")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  test("treats mid-field quote as literal", () => {
    expect(parseCsv('x"y,z\n', "t.csv")).toEqual([['x"y', "z"]]);
  });

  test("throws CsvError with opening line on unterminated quote", () => {
    let err: unknown;
    try {
      parseCsv('a,b\n1,2\n"open\nmore\nstill open', "t.csv");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CsvError);
    expect((err as CsvError).line).toBe(3);
    expect((err as CsvError).message).not.toContain("still open");
  });

  test("parses non-ASCII cells", () => {
    expect(parseCsv("Chloé,Øre,日本\n", "t.csv")).toEqual([["Chloé", "Øre", "日本"]]);
  });

  test("keeps trailing empty field and last row without newline", () => {
    expect(parseCsv("a,\nb,c", "t.csv")).toEqual([
      ["a", ""],
      ["b", "c"],
    ]);
  });
});

describe("readTable", () => {
  test("finds header after preamble", () => {
    const text =
      'Notes:\n"A paragraph, with commas, inside quotes"\n\nFirst Name,Last Name,URL\nA,B,u\n';
    const t = readTable(enc(text), "Connections.csv", ["first name", "url"]);
    expect(t.headers).toEqual(["first name", "last name", "url"]);
    expect(t.rows).toEqual([{ "first name": "A", "last name": "B", url: "u" }]);
  });

  test("header match is case-insensitive", () => {
    const t = readTable(enc('"CONVERSATION ID","DATE"\n1,2\n'), "messages.csv", [
      "Conversation Id",
      "date",
    ]);
    expect(t.rows[0]).toEqual({ "conversation id": "1", date: "2" });
  });

  test("pads short rows and ignores extra cells", () => {
    const t = readTable(enc("a,b,c\n1\n1,2,3,4\n,,\n"), "t.csv", ["a"]);
    expect(t.rows).toEqual([
      { a: "1", b: "", c: "" },
      { a: "1", b: "2", c: "3" },
    ]);
  });

  test("missing required header throws ImportError naming the header only", () => {
    expect(() => readTable(enc("a,b\nsecret,x\n"), "t.csv", ["a", "zz"])).toThrow(ImportError);
    try {
      readTable(enc("a,b\nsecret,x\n"), "t.csv", ["a", "zz"]);
    } catch (e) {
      expect((e as ImportError).missing).toEqual(["zz"]);
      expect((e as Error).message).not.toContain("secret");
    }
  });
});
