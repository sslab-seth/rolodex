// Seeded generator for synthetic LinkedIn exports. All names and URLs are fake.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { zipSync } from "fflate";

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
}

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
  for (let i = 0; i < opts.messages && people.length > 0; i++) {
    const p = pick(people);
    const out = rnd() < 0.5;
    const ts = `${2018 + Math.floor(rnd() * 8)}-${pad(1 + Math.floor(rnd() * 12))}-${pad(1 + Math.floor(rnd() * 28))} ${pad(Math.floor(rnd() * 24))}:${pad(Math.floor(rnd() * 60))}:${pad(Math.floor(rnd() * 60))} UTC`;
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
      "1/2/26, 10:00 AM",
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

/** Write files (name -> text or bytes) into a folder, creating it. */
export function writeFolder(dir: string, files: Map<string, string | Uint8Array>): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of files) {
    const full = join(dir, name);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}

/** Build zip bytes from files (name -> text or bytes). */
export function toZip(files: Map<string, string | Uint8Array>): Uint8Array {
  const enc = new TextEncoder();
  const entries: Record<string, Uint8Array> = {};
  for (const [name, body] of files)
    entries[name] = typeof body === "string" ? enc.encode(body) : body;
  return zipSync(entries);
}
