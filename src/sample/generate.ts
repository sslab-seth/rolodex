// Seeded generator for synthetic LinkedIn exports. All names and URLs are fake.
// Portable: used by the web app's sample data and by the tests.
import { zipSync } from "fflate";
import { addDays, cleanDay } from "../core/outreach";

export const SELF_URL = "https://www.linkedin.com/in/test-self";

/** mulberry32: small seeded PRNG. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  "Ada",
  "Ben",
  "Cara",
  "Dev",
  "Eli",
  "Fay",
  "Gus",
  "Hana",
  "Ivo",
  "Jun",
  "Kai",
  "Lea",
];
const LAST = ["Example", "Sample", "Demo", "Fixture", "Mock", "Stub", "Placeholder", "Testcase"];
const COMPANIES = [
  "Acme, Inc.",
  "Globex Corporation",
  "Initech LLC",
  "Umbrella Ltd",
  "Hooli",
  "Vandelay Industries",
  "Stark & Sons",
  "Wayne Enterprises",
];
const TITLES = ["Engineer", "Designer", "Product Manager", "Recruiter", "Analyst", "Director"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const q = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
const line = (cells: string[]) => cells.map(q).join(",");
const pad = (n: number) => String(n).padStart(2, "0");

export interface GenerateOptions {
  seed: number;
  connections: number;
  messages: number;
  /** Blank Email, Company and Position, like post-2026-12-20 exports. */
  thin?: boolean;
  /**
   * `YYYY-MM-DD`, the day the export is dated (F-234). With it, each person's messages fall in
   * one time-apart band counted back from this day, so every bucket has people in it. Without
   * it, the output is exactly as before: tests rely on its fixed dates.
   */
  anchor?: string;
}

/**
 * Last-message bands with an anchor, in days before it: [from, to). The weights add up to 100;
 * `null` is "no messages".
 */
const BANDS: { weight: number; days: [number, number] | null }[] = [
  { weight: 15, days: [0, 30] },
  { weight: 15, days: [30, 90] },
  { weight: 15, days: [90, 180] },
  { weight: 15, days: [180, 365] },
  { weight: 25, days: [365, 2000] },
  { weight: 15, days: null },
];

/** The anchor's day of the export file name, `MM-DD-YYYY`, as LinkedIn names it. */
export const exportNameDay = (anchor: string): string => {
  const [y, m, d] = cleanDay(anchor).split("-");
  return `${m}-${d}-${y}`;
};

