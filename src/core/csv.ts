import { CsvError, ImportError } from "./errors";

/**
 * RFC 4180 parser. A quote opens a quoted field only at the start of a field;
 * a quote anywhere else is literal. Accepts CRLF or LF and strips a BOM.
 * Errors carry a line number, never cell content.
 */
export function parseCsv(text: string, file: string): string[][] {
  const rows: string[][] = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  let line = 1;
  let row: string[] = [];
  let field = "";
  let atFieldStart = true;
  let rowHasContent = false;

  const endField = () => {
    row.push(field);
    field = "";
    atFieldStart = true;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
    rowHasContent = false;
  };

  while (i < n) {
    const ch = text[i] as string;
    if (atFieldStart && ch === '"') {
      const openLine = line;
      i++;
      let closed = false;
      let start = i;
      while (i < n) {
        const c = text.charCodeAt(i);
        if (c === 34 /* " */) {
          if (text.charCodeAt(i + 1) === 34) {
            field += text.slice(start, i + 1);
            i += 2;
            start = i;
            continue;
          }
          field += text.slice(start, i);
          i++;
          closed = true;
          break;
        }
        if (c === 10 /* \n */) line++;
        i++;
      }
      if (!closed) throw new CsvError("unterminated quoted field", file, openLine);
      atFieldStart = false;
      rowHasContent = true;
      continue;
    }
    if (ch === ",") {
      endField();
      rowHasContent = true;
      i++;
      continue;
    }
    if (ch === "\r" && text[i + 1] === "\n") {
      i++;
      continue;
    }
    if (ch === "\n") {
      endRow();
      line++;
      i++;
      continue;
    }
    field += ch;
    atFieldStart = false;
    rowHasContent = true;
    i++;
  }
  if (rowHasContent || field !== "" || row.length > 0) endRow();
  return rows;
}

export interface Table {
  headers: string[];
  rows: Record<string, string>[];
}

const normHeader = (h: string) => h.trim().toLowerCase();

/**
 * Decode, parse and find the header row: the first row within `maxScan` rows
 * that contains every `required` header (case-insensitive). Records are keyed
 * by the lowercase, trimmed header.
 */
export function readTable(
  bytes: Uint8Array,
  file: string,
  required: string[],
  opts: { maxScan?: number } = {},
): Table {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const all = parseCsv(text, file);
  const maxScan = opts.maxScan ?? 20;
  const want = required.map(normHeader);

  let headerIdx = -1;
  for (let r = 0; r < Math.min(maxScan, all.length); r++) {
    const set = new Set((all[r] ?? []).map(normHeader));
    if (want.every((h) => set.has(h))) {
      headerIdx = r;
      break;
    }
  }
  if (headerIdx < 0) {
    // Report which required headers the most likely header row lacks.
    let best: string[] = want;
    for (let r = 0; r < Math.min(maxScan, all.length); r++) {
      const set = new Set((all[r] ?? []).map(normHeader));
      const missing = want.filter((h) => !set.has(h));
      if (missing.length < best.length) best = missing;
    }
    throw new ImportError(file, best);
  }

  const headers = (all[headerIdx] ?? []).map(normHeader);
  const rows: Record<string, string>[] = [];
  for (let r = headerIdx + 1; r < all.length; r++) {
    const cells = all[r] ?? [];
    if (cells.every((c) => c.trim() === "")) continue;
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const key = headers[c] as string;
      if (key === "" || key in rec) continue;
      rec[key] = cells[c] ?? "";
    }
    rows.push(rec);
  }
  return { headers, rows };
}

/**
 * One CSV cell for a file the user opens in a spreadsheet. Export text is untrusted: a cell that
 * starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a
 * spreadsheet shows it as text and never runs it as a formula. Then RFC 4180 quoting: quotes
 * around a cell with a comma, a quote or a line break, and quotes doubled.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * A CSV file: a UTF-8 byte order mark (so Excel reads accents), a header row, CRLF line ends.
 * Every cell goes through `csvCell`.
 */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const line = (cells: (string | number | null)[]) => cells.map(csvCell).join(",");
  return `\uFEFF${[line(header), ...rows.map(line)].join("\r\n")}\r\n`;
}
