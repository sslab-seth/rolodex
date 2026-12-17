export interface Column {
  key: string;
  header: string;
}

const MAX_CELL = 40;

function cell(v: unknown): string {
  let s: string;
  if (v === null || v === undefined) s = "";
  else if (Array.isArray(v)) s = v.join(", ");
  else s = String(v);
  s = s.replace(/\s+/g, " ");
  const chars = [...s];
  return chars.length > MAX_CELL ? `${chars.slice(0, MAX_CELL - 1).join("")}…` : s;
}

/** Plain aligned text table: no colors, no dependencies. Cells truncate at 40 characters. */
export function printTable(rows: Record<string, unknown>[], columns: Column[]): string {
  const grid = [
    columns.map((c) => c.header),
    ...rows.map((r) => columns.map((c) => cell(r[c.key]))),
  ];
  const widths = columns.map((_, i) =>
    Math.max(...grid.map((line) => [...(line[i] as string)].length)),
  );
  const render = (line: string[]) =>
    line
      .map((s, i) =>
        i === line.length - 1 ? s : s + " ".repeat((widths[i] as number) - [...s].length),
      )
      .join("  ")
      .trimEnd();
  const out = [render(grid[0] as string[]), render(widths.map((w) => "-".repeat(w)))];
  for (const line of grid.slice(1)) out.push(render(line));
  return `${out.join("\n")}\n`;
}

/** Pretty JSON with a trailing newline. */
export function printJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
