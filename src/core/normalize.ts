import { sha256Hex } from "./hash";

export { sha256Hex } from "./hash";

// Never use Date.parse on LinkedIn strings: its result depends on locale and timezone.

const PROFILE_RE =
  /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/in\/([^/?#\s]+)\/?(?:[?#].*)?$/i;

/** Normalize a LinkedIn profile URL to `linkedin.com/in/<slug>`, or null if unusable. */
export function normalizeProfileUrl(raw: string): string | null {
  const m = PROFILE_RE.exec(raw.trim());
  if (!m?.[1]) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  slug = slug.toLowerCase().normalize("NFC");
  if (slug === "" || /[\s/?#]/.test(slug)) return null;
  return `linkedin.com/in/${slug}`;
}

/** Stable key for a contact without a usable profile URL. */
export function noProfileKey(first: string, last: string, connectedOn: string): string {
  const h = sha256Hex(
    `${first.trim().toLowerCase()}|${last.trim().toLowerCase()}|${connectedOn.trim()}`,
  );
  return `noprofile:${h.slice(0, 16)}`;
}

const LEGAL_SUFFIXES = new Set([
  "inc",
  "llc",
  "ltd",
  "limited",
  "corp",
  "corporation",
  "co",
  "company",
  "plc",
  "gmbh",
  "lp",
  "llp",
]);

/** Normalize a company name for matching: case, punctuation and legal suffixes removed. */
export function normalizeCompany(raw: string): string {
  const s = raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = s === "" ? [] : s.split(" ");
  while (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1] as string)) tokens.pop();
  return tokens.join(" ");
}

export function companyTokens(norm: string): string[] {
  return norm.split(" ").filter((t) => t !== "");
}

const pad = (n: number) => String(n).padStart(2, "0");

function validYmd(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** `07 Dec 2026` -> `2026-12-07`. */
export function parseDayMonYear(s: string): string | null {
  const m = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(s.trim());
  if (!m) return null;
  const mon = MONTHS[(m[2] as string).toLowerCase()];
  if (!mon) return null;
  return validYmd(Number(m[3]), mon, Number(m[1]));
}

/** `2026-12-14 15:26:56 UTC` or `2025/08/31 20:34:44 UTC` -> ISO `...Z`. */
export function parseUtcTimestamp(s: string): string | null {
  const m = /^(\d{4})[-/](\d{2})[-/](\d{2}) (\d{2}):(\d{2}):(\d{2})(?: UTC)?$/.exec(s.trim());
  if (!m) return null;
  const date = validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const se = Number(m[6]);
  if (!date || h > 23 || mi > 59 || se > 59) return null;
  return `${date}T${m[4]}:${m[5]}:${m[6]}Z`;
}

/** `10/12/26, 3:45 PM` or `12/7/26` -> `YYYY-MM-DD` (two-digit years are 20xx). */
export function parseUsShortDate(s: string): string | null {
  const m =
    /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})(?:,? \d{1,2}:\d{2}(?::\d{2})? ?(?:[AaPp][Mm])?)?$/.exec(
      s.trim(),
    );
  if (!m) return null;
  let y = Number(m[3]);
  if ((m[3] as string).length === 2) y += 2000;
  return validYmd(y, Number(m[1]), Number(m[2]));
}

/** `..._12-15-2026...` -> `2026-12-15`. */
export function exportDateFromName(name: string): string | null {
  const m = /(?:^|[^\d])(\d{2})-(\d{2})-(\d{4})(?!\d)/.exec(name);
  if (!m) return null;
  return validYmd(Number(m[3]), Number(m[1]), Number(m[2]));
}

/** Validate a `YYYY-MM-DD` string. */
export function parseIsoDate(s: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (!m) return null;
  return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** A contact's name as shown: first and last, else the profile URL. */
export const displayName = (first: string | null, last: string | null, url: string | null) =>
  [first, last].filter((s) => s && s.trim() !== "").join(" ") || url || "(unnamed)";

/**
 * A full name for matching: NFC, lowercased for any script, spaces collapsed.
 * Accents are kept: "Zoe" and "Zoë" are different names.
 */
export const nameKey = (first: string | null, last: string | null): string =>
  `${first ?? ""} ${last ?? ""}`
    .normalize("NFC")
    .toLocaleLowerCase("und")
    .replace(/\s+/g, " ")
    .trim();
