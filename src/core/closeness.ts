// How close a person's job title is to the role the user is after (F-210). Word-based on
// purpose: every rank comes with a reason the user can read and check. No fuzzy matching.
import { UsageError } from "./errors";
import { MAX_ROLE_CHARS, oneLine } from "./roles";

export type Closeness = "same" | "related" | "different" | "unknown";

const SYNONYMS: Record<string, string> = {
  developer: "engineer",
  dev: "engineer",
  eng: "engineer",
  engineering: "engineer",
  programmer: "engineer",
  swe: "software engineer",
  sde: "software engineer",
  pm: "product manager",
  ux: "design",
  ui: "design",
  designer: "design",
  recruiter: "recruiting",
  recruitment: "recruiting",
  talent: "recruiting",
  marketer: "marketing",
  analyst: "analytics",
  analysis: "analytics",
  scientist: "science",
};
const STOP = new Set(["of", "and", "the", "for", "to", "in", "at", "a", "an"]);
/** Ignored when comparing: "Senior Product Manager" is a Product Manager. */
const SENIORITY = new Set([
  "senior",
  "sr",
  "staff",
  "principal",
  "lead",
  "junior",
  "jr",
  "associate",
  "intern",
  "i",
  "ii",
  "iii",
  "iv",
]);
/** A title with one of these may be someone who hires. They still count as words. */
const LEADS = new Set(["head", "chief", "manager", "mgr", "director", "vp", "vice", "president"]);

/** A title's words: accents dropped, lowercase, synonyms mapped, stop words gone. */
export function roleWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .flatMap((w) => (SYNONYMS[w] ?? w).split(" "))
    .filter((w) => !STOP.has(w));
}

const withoutSeniority = (words: string[]) => words.filter((w) => !SENIORITY.has(w));

/** Whether a title has any words at all. A missing or punctuation-only title has none. */
export const hasTitleWords = (title: string | null): boolean =>
  title !== null && roleWords(title).length > 0;

/**
 * How close `title` is to `wanted`. `same`: the title, joined without seniority words or
 * spaces, contains the wanted role joined the same way (this covers CJK titles with no
 * spaces), or holds every wanted word. `related`: one word in common. `lead`: the title
 * names a manager, director, head, VP or chief.
 */
export function closeness(
  wanted: string,
  title: string | null,
): { level: Closeness; lead: boolean } {
  const words = title === null ? [] : roleWords(title);
  if (words.length === 0) return { level: "unknown", lead: false };
  const lead = words.some((w) => LEADS.has(w));
  const want = withoutSeniority(roleWords(wanted));
  if (want.length === 0) return { level: "unknown", lead };
  const fn = withoutSeniority(words);
  if (fn.join("").includes(want.join(""))) return { level: "same", lead };
  const have = new Set(fn);
  const shared = want.filter((w) => have.has(w)).length;
  return { level: shared === want.length ? "same" : shared > 0 ? "related" : "different", lead };
}

/** The role the user is after, on one line, or null when blank. */
export function cleanRole(raw: string): string | null {
  const s = oneLine(raw);
  if (s === "") return null;
  if (s.length > MAX_ROLE_CHARS) throw new UsageError("role is too long", "ROLE_TOO_LONG");
  if (roleWords(s).length === 0) throw new UsageError("role has no words in it", "ROLE_EMPTY");
  return s;
}