/** File name -> CSV text. */
export function generateExport(opts: GenerateOptions): Map<string, string> {
  const rnd = mulberry32(opts.seed);
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)] as T;
  const people: { first: string; last: string; url: string }[] = [];

  const conn = [
    "Notes:",
    '"Synthetic export, generated for tests."',
    "",
    "First Name,Last Name,URL,Email Address,Company,Position,Connected On",
  ];
  for (let i = 0; i < opts.connections; i++) {
    const first = pick(FIRST);
    const last = pick(LAST);
    const url = `https://www.linkedin.com/in/test-gen-${i}`;
    people.push({ first, last, url });
    const company = pick(COMPANIES);
    const title = pick(TITLES);
    const date = `${pad(1 + Math.floor(rnd() * 28))} ${pick(MONTHS)} ${2015 + Math.floor(rnd() * 11)}`;
    const email = rnd() < 0.2 ? `gen${i}@example.com` : "";
    conn.push(
      opts.thin
        ? line([first, last, url, "", "", "", date])
        : line([first, last, url, email, company, title, date]),
    );
  }

  const msg = [
    line([
      "CONVERSATION ID",
      "CONVERSATION TITLE",
      "FROM",
      "SENDER PROFILE URL",
      "TO",
      "RECIPIENT PROFILE URLS",
      "DATE",
      "SUBJECT",
      "CONTENT",
      "FOLDER",
      "ATTACHMENTS",
    ]),
  ];
  const anchor = opts.anchor === undefined ? null : cleanDay(opts.anchor);
  // With an anchor, draw from a second generator so the connections above stay as they were.
  const dated = anchor === null ? null : datedMessages(people, opts.messages, anchor, opts.seed);
  for (let i = 0; i < opts.messages && people.length > 0; i++) {
    let p: { first: string; last: string; url: string };
    let out: boolean;
    let ts: string;
    if (dated) {
      const m = dated[i];
      if (!m) break;
      ({ p, out, ts } = m);
    } else {
      p = pick(people);
      out = rnd() < 0.5;
      ts = `${2018 + Math.floor(rnd() * 8)}-${pad(1 + Math.floor(rnd() * 12))}-${pad(1 + Math.floor(rnd() * 28))} ${pad(Math.floor(rnd() * 24))}:${pad(Math.floor(rnd() * 60))}:${pad(Math.floor(rnd() * 60))} UTC`;
    }
    const name = `${p.first} ${p.last}`;
    msg.push(
      line([
        `gen-conv-${i % Math.max(1, Math.floor(opts.messages / 4))}`,
        "",
        out ? "Test Self" : name,
        out ? SELF_URL : p.url,
        out ? name : "Test Self",
        out ? p.url : SELF_URL,
        ts,
        "",
        "Synthetic body,\nsecond line",
        "INBOX",
        "",
      ]),
    );
  }

  const inv = [
    "From,To,Sent At,Message,Direction,inviterProfileUrl,inviteeProfileUrl",
    line([
      "Test Self",
      "Someone",
      anchor === null ? "1/2/26, 10:00 AM" : invitationDay(addDays(anchor, -2500)),
      "",
      "OUTGOING",
      SELF_URL,
      "https://www.linkedin.com/in/test-gen-0",
    ]),
  ];

  return new Map([
    ["Connections.csv", `${conn.join("\n")}\n`],
    ["messages.csv", `${msg.join("\n")}\n`],
    ["Invitations.csv", `${inv.join("\n")}\n`],
  ]);
}

/** `M/D/YY, 10:00 AM`, as Invitations.csv writes a day. Long before any band, so it moves no one. */
function invitationDay(day: string): string {
  const [y, m, d] = day.split("-");
  return `${Number(m)}/${Number(d)}/${(y as string).slice(2)}, 10:00 AM`;
}

type Dated = { p: { first: string; last: string; url: string }; out: boolean; ts: string };

/**
 * Messages dated back from `anchor` (F-234): each person draws a band once, and every message
 * with them falls inside it, so their newest one does too. Everyone with a band gets at least
 * one message, then the rest go at random among them. Sorted oldest first, as an export is.
 */
function datedMessages(
  people: { first: string; last: string; url: string }[],
  count: number,
  anchor: string,
  seed: number,
): Dated[] {
  const rnd = mulberry32(seed ^ 0x5a17d);
  const band = (): [number, number] | null => {
    let r = rnd() * 100;
    for (const b of BANDS) {
      if (r < b.weight) return b.days;
      r -= b.weight;
    }
    return null;
  };
  const banded = people
    .map((p) => ({ p, days: band() }))
    .filter((x): x is { p: (typeof people)[number]; days: [number, number] } => x.days !== null);
  if (banded.length === 0) return [];
  const one = (x: (typeof banded)[number]): Dated & { at: string } => {
    const [from, to] = x.days;
    const day = addDays(anchor, -(from + Math.floor(rnd() * (to - from))));
    const at = `${day} ${pad(Math.floor(rnd() * 24))}:${pad(Math.floor(rnd() * 60))}:${pad(Math.floor(rnd() * 60))}`;
    return { p: x.p, out: rnd() < 0.5, ts: `${at} UTC`, at };
  };
  const out = banded.slice(0, count).map(one);
  while (out.length < count) {
    out.push(one(banded[Math.floor(rnd() * banded.length)] as (typeof banded)[number]));
  }
  out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return out.map(({ p, out: o, ts }) => ({ p, out: o, ts }));
}

/** Build zip bytes from files (name -> text or bytes). */
export function toZip(files: Map<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const entries: Record<string, Uint8Array> = {};
  for (const [name, body] of files)
    entries[name] = typeof body === "string" ? enc.encode(body) : body;
  return zipSync(entries);
}
