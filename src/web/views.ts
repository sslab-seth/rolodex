// Routes, wording and page rendering. Export text is untrusted: every string
// reaches the page as a text node or a checked attribute, never as HTML.

import { MAX_PASTE_CHARS } from "../core/fillcompany";
import type {
  CompanyCandidate,
  ContactDetail,
  DataSummary,
  Everyone,
  FillInList,
  FillInRow,
  ImportResult,
  LastInTouch,
  NameMatches,
  RestoreResult,
  Stats,
  TimeApart,
  TimeApartBucket,
  WhereResult,
} from "../core/index";
import { nameKey } from "../core/normalize";
import { MAX_NOTE_CHARS } from "../core/notes";
import { MAX_HOW_KNOWN_CHARS, MAX_NAME_CHARS, type MergeSuggestion } from "../core/people";
import { isThin } from "../core/queries";
import { MAX_ROLE_CHARS } from "../core/roles";
import { formatBytes } from "../core/yourdata";
import { AppError } from "./client";
import type { PersonAt, SearchResult, Source } from "./protocol";

// --- Routes ---

export type Page =
  | { name: "home" }
  | { name: "fill" }
  | { name: "fillCompany"; company: string }
  | { name: "data" }
  | { name: "company"; company: string }
  | { name: "contact"; contactId: number }
  | { name: "search"; text: string }
  | { name: "add"; text: string }
  /** Everyone (F-235): 1-based page, and the filter ("" for none). */
  | { name: "people"; page: number; filter: string };

export interface Route {
  source: Source;
  page: Page;
}

/**
 * `#/`, `#/fill`, `#/fill/<company>`, `#/data`, `#/company/<name>`, `#/contact/<id>`, `#/search/<text>`,
 * `#/add` and `#/add/<name>` (the name prefilled), `#/people`, `#/people/<page>` and
 * `#/people/<page>/<filter>` (F-235), each also under `#/sample/`. The source
 * is in the address because contact ids differ between the two databases: Back and reload
 * must not open the wrong person. Anything else, such as an old `#/targets`, `#/outreach` or
 * `#/application/<id>` (F-230), is that source's dashboard, so a bookmark still opens.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  const source: Source = parts[0] === "sample" ? "sample" : "mine";
  if (source === "sample") parts.shift();
  const home: Route = { source, page: { name: "home" } };
  const [name, raw] = parts;
  if ((name === "fill" || name === "data") && !raw) return { source, page: { name } };
  if (name === "add" && !raw && parts.length <= 2) return { source, page: { name, text: "" } };
  if (name === "people") return peopleRoute(source, parts.slice(1)) ?? home;
  if (parts.length !== 2 || !raw) return home;
  let value: string;
  try {
    value = decodeURIComponent(raw).trim();
  } catch {
    return home;
  }
  if (name === "add") return { source, page: { name, text: value } };
  if (value === "") return home;
  if (name === "company") return { source, page: { name, company: value } };
  if (name === "fill") return { source, page: { name: "fillCompany", company: value } };
  if (name === "search") return { source, page: { name, text: value } };
  if (name === "contact" && /^\d{1,15}$/.test(value)) {
    return { source, page: { name, contactId: Number(value) } };
  }
  return home;
}

/** `#/people[/<page>[/<filter>]]`: the page a whole number from 1, the filter any text. */
function peopleRoute(source: Source, rest: string[]): Route | null {
  const [p, f, ...extra] = rest;
  if (extra.length > 0) return null;
  if (p === undefined || p === "")
    return f === undefined ? { source, page: { name: "people", page: 1, filter: "" } } : null;
  if (!/^[1-9]\d{0,6}$/.test(p)) return null;
  let filter = "";
  try {
    filter = f === undefined ? "" : decodeURIComponent(f).trim();
  } catch {
    return null;
  }
  return { source, page: { name: "people", page: Number(p), filter } };
}

export function hashFor(source: Source, page: Page): string {
  const base = source === "sample" ? "#/sample/" : "#/";
  switch (page.name) {
    case "home":
      return base;
    case "fill":
      return `${base}fill`;
    case "fillCompany":
      return `${base}fill/${encodeURIComponent(page.company)}`;
    case "data":
      return `${base}data`;
    case "company":
      return `${base}company/${encodeURIComponent(page.company)}`;
    case "contact":
      return `${base}contact/${page.contactId}`;
    case "search":
      return `${base}search/${encodeURIComponent(page.text)}`;
    case "add":
      return page.text === "" ? `${base}add` : `${base}add/${encodeURIComponent(page.text)}`;
    case "people":
      if (page.filter !== "")
        return `${base}people/${page.page}/${encodeURIComponent(page.filter)}`;
      return page.page === 1 ? `${base}people` : `${base}people/${page.page}`;
  }
}

// --- Wording ---

const ERROR_TEXT: Record<string, string> = {
  ARCHIVE_ERROR:
    "That doesn't look like a complete LinkedIn export. Choose the zip LinkedIn sent you, or the unpacked folder with Connections.csv in it.",
  FIRST_INSTALLMENT:
    "This is the first part of your LinkedIn export, and it doesn't include your connections. LinkedIn emails a second, larger export, usually within a day. Add that one when it arrives.",
  CSV_ERROR: "A file in this export is damaged. Try downloading the export again.",
  IMPORT_ERROR:
    "A file in this export doesn't have the columns rolodex expects. LinkedIn may have changed its format.",
  USAGE_ERROR: "Rolodex couldn't use that. Check it and try again.",
  NO_FILES: "There was no file in that. Choose the zip LinkedIn sent you.",
  TOO_MANY: "Add one export at a time.",
  SCHEMA_TOO_NEW:
    "Your saved data was made by a newer version of rolodex. Reload the page to update.",
  NOTE_TOO_LONG: `That note is too long. Notes can have up to ${MAX_NOTE_CHARS.toLocaleString("en-US")} characters.`,
  CONTACT_NOT_FOUND: "This person isn't in your rolodex. They may have been deleted.",
  PERSON_EXISTS: "This person is already in your rolodex.",
  NAME_REQUIRED: "Type a first name or a last name.",
  NAME_TOO_LONG: `A first or last name can have up to ${MAX_NAME_CHARS} characters.`,
  NOT_A_PROFILE_LINK:
    "That isn't a LinkedIn profile link. It looks like linkedin.com/in/their-name. Leave it blank if you don't have one.",
  ONLY_ADDED_BY_YOU:
    "Only people you added can have their LinkedIn link or how you know them changed.",
  MERGE_NOT_ALLOWED: "Only people you added can be merged.",
  HOW_KNOWN_TOO_LONG: `How you know them can have up to ${MAX_HOW_KNOWN_CHARS} characters, together after a merge. Shorten it and try again.`,
  BACKUP_ERROR:
    "That isn't a notes file rolodex can use, or it's damaged. Nothing was changed. Choose the .json file you downloaded from rolodex.",
  BACKUP_TOO_NEW:
    "That notes file was made by a newer version of rolodex. Reload the page to update, then try again.",
  WORKER_FAILED: "Rolodex stopped unexpectedly. Try again, or reload the page.",
  NOT_OPEN: "Rolodex stopped unexpectedly. Try again, or reload the page.",
  BAD_DATE: "Use a date like 2026-12-28.",
  DAY_IN_FUTURE: "That date is after today. Choose today or an earlier day.",
  PASTE_TOO_LARGE: "That's more text than one page of results. Paste one page at a time.",
};

/** Plain wording for an error, by code. Never the underlying message, which may be CLI phrasing. */
export function errorText(e: unknown): string {
  const known = e instanceof AppError ? ERROR_TEXT[e.code] : undefined;
  return known ?? "Something went wrong. Try again, or reload the page.";
}

const number = new Intl.NumberFormat("en-US");
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

/** Stored dates are ISO (date only, or UTC with a time). */
export function formatDate(iso: string | null): string {
  if (!iso) return "Unknown";
  const ms = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(ms) ? "Unknown" : dateFormat.format(ms);
}

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${number.format(n)} ${n === 1 ? one : many}`;

/** What an import did, as separate lines. */
export function importSummary(r: ImportResult): string[] {
  if (r.status === "duplicate") return ["You already imported this export. Nothing changed."];
  const c = r.counts;
  const lines = [
    `Imported ${plural(c.contacts, "contact")} (${number.format(c.newContacts)} new), ${plural(c.observations, "job record")} and ${plural(c.interactions, "interaction")}.`,
  ];
  if (c.contacts > 0 && c.observations === 0) {
    lines.push(
      "This export has no companies or titles. Anything an earlier export recorded is kept.",
    );
  }
  if (c.skippedRows > 0)
    lines.push(`Skipped ${plural(c.skippedRows, "row")} with missing details.`);
  for (const w of r.warnings) lines.push(`Note: ${w}.`);
  return lines;
}

/**
 * What a notes file holds: "notes on 3 people and companies for 2 people", plus ", and 2 people
 * you added" when there are any. Targets, outreach and applications go in the file too, but the
 * web app doesn't show them (F-230).
 */
export function backupCounts(people: number, roles: number, added = 0): string {
  const base = `notes on ${plural(people, "person", "people")} and companies for ${plural(roles, "person", "people")}`;
  return added > 0 ? `${base}, and ${plural(added, "person", "people")} you added` : base;
}

/** What a restore did, as separate lines. */
export function restoreSummary(r: RestoreResult): string[] {
  const lines = [
    `Restored notes for ${plural(r.restored, "person", "people")} and companies for ${plural(r.rolesRestored, "person", "people")}.`,
  ];
  if (r.kept + r.rolesKept > 0) {
    lines.push(
      `Kept what you already had for ${plural(r.kept + r.rolesKept, "note or company", "notes or companies")}, because it's the same or newer.`,
    );
  }
  if (r.peopleAdded > 0) {
    lines.push(`Added ${plural(r.peopleAdded, "person", "people")} you had added by hand.`);
  }
  if (r.namesRestored > 0) {
    lines.push(`Restored ${plural(r.namesRestored, "name")} you had fixed.`);
  }
  if (r.peopleDeleted > 0) {
    lines.push(
      `Removed ${plural(r.peopleDeleted, "person", "people")} you had deleted, as the file says.`,
    );
  }
  if (r.lastInTouchRestored > 0) {
    lines.push(
      `Restored when you were last in touch with ${plural(r.lastInTouchRestored, "person", "people")}.`,
    );
  }
  // Restored all the same, for the command line and Claude (F-230).
  const jobSearch =
    r.targetsAdded +
    r.rolesForTargets +
    r.outreachRestored +
    r.applicationsRestored +
    r.reconnectSkipsRestored;
  if (jobSearch > 0 || r.searchRoleRestored || r.pitchRestored) {
    lines.push(
      "Also restored targets, outreach or applications. The web app doesn't show them; the command line and Claude do.",
    );
  }
  if (r.notFound.length > 0) {
    lines.push(
      `Couldn't find ${plural(r.notFound.length, "person", "people")} from the file. Import the export that lists them, then restore the file again.`,
    );
  }
  return lines;
}

const strengthText = (p: { strength: number | null; estimate: number }) =>
  p.strength === null ? `${p.estimate} of 5 (estimate)` : `${p.strength} of 5 (yours)`;

/** A link to a stored profile, or null unless it is a LinkedIn profile address. */
export function profileHref(profileUrl: string | null): string | null {
  return profileUrl?.startsWith("linkedin.com/in/") ? `https://${profileUrl}` : null;
}

// --- DOM helpers ---

type Child = Node | string | null;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) if (c !== null) node.append(c);
  return node;
}

export function button(
  label: string,
  onClick: () => void,
  className = "button",
): HTMLButtonElement {
  const b = el("button", { type: "button", class: className }, label);
  b.addEventListener("click", onClick);
  return b;
}

/** The view's heading. It takes focus on a view change, so it must be focusable. */
const heading = (text: string) => el("h1", { tabindex: "-1" }, text);

function section(title: string, ...children: Child[]): HTMLElement {
  return el("section", { class: "panel" }, el("h2", {}, title), ...children);
}

function table(caption: string, headers: string[], rows: Child[][]): HTMLElement {
  const head = el("tr", {}, ...headers.map((h) => el("th", { scope: "col" }, h)));
  const body = rows.map((cells) => el("tr", {}, ...cells.map((c) => el("td", {}, c))));
  return el(
    "div",
    { class: "table-wrap", tabindex: "0", role: "region", "aria-label": caption },
    el(
      "table",
      {},
      el("caption", { class: "visually-hidden" }, caption),
      el("thead", {}, head),
      el("tbody", {}, ...body),
    ),
  );
}

const contactLink = (source: Source, row: { id: number; name: string }) =>
  el("a", { href: hashFor(source, { name: "contact", contactId: row.id }) }, row.name);

const companyLink = (source: Source, company: string) =>
  el("a", { href: hashFor(source, { name: "company", company }) }, company);

const fillLink = (source: Source, text: string, className?: string) =>
  el(
    "a",
    { href: hashFor(source, { name: "fill" }), ...(className ? { class: className } : {}) },
    text,
  );

/** To the page that fills in one company for many people at once (F-207). */
export const fillCompanyLink = (source: Source, company: string) =>
  el(
    "a",
    { href: hashFor(source, { name: "fillCompany", company }), class: "fill-company-link" },
    "Fill in who works here",
  );

const addLink = (source: Source, text: string, label: string) =>
  el("a", { href: hashFor(source, { name: "add", text }) }, label);

// --- Navigation (F-223) ---

export type NavItem = "home" | "data" | "add";

/**
 * The bar's items, in the design brief's order (03-structure §2). Add a person sits last.
 * Targets, outreach and applications live in Claude and the command line (F-230).
 */
export const NAV_ITEMS: readonly (readonly [NavItem, string])[] = [
  ["home", "Your network"],
  ["data", "Your data"],
  ["add", "Add a person"],
];

/** The bar item a page belongs to, or null for pages reached from content (contact, company, search). */
export function navSection(page: Page): NavItem | null {
  switch (page.name) {
    case "home":
    case "fill":
    case "fillCompany":
      return "home";
    case "data":
    case "add":
      return page.name;
    case "people":
      return "data"; // reached from Your data (F-235)
    case "contact":
    case "company":
    case "search":
      return null;
  }
}

const navPage = (item: NavItem): Page =>
  item === "add" ? { name: "add", text: "" } : { name: item };

/**
 * The app's navigation bar, drawn by `render()` into `#nav` (never inside a view). The
 * current item is ink and underlined, never the accent.
 */
export function navBar(source: Source, page: Page): HTMLElement {
  const current = navSection(page);
  return el(
    "nav",
    { "aria-label": "Main" },
    el(
      "ul",
      { class: "nav" },
      ...NAV_ITEMS.map(([item, label]) =>
        el(
          "li",
          {},
          el(
            "a",
            {
              href: hashFor(source, navPage(item)),
              ...(item === current ? { "aria-current": "page" } : {}),
            },
            label,
          ),
        ),
      ),
    ),
  );
}

// --- Views ---

export function loadingView(): HTMLElement {
  return el("div", {}, heading("Opening your network…"));
}

export function startView(importer: HTMLElement): HTMLElement {
  return el(
    "div",
    { "data-first-run": "" },
    heading("See who you know, and where"),
    el(
      "p",
      { class: "sub" },
      "Add your LinkedIn export to find the people you know at a company and the ones you've lost touch with. It's read in your browser. Nothing is uploaded.",
    ),
    importer,
    el(
      "p",
      {},
      "No export yet? ",
      el("a", { href: hashFor("sample", { name: "home" }) }, "Try sample data"),
      " or ",
      el("a", { href: "/#steps" }, "see how to download yours"),
      ".",
    ),
  );
}

export function blockedView(on: { retry(): void; memory(): void }): HTMLElement {
  return el(
    "div",
    {},
    heading("Rolodex can't open its storage"),
    el(
      "p",
      {},
      "Rolodex may be open in another tab, or this browser may be blocking storage, which private windows often do. Close other rolodex tabs, then try again.",
    ),
    el(
      "p",
      {},
      "You can also continue without saving. Anything you import will be gone when you close or reload this tab.",
    ),
    el(
      "div",
      { class: "actions" },
      button("Try again", on.retry),
      button("Continue without saving", on.memory, "button secondary"),
    ),
    el("p", {}, el("a", { href: hashFor("sample", { name: "home" }) }, "Try sample data")),
  );
}

export function errorView(e: unknown, retry: () => void): HTMLElement {
  return el(
    "div",
    {},
    heading("Something went wrong"),
    el("p", {}, errorText(e)),
    el("div", { class: "actions" }, button("Try again", retry)),
  );
}

/**
 * Drop zone and pickers. Dropping also works anywhere on the page (main.ts). With `primary`
 * (the first run only), *Choose zip* is the page's accent. On a touch phone CSS hides the
 * folder button and the drop line (`.pointer-fine`) and shows the phone line instead.
 */
export function importerView(onPick: (files: File[]) => void, primary = false): HTMLElement {
  const picker = (attrs: Record<string, string>) => {
    const input = el("input", { type: "file", hidden: "", ...attrs });
    input.addEventListener("change", () => {
      const files = [...(input.files ?? [])];
      input.value = ""; // so the same file can be picked again
      if (files.length > 0) onPick(files);
    });
    return input;
  };
  const zip = picker({ accept: ".zip,application/zip", "aria-label": "LinkedIn export zip" });
  const folder = picker({ webkitdirectory: "", "aria-label": "Unpacked LinkedIn export folder" });
  return el(
    "div",
    { class: "drop" },
    el(
      "p",
      { class: "pointer-fine" },
      el("strong", {}, "Drop your LinkedIn export here"),
      ", as a zip or a folder",
    ),
    el("p", { class: "pointer-coarse" }, "On a phone, choose the zip LinkedIn emailed you."),
    el(
      "div",
      { class: "actions" },
      button("Choose zip", () => zip.click(), primary ? "button accent" : "button"),
      button("Choose folder", () => folder.click(), "button secondary pointer-fine"),
    ),
    zip,
    folder,
  );
}

/** Asks for the export date when the file name has none. */
export function dateView(
  today: string,
  onDate: (date: string) => void,
  cancel: () => void,
): HTMLElement {
  const input = el("input", {
    type: "date",
    id: "export-date",
    required: "",
    max: today,
    min: "2003-05-05",
    "aria-describedby": "export-date-hint",
  });
  const form = el(
    "form",
    { class: "drop" },
    el("label", { for: "export-date" }, "When did LinkedIn create this export?"),
    el(
      "p",
      { id: "export-date-hint", class: "hint" },
      "The file name has no date. Rolodex uses it to keep your contacts' job history in order. The day you downloaded it is close enough.",
    ),
    input,
    el(
      "div",
      { class: "actions" },
      el("button", { type: "submit", class: "button" }, "Import"),
      button("Cancel", cancel, "button secondary"),
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input.value !== "") onDate(input.value);
  });
  return form;
}

function searchForm(source: Source, value: string): HTMLElement {
  const input = el("input", { type: "search", id: "search", autocomplete: "off" });
  input.value = value;
  const form = el(
    "form",
    { class: "search", role: "search" },
    el("label", { for: "search" }, "Find a company or a person"),
    el(
      "div",
      { class: "search-row" },
      input,
      el("button", { type: "submit", class: "button" }, "Search"),
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (text !== "") location.hash = hashFor(source, { name: "search", text });
  });
  return form;
}

/**
 * What works with a thin export, and the way to fill in the rest (F-205).
 * Null unless no imported export lists a company. `fill` is the top of the fill-in list.
 */
export function thinPanel(
  source: Source,
  stats: Stats,
  fill: FillInList | null,
): HTMLElement | null {
  if (!isThin(stats)) return null;
  const node = section(
    "Your export has no companies",
    el(
      "p",
      {},
      "Since December 20, 2026, LinkedIn's export no longer includes each connection's company or title.",
    ),
    el("p", {}, "These already work: time apart, strengths and notes."),
    el(
      "p",
      {},
      "Fill in where the people who matter work, starting with a short list ranked by how well you know them.",
    ),
    stats.companiesByYou > 0 && fill
      ? el(
          "p",
          {},
          `You've filled in ${number.format(stats.companiesByYou)}. ${plural(fill.total, "connection still has", "connections still have")} no company.`,
        )
      : null,
    el("p", {}, fillLink(source, "Fill in companies", "button")),
  );
  node.classList.add("thin");
  return node;
}

export interface DashboardData {
  stats: Stats;
  where: WhereResult;
  /** "Time apart" (`timeApartSection`), wired by main.ts. */
  timeApart: HTMLElement;
  /** The top of the fill-in list, fetched only for a thin export. */
  fill: FillInList | null;
  /** "Possible duplicates" (`duplicatesSection`), or null when there are none. */
  duplicates: HTMLElement | null;
  /** What is stored, for the "Your data" panel. */
  summary: DataSummary;
}

export interface MineActions {
  importer: HTMLElement;
  saved: boolean;
  onDownload(): void;
}

export function dashboardView(
  source: Source,
  data: DashboardData,
  mine: MineActions | null,
): HTMLElement {
  const { stats, where } = data;
  const total = (n: number, label: string) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, number.format(n)));
  return el(
    "div",
    {},
    heading("Your network"),
    thinPanel(source, stats, data.fill),
    searchForm(source, ""),
    data.timeApart,
    data.duplicates,
    el(
      "dl",
      { class: "totals" },
      total(stats.connections, "Connections"),
      total(stats.contacts, "People in total"),
      total(where.unknown, "Connections with no known company"),
    ),
    section(
      "Where your connections work",
      where.companies.length === 0
        ? isThin(stats)
          ? el("p", {}, "No companies yet. ", fillLink(source, "Fill in companies"), ".")
          : el("p", {}, "None of your exports list companies.")
        : table(
            "Where your connections work",
            ["Company", "People", "Top titles"],
            where.companies.map((c) => [
              companyLink(source, c.company),
              number.format(c.count),
              c.topTitles.join(", "),
            ]),
          ),
    ),
    section(
      "Imported exports",
      table(
        "Imported exports",
        ["Export date", "File", "Contacts", "Imported"],
        stats.imports.map((i) => [
          formatDate(i.exportDate),
          i.sourceName,
          number.format(i.counts.contacts ?? 0),
          formatDate(i.importedAt),
        ]),
      ),
    ),
    mine && section("Add another export", mine.importer),
    yourDataPanel(source, data.summary, mine),
  );
}

/** A button that picks a notes file. */
function restorePicker(onRestore: (file: File) => void): HTMLElement {
  const input = el("input", {
    type: "file",
    hidden: "",
    accept: ".json,application/json",
    "aria-label": "Rolodex notes file",
  });
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = ""; // so the same file can be picked again
    if (file) onRestore(file);
  });
  return el(
    "span",
    {},
    button("Restore notes", () => input.click(), "button secondary"),
    input,
  );
}

// --- Time apart (F-231) ---

const DAY_MS = 86_400_000;

/** Whole days from `day` to `today` (both `YYYY-MM-DD`). */
export const daysApart = (day: string, today: string): number =>
  Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);

/** The largest bucket a number of days reaches, or null under 30. Buckets are cumulative. */
export function bucketOf(days: number): TimeApartBucket | null {
  for (const b of [365, 180, 90, 30] as const) if (days >= b) return b;
  return null;
}

/** "Sep 14, 2026 · 90+ days", or just the date under 30 days. */
export function lastInTouchText(t: LastInTouch, today: string): string {
  const b = bucketOf(daysApart(t.day, today));
  return b === null ? formatDate(t.day) : `${formatDate(t.day)} · ${b}+ days`;
}

/** The words for one time-apart bucket: 0 is "under 30 days" (F-232), the rest "N+ days". */
export function bucketWords(minDays: TimeApartBucket): {
  choice: string;
  label: string;
  caption: string;
  empty: string;
} {
  if (minDays === 0) {
    return {
      choice: "Under 30 days",
      label: "Under 30 days apart",
      caption: "People in touch in the last 30 days",
      empty: "No one in the last 30 days.",
    };
  }
  return {
    choice: `${minDays}+ days`,
    label: `${minDays} days or more apart`,
    caption: `People ${minDays} days or more apart`,
    empty: `No one at ${minDays} days or more.`,
  };
}

const NO_DATES =
  "No dates yet. They come from message dates in LinkedIn's larger archive, or from a date you set on a person's page.";

/**
 * The dashboard's "Time apart": under 30 days and four cumulative buckets, with their counts, none picked when the
 * page opens. Picking one lists its people; main.ts redraws `.time-apart` with the answer.
 */
export function timeApartSection(
  source: Source,
  t: TimeApart,
  onPick: (minDays: TimeApartBucket) => void,
): HTMLElement {
  const choices = t.counts.map(({ minDays, count }) => {
    const w = bucketWords(minDays);
    const b = button(
      `${w.choice} · ${number.format(count)}`,
      () => onPick(minDays),
      "button secondary choice",
    );
    b.dataset.days = String(minDays);
    b.setAttribute("aria-pressed", String(t.minDays === minDays));
    b.setAttribute("aria-label", `${w.label}: ${plural(count, "person", "people")}`);
    return b;
  });
  let list: Child = null;
  if (t.minDays !== null) {
    const { caption, empty } = bucketWords(t.minDays);
    list =
      t.people.length === 0
        ? el("p", {}, empty)
        : el(
            "div",
            {},
            table(
              caption,
              ["Name", "Company", "Last in touch", "Days"],
              t.people.map((p) => [
                contactLink(source, p),
                p.company ?? "Unknown",
                formatDate(p.day),
                number.format(p.days),
              ]),
            ),
            t.total > t.people.length
              ? el(
                  "p",
                  { class: "hint" },
                  `Showing the ${number.format(t.people.length)} most recent of ${number.format(t.total)}.`,
                )
              : null,
          );
  }
  const node = section(
    "Time apart",
    el(
      "p",
      { class: "hint" },
      "How long since you were last in touch: the newest message in your exports, or a date you set on their page.",
    ),
    t.known === 0
      ? el("p", {}, NO_DATES)
      : el("div", { class: "choices", role: "group", "aria-label": "Days apart" }, ...choices),
    list,
  );
  node.classList.add("time-apart");
  return node;
}

/** What the contact page's time-apart form does; each resolves to the new state, or undefined on failure. */
export interface LastInTouchActions {
  save(day: string): Promise<LastInTouch | null | undefined>;
  clear(): Promise<LastInTouch | null | undefined>;
}

/**
 * The contact page's "Last in touch": the date and its bucket (blank when unknown), and a date
 * to set by hand. A date from an export can't be cleared, only overtaken by a later one.
 * main.ts replaces `.last-in-touch` after a change.
 */
export function lastInTouchSection(
  source: Source,
  t: LastInTouch | null,
  today: string,
  on: LastInTouchActions,
): HTMLElement {
  const input = el("input", {
    type: "date",
    id: "touch-day",
    max: today,
    required: "",
    "aria-describedby": "touch-hint",
  });
  input.value = today;
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "touch-form" },
    el("label", { for: "touch-day" }, "We were last in touch on"),
    el("div", { class: "search-row" }, input, save),
    el(
      "p",
      { id: "touch-hint", class: "hint" },
      t?.source === "export"
        ? "The date above is from your exports. A later date you set takes its place."
        : source === "sample"
          ? sampleHint
          : "Set it when you talk outside LinkedIn.",
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (save.getAttribute("aria-disabled") === "true" || input.value === "") return;
    save.setAttribute("aria-disabled", "true");
    void on.save(input.value).finally(() => save.removeAttribute("aria-disabled"));
  });
  const fact = el(
    "dl",
    { class: "facts" },
    el(
      "div",
      {},
      el("dt", {}, "Last in touch"),
      el(
        "dd",
        {},
        t === null
          ? ""
          : `${lastInTouchText(t, today)} (${t.source === "you" ? "set by you" : "from your exports"})`,
      ),
    ),
  );
  const node = section(
    "Last in touch",
    fact,
    form,
    t?.source === "you"
      ? el(
          "p",
          {},
          button("Clear the date you set", () => void on.clear(), "button secondary"),
        )
      : null,
  );
  node.classList.add("last-in-touch");
  return node;
}

// --- Your data (F-218) ---

/** "Last backup: Dec 20, 2026", or "Last backup: never". */
export const lastBackupText = (at: string | null): string =>
  `Last backup: ${at === null ? "never" : formatDate(at)}`;

const dataLink = (source: Source, text: string) =>
  el("a", { href: hashFor(source, { name: "data" }) }, text);

/** The dashboard's one line about the data, a link to the Your data page, and Download. */
function yourDataPanel(
  source: Source,
  s: DataSummary,
  mine: { saved: boolean; onDownload(): void } | null,
): HTMLElement {
  const where =
    source === "sample"
      ? "sample data, in this tab's memory"
      : mine?.saved
        ? "saved in this browser"
        : "not saved";
  return el(
    "section",
    { class: "panel data-panel" },
    el("h2", {}, "Your data"),
    el(
      "p",
      {},
      `${plural(s.contacts, "person", "people")}, ${where}.`,
      source === "mine" ? ` ${lastBackupText(s.lastBackupAt)}.` : null,
    ),
    el("p", {}, dataLink(source, "See and manage your data")),
    mine && el("div", { class: "actions" }, button("Download my notes", mine.onDownload)),
  );
}

/** What the browser says about its storage; null fields when it wouldn't say. */
export interface BrowserStorage {
  /** True when the data is saved (OPFS), false when only in memory. */
  saved: boolean;
  /** Whether the browser agreed to keep the data; null when unknown. */
  persisted: boolean | null;
  /** Bytes the whole site uses in this browser; null when unknown. */
  usage: number | null;
}

/** The file actions on the Your data page; the sample has none. */
export interface DataActions {
  onDownload(): void;
  onRestore(file: File): void;
  onDelete(): void;
}

/** Resolves true when let back in, false when no deletion had that link, null on an error. */
export type Undelete = (link: string) => Promise<boolean | null>;

const BACKUP_TEXT =
  "Download your notes, strengths, the companies you filled in, the dates you were last in touch and the people you added to keep a copy. The file isn't encrypted: anyone who has it can read it.";

/** The "Let a deleted person back in" form. Its field is untrusted text and is never echoed. */
function undeleteForm(source: Source, undelete: Undelete) {
  const [label, input] = textField("undelete-link", "LinkedIn profile link", 300, "undelete-hint");
  input.setAttribute("inputmode", "url");
  const submit = el("button", { type: "submit", class: "button" }, "Let them back in");
  const form = el(
    "form",
    { class: "undelete-form" },
    label,
    input,
    el(
      "p",
      { id: "undelete-hint", class: "hint" },
      source === "sample"
        ? `Like linkedin.com/in/their-name. ${sampleHint}`
        : "Like linkedin.com/in/their-name.",
    ),
    submit,
  );
  trackForm(
    form,
    submit,
    () => ({ link: input.value }),
    async (v) => {
      const done = await undelete(v.link);
      if (done === null) return null;
      return done ? { link: "" } : v;
    },
    (v) => {
      input.value = v.link;
    },
  );
  return form;
}

/**
 * Your own data is apart from the command line's and the extension's file (F-227): neither side
 * can see the other's, so the Your data page says so and how to move notes across.
 */
export const SEPARATE_DATA: readonly [string, string] = [
  "The rolodex command line and the Claude extension don't see this data. They share their own file on your computer, and this browser can't see that either.",
  "To move your notes across, download them here and restore the file there: rolodex restore, or the extension's Notes file setting. The other way, run rolodex backup and use Restore notes below. Import the same LinkedIn export on both sides first.",
];

/** The "Your data" page: what is stored, where, backup, undelete and delete. */
export function dataView(
  source: Source,
  s: DataSummary,
  browser: BrowserStorage | null,
  on: DataActions | null,
  undelete: Undelete,
): HTMLElement {
  const item = (label: string, value: string) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value));
  const n = (v: number) => number.format(v);
  // Kept for the command line and Claude; the web app doesn't show them (F-230).
  const jobSearch =
    s.targets + s.outreach + s.applications + s.reconnectSkips > 0 || s.pitchSet || s.searchRoleSet;

  const where: Child[] = [];
  if (source === "sample") {
    where.push(
      el("p", {}, "Sample data lives in this tab's memory and is gone when you close it."),
    );
  } else if (browser?.saved) {
    where.push(
      el(
        "p",
        {},
        "In this browser's private storage for this site, on this device only. It isn't encrypted.",
      ),
    );
    if (browser.persisted === true) where.push(el("p", {}, "Your browser has agreed to keep it."));
    if (browser.persisted === false) {
      where.push(
        el(
          "p",
          {},
          "Your browser may clear it if you don't visit for a while (Safari: about a week). Keep your export and a notes file.",
        ),
      );
    }
    if (browser.usage !== null) {
      where.push(
        el("p", {}, `This site uses about ${formatBytes(browser.usage)} in your browser.`),
      );
    }
  } else {
    where.push(el("p", {}, "Nothing is being saved. It is gone when you close this tab."));
  }
  if (source === "mine") where.push(...SEPARATE_DATA.map((t) => el("p", {}, t)));

  const saved = browser?.saved === true;
  return el(
    "div",
    { class: "your-data" },
    heading("Your data"),
    section(
      "What rolodex stores",
      el(
        "dl",
        { class: "totals" },
        item("People", n(s.contacts)),
        item("Connections", n(s.connections)),
        item("People you added", n(s.addedByYou)),
        item("Notes", n(s.notes)),
        item("Strengths you set", n(s.strengths)),
        item("Companies you entered", n(s.roles)),
        item("Last-in-touch dates you set", n(s.lastInTouchSet)),
        item("Deletions remembered", n(s.deletedPeople)),
        item("Imports", n(s.imports)),
      ),
      el(
        "p",
        {},
        el("a", { href: hashFor(source, { name: "people", page: 1, filter: "" }) }, "See everyone"),
        " by name, and download them as a spreadsheet.",
      ),
      s.latestExport ? el("p", {}, `Latest export: ${formatDate(s.latestExport)}.`) : null,
      jobSearch
        ? el(
            "p",
            {},
            "This file also holds targets, outreach or applications from the command line or Claude. The web app doesn't show them, but downloads and restores keep them.",
          )
        : null,
    ),
    section("Where it is", ...where),
    on &&
      section(
        "Back up",
        el("p", {}, `${lastBackupText(s.lastBackupAt)}.`),
        el(
          "p",
          {},
          saved
            ? "Keep your export file too: browsers can clear a site's data. Importing it again is safe, but it won't bring back your notes, strengths, the companies you filled in, the dates you set or the people you added."
            : "Keep your export file, so you can import it again, and download your notes before you close this tab.",
        ),
        el("p", {}, BACKUP_TEXT),
        el(
          "p",
          {},
          "Notes have their own file. To keep names and details in a spreadsheet, download everyone as CSV from ",
          el("a", { href: hashFor(source, { name: "people", page: 1, filter: "" }) }, "Everyone"),
          ".",
        ),
        el(
          "div",
          { class: "actions" },
          button("Download my notes", on.onDownload),
          restorePicker(on.onRestore),
        ),
      ),
    section(
      "Let a deleted person back in",
      el(
        "p",
        {},
        `Rolodex remembers ${plural(s.deletedPeople, "deletion")} as one-way hashes, so it can't list who they were. Paste a deleted person's LinkedIn profile link to let the next import bring them back.`,
      ),
      undeleteForm(source, undelete),
    ),
    on &&
      section(
        "Delete everything",
        el(
          "p",
          {},
          saved
            ? "This removes every contact, import and note from this browser. Your export file isn't touched."
            : "This removes what you imported in this tab.",
        ),
        el("div", { class: "actions" }, button("Delete my data", on.onDelete, "button danger")),
      ),
  );
}

// --- Everyone (F-235) ---

/** People on one page of Everyone. */
export const EVERYONE_PAGE = 100;

/** "Showing 101 to 200 of 1,234." */
export function everyoneShowing(offset: number, shown: number, total: number): string {
  if (shown === 0) return `Showing none of ${number.format(total)}.`;
  return `Showing ${number.format(offset + 1)} to ${number.format(offset + shown)} of ${number.format(total)}.`;
}

/** How someone came to be in the rolodex. */
export const howHere = (p: { isConnection: boolean; addedByYou: string | null }): string =>
  p.isConnection ? "Connection" : p.addedByYou !== null ? "Added by you" : "In your exports";

/**
 * Everyone by name (F-235), 100 to a page, with a filter by name or company. The filter and
 * page are in the address, so Back works. No accent: the download is secondary.
 */
export function everyoneView(
  source: Source,
  route: { page: number; filter: string },
  list: Everyone,
  onDownload: () => void,
): HTMLElement {
  const { page, filter } = route;
  const input = el("input", { type: "search", id: "everyone-filter", autocomplete: "off" });
  input.value = filter;
  const form = el(
    "form",
    { class: "search", role: "search" },
    el("label", { for: "everyone-filter" }, "Filter by name or company"),
    el(
      "div",
      { class: "search-row" },
      input,
      el("button", { type: "submit", class: "button secondary" }, "Filter"),
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    location.hash = hashFor(source, { name: "people", page: 1, filter: input.value.trim() });
  });
  const pages = Math.max(1, Math.ceil(list.total / EVERYONE_PAGE));
  const pageLink = (to: number, label: string, rel: string) =>
    el("a", { href: hashFor(source, { name: "people", page: to, filter }), rel }, label);
  const caption = filter === "" ? "Everyone in your rolodex" : `People matching ${filter}`;
  return el(
    "div",
    { class: "everyone" },
    heading("Everyone in your rolodex"),
    el("p", {}, plural(list.total, "person", "people")),
    form,
    list.people.length === 0
      ? el(
          "p",
          {},
          filter !== ""
            ? "No one's name or company has that in it."
            : list.total > 0
              ? "This page is past the end of the list."
              : "No one yet.",
        )
      : table(
          caption,
          ["Name", "Company", "Title", "How they're here", "Last in touch"],
          list.people.map((p) => [
            contactLink(source, p),
            p.company ?? "",
            p.title ?? "",
            howHere(p),
            p.lastInTouch === null ? "" : formatDate(p.lastInTouch),
          ]),
        ),
    el(
      "nav",
      { class: "pages", "aria-label": "Pages" },
      el("p", {}, everyoneShowing(list.offset, list.people.length, list.total)),
      page > 1 ? pageLink(Math.min(page - 1, pages), "Previous", "prev") : null,
      page < pages ? pageLink(page + 1, "Next", "next") : null,
    ),
    section(
      "Download everyone",
      el(
        "p",
        {},
        "A spreadsheet (CSV) of everyone, whatever the filter: names, companies, titles, dates, strengths, profile links and email addresses. Notes stay in the notes file.",
      ),
      el(
        "div",
        { class: "actions" },
        button("Download everyone (CSV)", onDownload, "button secondary"),
      ),
    ),
  );
}

/** People at a company, with when you were last in touch (F-231): blank when unknown. */
const peopleTable = (source: Source, caption: string, rows: PersonAt[]) =>
  table(
    caption,
    ["Name", "Title", "Company", "Last in touch"],
    rows.map((r) => [
      contactLink(source, r),
      r.title ?? "Unknown",
      r.company ?? "Unknown",
      r.lastInTouch ? formatDate(r.lastInTouch) : "",
    ]),
  );

export function companyView(source: Source, company: string, rows: PersonAt[]): HTMLElement {
  const current = rows.filter((r) => r.status === "current");
  const former = rows.filter((r) => r.status === "former");
  return el(
    "div",
    {},
    heading(company),
    el("p", {}, fillCompanyLink(source, company)),
    section(
      "Work here now",
      current.length === 0
        ? el("p", {}, "No one you know, as far as your exports show.")
        : peopleTable(source, "Work here now", current),
    ),
    former.length > 0
      ? section("Used to work here", peopleTable(source, "Used to work here", former))
      : null,
  );
}

const KINDS: Record<string, [string, string]> = {
  message: ["message", "messages"],
  invitation: ["invitation", "invitations"],
  endorsement_received: ["endorsement received", "endorsements received"],
  endorsement_given: ["endorsement given", "endorsements given"],
};

const STRENGTHS: [number, string][] = [
  [1, "We've barely met"],
  [2, "We've talked a little"],
  [3, "We know each other"],
  [4, "We know each other well"],
  [5, "They'd vouch for me"],
];

export interface NoteInput {
  strength: number | null;
  note: string;
}

/**
 * Strength picker and note box. While it holds unsaved changes the form has a
 * `data-unsaved` attribute, which main.ts checks before leaving the page.
 * `onSave` resolves to the contact as saved, or null if saving failed.
 */
export function noteForm(
  source: Source,
  c: ContactDetail,
  onSave: (value: NoteInput) => Promise<ContactDetail | null>,
): HTMLFormElement {
  const radio = (value: string, label: string, checked: boolean) => {
    const input = el("input", { type: "radio", name: "strength", value });
    input.checked = checked;
    return el("label", { class: "choice" }, input, label);
  };
  const text = el("textarea", {
    id: "note",
    rows: "5",
    maxlength: String(MAX_NOTE_CHARS),
    "aria-describedby": "note-hint",
  });
  text.value = c.note ?? "";
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "note-form" },
    el(
      "fieldset",
      {},
      el("legend", {}, "How well do you know them?"),
      radio("", `Not set. Rolodex estimates ${c.estimate} of 5.`, c.strength === null),
      ...STRENGTHS.map(([n, label]) => radio(String(n), `${n}: ${label}`, c.strength === n)),
    ),
    el("label", { for: "note" }, "Your note"),
    text,
    el(
      "p",
      { id: "note-hint", class: "hint" },
      source === "sample"
        ? "Try it out. Changes to sample data are gone when you close or reload this tab."
        : "Stays on this device and isn't encrypted. LinkedIn can't bring it back, so download a copy from Your data now and then.",
    ),
    save,
  );

  const read = (): NoteInput => {
    const picked = form.querySelector<HTMLInputElement>("input[name=strength]:checked")?.value;
    return { strength: picked ? Number(picked) : null, note: text.value };
  };
  let saved = read();
  const mark = () => {
    const now = read();
    form.toggleAttribute(
      "data-unsaved",
      now.strength !== saved.strength || now.note !== saved.note,
    );
  };
  form.addEventListener("input", mark);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (save.getAttribute("aria-disabled") === "true") return;
    save.setAttribute("aria-disabled", "true"); // not `disabled`, which would drop the focus
    const sent = read();
    try {
      if (await onSave(sent)) saved = sent;
    } finally {
      save.removeAttribute("aria-disabled");
      mark(); // anything typed while saving is still unsaved
    }
  });
  return form;
}

export interface RoleInput {
  company: string;
  title: string;
}

const roleInput = (c: ContactDetail): RoleInput => ({
  company: c.role?.company ?? "",
  title: c.role?.title ?? "",
});

/**
 * The company and title the user enters for a contact (F-206). Marks itself
 * `data-unsaved` like `noteForm`. Blank fields clear them. `onSave` resolves to
 * the contact as saved, or null if saving failed.
 */
export function roleForm(
  source: Source,
  c: ContactDetail,
  onSave: (value: RoleInput) => Promise<ContactDetail | null>,
): HTMLFormElement {
  const input = (id: string) =>
    el("input", {
      id,
      autocomplete: "off",
      maxlength: String(MAX_ROLE_CHARS),
      "aria-describedby": "role-hint",
    });
  const company = input("role-company");
  const title = input("role-title");
  const fill = (v: RoleInput) => {
    company.value = v.company;
    title.value = v.title;
  };
  fill(roleInput(c));
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "role-form" },
    el("label", { for: "role-company" }, "Company"),
    company,
    el("label", { for: "role-title" }, "Title"),
    title,
    el(
      "p",
      { id: "role-hint", class: "hint" },
      source === "sample"
        ? "Changes to sample data are gone when you close or reload this tab."
        : "Your entry stays when you import a newer export. Leave both blank to remove it.",
    ),
    save,
  );

  const read = (): RoleInput => ({ company: company.value, title: title.value });
  let saved = read();
  const mark = () => {
    const now = read();
    form.toggleAttribute(
      "data-unsaved",
      now.company !== saved.company || now.title !== saved.title,
    );
  };
  form.addEventListener("input", mark);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (save.getAttribute("aria-disabled") === "true") return;
    save.setAttribute("aria-disabled", "true"); // not `disabled`, which would drop the focus
    const sent = read();
    try {
      const result = await onSave(sent);
      if (result) {
        saved = roleInput(result);
        // Show the tidied text, unless the user typed more while it saved.
        const now = read();
        if (now.company === sent.company && now.title === sent.title) fill(saved);
      }
    } finally {
      save.removeAttribute("aria-disabled");
      mark();
    }
  });
  return form;
}

/** The line under a contact's name: their current job, marked when the user entered it. */
export function contactRoleLine(c: ContactDetail): HTMLElement {
  const role = [c.current?.title, c.current?.company].filter(Boolean).join(" at ");
  const line = el("p", { class: "sub contact-role" }, role && c.role ? `${role} (you)` : role);
  line.hidden = role === "";
  return line;
}

/**
 * A contact's job history, newest first; the hand-entered role reads "You, {date}". It has
 * no heading of its own: it sits in the "Job history" fold, and saveRole (main.ts) replaces
 * `.history` in place, so an open fold stays open.
 */
export function historySection(source: Source, c: ContactDetail): HTMLElement {
  return el(
    "div",
    { class: "history" },
    c.history.length === 0
      ? el("p", {}, "Your exports don't list a job for this person.")
      : table(
          "Job history",
          ["Seen", "Company", "Title"],
          c.history.map((h) => [
            h.byYou ? `You, ${formatDate(h.observedOn)}` : formatDate(h.observedOn),
            h.company ? companyLink(source, h.company) : "Unknown",
            h.title ?? "Unknown",
          ]),
        ),
  );
}

/**
 * A rarely used section, folded away: `<details>` with the h2 inside its summary, so the
 * heading outline stays. Starts closed.
 */
function fold(title: string, className: string, ...children: Child[]): HTMLElement {
  return el(
    "details",
    { class: `fold ${className}` },
    el("summary", {}, el("h2", {}, title)),
    ...children,
  );
}

/** A titled part inside a fold. */
const foldPart = (title: string, ...children: Child[]) =>
  el("div", { class: "fold-part" }, el("h3", {}, title), ...children);

/** The contact page's people parts (F-217), built by main.ts. */
export interface PersonParts {
  /** `nameForm` */
  name: HTMLElement;
  /** `personForm`, for people the user added; else null. */
  person: HTMLElement | null;
  /** `duplicateNotice`, or null. */
  notice: HTMLElement | null;
  /** `personActions` */
  actions: HTMLElement;
}

/** The contact page's parts, built by main.ts. */
export interface ContactParts {
  /** `roleForm` */
  role: HTMLElement;
  /** `noteForm` */
  note: HTMLElement;
  people: PersonParts;
  /** `lastInTouchSection` (F-231) */
  touch: HTMLElement;
}

/**
 * A person's page: facts, when you were last in touch, notes and where they work, with job
 * history and the corrections (name, link, download, delete) folded away (F-222). It has no
 * primary action, so no vermilion (F-230).
 */
export function contactView(
  source: Source,
  c: ContactDetail | null,
  parts: ContactParts | null = null,
): HTMLElement {
  if (!c || !parts) {
    return el(
      "div",
      {},
      heading("Contact not found"),
      el(
        "p",
        {},
        "This person isn't in your rolodex. They may have been deleted, or never imported.",
      ),
    );
  }
  return el(
    "div",
    {},
    heading(c.name),
    contactRoleLine(c),
    parts.people.notice,
    contactFacts(source, c),
    parts.touch,
    section("Your notes", parts.note),
    section("Where they work now", parts.role),
    fold("Job history", "history-fold", historySection(source, c)),
    fold(
      "Manage",
      "manage-fold",
      foldPart("Their name", parts.people.name),
      parts.people.person
        ? foldPart("Their link and how you know them", parts.people.person)
        : null,
      foldPart("Download or delete", parts.people.actions),
    ),
  );
}

/** A contact's facts: how they were added, email, connection date, contact counts, link. */
export function contactFacts(source: Source, c: ContactDetail): HTMLElement {
  const fact = (label: string, value: Child) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value));
  const i = c.interactions;
  const kinds = Object.entries(i.byKind).map(([k, n]) => {
    const [one, many] = KINDS[k] ?? ["interaction", "interactions"];
    return plural(n, one, many);
  });
  // Sample people don't exist, so their profile addresses lead nowhere.
  const href = source === "sample" ? null : profileHref(c.profileUrl);
  return el(
    "dl",
    { class: "facts" },
    c.addedByYou ? fact("Added by you", formatDate(c.addedAt)) : null,
    c.howKnown ? fact("How you know them", c.howKnown) : null,
    fact("Email", c.email ?? "Not in your exports"),
    fact("Connected", c.isConnection ? formatDate(c.connectedOn) : "Not a connection"),
    fact("Interactions", kinds.length > 0 ? kinds.join(", ") : "None recorded"),
    i.total > 0 ? fact("First contact", formatDate(i.first)) : null,
    href ? fact("Profile", el("a", { href, rel: "noreferrer" }, "View on LinkedIn")) : null,
  );
}

export function searchView(
  source: Source,
  text: string,
  r: SearchResult,
  thin = false,
): HTMLElement {
  return el(
    "div",
    {},
    heading(`Results for “${text}”`),
    searchForm(source, text),
    section(
      "People at a matching company",
      r.atCompany.length === 0
        ? el("p", {}, "No company matches.")
        : peopleTable(source, "People at a matching company", r.atCompany),
      r.atCompany.length === 0 && thin
        ? el(
            "p",
            {},
            "Your export has no companies, so only the ones you fill in can match. ",
            fillLink(source, "Fill in companies"),
            ".",
          )
        : null,
    ),
    section(
      "People with a matching name",
      r.people.length === 0
        ? el("p", {}, "No names match.")
        : table(
            "People with a matching name",
            ["Name", "Title", "Company"],
            r.people.map((p) => [
              contactLink(source, p),
              p.title ?? "Unknown",
              p.company ?? "Unknown",
            ]),
          ),
      r.people.length >= 20
        ? el("p", { class: "hint" }, "Showing the first 20 names. Type more to narrow it down.")
        : null,
    ),
    r.people.length === 0 && r.atCompany.length === 0
      ? el("p", {}, addLink(source, text, `Add ${text} as a person`))
      : null,
  );
}

export interface FillActions {
  /** Resolves to true once saved; main.ts then draws the next person. */
  save(person: FillInRow, company: string, title: string): Promise<boolean>;
  skip(person: FillInRow): void;
}

const FILL_HINT =
  "Look each person up on LinkedIn, then type what their profile says. Rolodex doesn't visit LinkedIn for you.";

/**
 * The fill-in page (F-206): one person at a time, the people who matter most
 * first. It only draws; main.ts keeps the list, the counts and the skips.
 * The element marked `data-autofocus` takes the focus when it's shown.
 */
export function fillView(source: Source, list: FillInList, on: FillActions): HTMLElement {
  const [person, ...rest] = list.people;
  return el(
    "div",
    { class: "fill" },
    heading("Fill in companies"),
    el(
      "p",
      { class: "fill-count" },
      `${number.format(list.filled)} filled in · ${number.format(list.total)} still to go`,
    ),
    ...(person
      ? [
          fillCard(source, person, on),
          rest.length > 0
            ? el(
                "p",
                { class: "hint" },
                `Next up: ${rest
                  .slice(0, 5)
                  .map((p) => p.name)
                  .join(", ")}`,
              )
            : null,
          el("p", { class: "hint" }, FILL_HINT),
          wholeCompanyHint(),
        ]
      : [
          el("p", {}, "Everyone you know has a company on record."),
          el(
            "p",
            {},
            el("a", { href: hashFor(source, { name: "home" }) }, "See where your connections work"),
          ),
        ]),
  );
}

/** Points from the one-at-a-time page to filling in a whole company. */
const wholeCompanyHint = () =>
  el(
    "p",
    { class: "hint" },
    "Or fill in a whole company at once: choose Fill in who works here on its page.",
  );

function fillCard(source: Source, p: FillInRow, on: FillActions): HTMLElement {
  const input = (id: string, value: string) => {
    const node = el("input", {
      id,
      autocomplete: "off",
      maxlength: String(MAX_ROLE_CHARS),
      "aria-describedby": "fill-hint",
    });
    node.value = value;
    return node;
  };
  const company = input("fill-company", "");
  company.setAttribute("data-autofocus", "");
  const title = input("fill-title", p.title ?? "");
  // Polite live region: says why nothing happened, without moving the focus.
  const hint = el("p", { id: "fill-hint", class: "hint", "aria-live": "polite" });
  const save = el("button", { type: "submit", class: "button" }, "Save and next");
  const form = el(
    "form",
    { class: "fill-form", "aria-labelledby": "fill-name" },
    el("label", { for: "fill-company" }, "Company"),
    company,
    el("label", { for: "fill-title" }, "Title"),
    title,
    hint,
    el(
      "div",
      { class: "fill-actions" },
      save,
      button("Skip", () => on.skip(p), "button secondary"),
    ),
  );
  // Enter in either field submits the form, so the keyboard alone is enough.
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (save.getAttribute("aria-disabled") === "true") return;
    if (company.value.trim() === "" && title.value.trim() === "") {
      hint.textContent = "Type a company or a title, or choose Skip.";
      company.focus();
      return;
    }
    hint.textContent = "";
    save.setAttribute("aria-disabled", "true");
    if (!(await on.save(p, company.value, title.value))) save.removeAttribute("aria-disabled");
  });
  // Sample people don't exist, so their profile addresses lead nowhere.
  const href = source === "sample" ? null : profileHref(p.profileUrl);
  return el(
    "div",
    { class: "fill-card" },
    el("h2", { id: "fill-name" }, contactLink(source, p)),
    el(
      "p",
      {},
      `Strength ${strengthText(p)} · Last contact: ${
        p.lastInteraction ? formatDate(p.lastInteraction) : "none recorded"
      }`,
    ),
    // A new tab, so the user keeps their place here.
    href
      ? el("p", {}, el("a", { href, rel: "noreferrer", target: "_blank" }, "View on LinkedIn"))
      : null,
    form,
  );
}

/**
 * A modal that asks before deleting. Escape and Cancel both keep the data.
 * `download` resolves to the line to show: the page's own status is hidden behind the dialog.
 */
export function deleteDialog(
  saved: boolean,
  download: () => Promise<string>,
  onConfirm: () => void,
): HTMLDialogElement {
  const dialog = el("dialog", { "aria-labelledby": "delete-title" });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener("close", () => dialog.remove());
  const status = el("p", { role: "status" });
  dialog.append(
    el("h2", { id: "delete-title" }, "Delete your data?"),
    el(
      "p",
      {},
      saved
        ? "This removes every contact and import from this browser. Your export file isn't touched, so you can import your contacts again."
        : "This removes what you imported in this tab. Data saved earlier in this browser isn't touched.",
    ),
    el(
      "p",
      {},
      el(
        "strong",
        {},
        "Your notes, strengths, the companies you filled in, the people you added and targets will be gone for good.",
      ),
      " Importing your export again won't bring them back. Download them first if you want to keep them.",
    ),
    el(
      "div",
      { class: "actions" },
      button(
        "Download my notes",
        async () => {
          status.textContent = await download();
        },
        "button secondary",
      ),
    ),
    status,
    el(
      "div",
      { class: "actions" },
      button("Keep my data", close, "button secondary"),
      button(
        "Delete my data",
        () => {
          close();
          onConfirm();
        },
        "button danger",
      ),
    ),
  );
  return dialog;
}

// --- People (F-217) ---

export interface PersonInput {
  first: string;
  last: string;
  company: string;
  title: string;
  profileUrl: string;
  howKnown: string;
}

/** "Ada Lovelace King" as first "Ada Lovelace", last "King"; one word is a first name. */
export function splitName(text: string): { first: string; last: string } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] ?? "", last: "" };
  const last = words.pop() as string;
  return { first: words.join(" "), last };
}

const sampleHint = "Changes to sample data are gone when you close or reload this tab.";

/** A labelled text input for the people forms. */
function textField(
  id: string,
  label: string,
  max: number,
  hint: string,
): [Child, HTMLInputElement] {
  const input = el("input", {
    id,
    autocomplete: "off",
    maxlength: String(max),
    "aria-describedby": hint,
  });
  return [el("label", { for: id }, label), input];
}

/**
 * Marks `form` with `data-unsaved` while `read()` differs from what was last saved, and
 * runs `save` on submit with the button marked busy (not `disabled`, which drops the focus).
 * `save` resolves to the new saved value, or null if saving failed.
 */
function trackForm<T>(
  form: HTMLFormElement,
  submit: HTMLButtonElement,
  read: () => T,
  save: (value: T) => Promise<T | null>,
  fill?: (value: T) => void,
): void {
  const same = (a: T, b: T) => JSON.stringify(a) === JSON.stringify(b);
  let saved = read();
  const mark = () => form.toggleAttribute("data-unsaved", !same(read(), saved));
  form.addEventListener("input", mark);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (submit.getAttribute("aria-disabled") === "true") return;
    submit.setAttribute("aria-disabled", "true");
    const sent = read();
    try {
      const result = await save(sent);
      if (result) {
        saved = result;
        // Show the tidied text, unless the user typed more while it saved.
        if (fill && same(read(), sent)) fill(result);
      }
    } finally {
      submit.removeAttribute("aria-disabled");
      mark();
    }
  });
}

/**
 * The "Add a person" page. `onSave` resolves to true once added (main.ts then opens
 * them). The `.add-exists` slot shows who is already there when the link is taken.
 */
export function addPersonView(
  source: Source,
  prefill: string,
  onSave: (value: PersonInput) => Promise<boolean>,
): HTMLElement {
  const [firstLabel, first] = textField("add-first", "First name", MAX_NAME_CHARS, "add-hint");
  const [lastLabel, last] = textField("add-last", "Last name", MAX_NAME_CHARS, "add-hint");
  const [companyLabel, company] = textField("add-company", "Company", MAX_ROLE_CHARS, "add-hint");
  const [titleLabel, title] = textField("add-title", "Title", MAX_ROLE_CHARS, "add-hint");
  const [linkLabel, link] = textField("add-link", "LinkedIn profile link", 500, "add-link-hint");
  link.setAttribute("inputmode", "url");
  const [howLabel, how] = textField(
    "add-how",
    "How you know them",
    MAX_HOW_KNOWN_CHARS,
    "add-how-hint",
  );
  const name = splitName(prefill);
  first.value = name.first;
  last.value = name.last;
  first.setAttribute("data-autofocus", "");
  const save = el("button", { type: "submit", class: "button" }, "Add person");
  const form = el(
    "form",
    { class: "person-form" },
    firstLabel,
    first,
    lastLabel,
    last,
    companyLabel,
    company,
    titleLabel,
    title,
    linkLabel,
    link,
    el(
      "p",
      { id: "add-link-hint", class: "hint" },
      "Optional. It looks like linkedin.com/in/their-name.",
    ),
    howLabel,
    how,
    el("p", { id: "add-how-hint", class: "hint" }, "Optional. For example, “Met at a meetup”."),
    el(
      "p",
      { id: "add-hint", class: "hint" },
      source === "sample"
        ? sampleHint
        : "People you add stay when you import a newer export. Rolodex never merges anyone on its own.",
    ),
    el("div", { class: "add-exists", role: "status" }),
    save,
  );
  const read = (): PersonInput => ({
    first: first.value,
    last: last.value,
    company: company.value,
    title: title.value,
    profileUrl: link.value,
    howKnown: how.value,
  });
  trackForm(form, save, read, async (v) => ((await onSave(v)) ? v : null));
  return el("div", {}, heading("Add a person"), form);
}

/**
 * The line on the add page that says who already has that link. Following the link
 * doesn't ask about unsaved changes: the person is already in rolodex.
 */
export function existsNotice(source: Source, c: { id: number; name: string }): HTMLElement {
  const link = contactLink(source, c);
  link.addEventListener("click", () => {
    link.closest("form")?.removeAttribute("data-unsaved");
  });
  return el(
    "p",
    { class: "notice" },
    link,
    " is already in your rolodex with that LinkedIn link. Open their page to change them.",
  );
}

export interface NameInput {
  first: string;
  last: string;
}

const nameInput = (c: ContactDetail): NameInput => ({
  first: c.firstName ?? "",
  last: c.lastName ?? "",
});

/** First and last name, for anyone. A fixed name stays when a newer export is imported. */
export function nameForm(
  source: Source,
  c: ContactDetail,
  onSave: (value: NameInput) => Promise<ContactDetail | null>,
): HTMLFormElement {
  const [firstLabel, first] = textField("name-first", "First name", MAX_NAME_CHARS, "name-hint");
  const [lastLabel, last] = textField("name-last", "Last name", MAX_NAME_CHARS, "name-hint");
  const fill = (v: NameInput) => {
    first.value = v.first;
    last.value = v.last;
  };
  fill(nameInput(c));
  const save = el("button", { type: "submit", class: "button" }, "Save name");
  const form = el(
    "form",
    { class: "person-form" },
    firstLabel,
    first,
    lastLabel,
    last,
    el(
      "p",
      { id: "name-hint", class: "hint" },
      source === "sample" ? sampleHint : "Your spelling stays when you import a newer export.",
    ),
    save,
  );
  trackForm(
    form,
    save,
    (): NameInput => ({ first: first.value, last: last.value }),
    async (v) => {
      const saved = await onSave(v);
      return saved && nameInput(saved);
    },
    fill,
  );
  return form;
}

export interface PersonDetailsInput {
  profileUrl: string;
  howKnown: string;
}

const detailsInput = (c: ContactDetail): PersonDetailsInput => ({
  profileUrl: c.profileUrl ?? "",
  howKnown: c.howKnown ?? "",
});

/** A hand-added person's LinkedIn link and how the user knows them. Blank clears either. */
export function personForm(
  source: Source,
  c: ContactDetail,
  onSave: (value: PersonDetailsInput) => Promise<ContactDetail | null>,
): HTMLFormElement {
  const [linkLabel, link] = textField("person-link", "LinkedIn profile link", 500, "person-hint");
  link.setAttribute("inputmode", "url");
  const [howLabel, how] = textField(
    "person-how",
    "How you know them",
    MAX_HOW_KNOWN_CHARS,
    "person-hint",
  );
  const fill = (v: PersonDetailsInput) => {
    link.value = v.profileUrl;
    how.value = v.howKnown;
  };
  fill(detailsInput(c));
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "person-form" },
    linkLabel,
    link,
    howLabel,
    how,
    el(
      "p",
      { id: "person-hint", class: "hint" },
      source === "sample"
        ? sampleHint
        : "The link looks like linkedin.com/in/their-name. Leave a field blank to remove it.",
    ),
    save,
  );
  trackForm(
    form,
    save,
    (): PersonDetailsInput => ({ profileUrl: link.value, howKnown: how.value }),
    async (v) => {
      const saved = await onSave(v);
      return saved && detailsInput(saved);
    },
    fill,
  );
  return form;
}

const REASON: Record<MergeSuggestion["reason"], string> = {
  "same-profile": "same LinkedIn profile",
  "same-name": "same name",
};

/** The other person in a suggestion, seen from `contactId`'s page. */
const otherSide = (s: MergeSuggestion, contactId: number) =>
  s.person.id === contactId ? s.other : s.person;

function reviewButton(s: MergeSuggestion, onReview: (s: MergeSuggestion) => void) {
  const b = button("Review", () => onReview(s), "button secondary");
  b.setAttribute("aria-label", `Review ${s.person.name} and ${s.other.name}`);
  return b;
}

/** On a contact page: "This may be the same person as <other> (same name)." */
export function duplicateNotice(
  source: Source,
  contactId: number,
  suggestions: MergeSuggestion[],
  onReview: (s: MergeSuggestion) => void,
): HTMLElement | null {
  if (suggestions.length === 0) return null;
  return el(
    "div",
    { class: "notice duplicates-notice" },
    ...suggestions.map((s) =>
      el(
        "p",
        {},
        "This may be the same person as ",
        contactLink(source, otherSide(s, contactId)),
        ` (${REASON[s.reason]}). `,
        reviewButton(s, onReview),
      ),
    ),
  );
}

/** The dashboard's "Possible duplicates", or null when there are none. */
export function duplicatesSection(
  source: Source,
  suggestions: MergeSuggestion[],
  onReview: (s: MergeSuggestion) => void,
): HTMLElement | null {
  if (suggestions.length === 0) return null;
  const node = section(
    "Possible duplicates",
    el(
      "p",
      { class: "hint" },
      "People you added who may already be in your rolodex. Nothing is merged until you choose.",
    ),
    el(
      "ul",
      {},
      ...suggestions.map((s) =>
        el(
          "li",
          {},
          contactLink(source, s.person),
          " and ",
          contactLink(source, s.other),
          ` (${REASON[s.reason]}) `,
          reviewButton(s, onReview),
        ),
      ),
    ),
  );
  node.classList.add("duplicates");
  return node;
}

/** A modal that removes itself when closed, by a button or Escape. */
function modal(titleId: string): { dialog: HTMLDialogElement; close: () => void } {
  const dialog = el("dialog", { "aria-labelledby": titleId });
  dialog.addEventListener("close", () => dialog.remove());
  return {
    dialog,
    close: () => {
      dialog.close();
      dialog.remove();
    },
  };
}

function personSummary(label: string, c: ContactDetail): HTMLElement {
  const fact = (k: string, v: string) => el("div", {}, el("dt", {}, k), el("dd", {}, v));
  const job = [c.current?.title, c.current?.company].filter(Boolean).join(" at ");
  return el(
    "div",
    { class: "merge-side" },
    el("p", { class: "merge-label" }, label),
    el("h3", {}, c.name),
    el(
      "dl",
      {},
      fact("Works", job || "Unknown"),
      fact(
        "Added",
        c.addedByYou ? `By you, ${formatDate(c.addedAt)}` : "From your LinkedIn export",
      ),
      fact("Note", c.note ? "Yes" : "None"),
      fact("Strength", c.strength === null ? "Not set" : `${c.strength} of 5`),
      fact("Interactions", number.format(c.interactions.total)),
    ),
  );
}

/**
 * Asks before merging two people, side by side. `keep` is the one a merge keeps.
 * Cancel and Escape change nothing; the focus starts on Cancel.
 */
export function mergeDialog(
  s: MergeSuggestion,
  keep: ContactDetail,
  other: ContactDetail,
  on: { merge(): void; notSame(): void },
): HTMLDialogElement {
  const { dialog, close } = modal("merge-title");
  const cancel = button("Cancel", close, "button secondary");
  cancel.setAttribute("autofocus", "");
  dialog.classList.add("merge-dialog");
  dialog.append(
    el("h2", { id: "merge-title" }, "Are these the same person?"),
    el("p", {}, `Rolodex suggests them because they have the ${REASON[s.reason]}.`),
    el(
      "div",
      { class: "merge-pair" },
      personSummary("Kept", keep),
      personSummary("Merged into it", other),
    ),
    el(
      "p",
      {},
      `Merging keeps ${keep.name}. The notes are combined, and the interactions, jobs, link and how you know them move over from the other.`,
    ),
    el("p", {}, el("strong", {}, "A merge can't be undone.")),
    el(
      "div",
      { class: "actions" },
      cancel,
      button(
        "Not the same person",
        () => {
          close();
          on.notSame();
        },
        "button secondary",
      ),
      button("Merge", () => {
        close();
        on.merge();
      }),
    ),
  );
  return dialog;
}

/** Asks before deleting one person. Keep and Escape change nothing; the focus starts on Keep. */
export function deletePersonDialog(c: ContactDetail, onConfirm: () => void): HTMLDialogElement {
  const { dialog, close } = modal("delete-person-title");
  const keep = button(`Keep ${c.name}`, close, "button secondary");
  keep.setAttribute("autofocus", "");
  dialog.append(
    el("h2", { id: "delete-person-title" }, `Delete ${c.name}?`),
    el(
      "p",
      {},
      "This removes them from rolodex, with your note, strength, the company you entered, their job history and interaction counts.",
    ),
    el(
      "p",
      {},
      "If they're in a LinkedIn export, later imports skip them, so they won't come back.",
    ),
    el("p", {}, el("strong", {}, "This can't be undone here.")),
    el(
      "div",
      { class: "actions" },
      keep,
      button(
        `Delete ${c.name}`,
        () => {
          close();
          onConfirm();
        },
        "button danger",
      ),
    ),
  );
  return dialog;
}

/** Download everything about a person, or delete them. */
export function personActions(
  c: ContactDetail,
  on: { download(): void; delete(): void },
): HTMLElement {
  return el(
    "div",
    { class: "person-actions" },
    el(
      "p",
      { class: "hint" },
      "The download holds everything rolodex has about them, including their email address. It isn't encrypted.",
    ),
    el(
      "div",
      { class: "actions" },
      button(`Download everything about ${c.name}`, on.download, "button secondary"),
      button(`Delete ${c.name}`, on.delete, "button danger"),
    ),
  );
}

/** A name for a file name: "Zoë Ñandú" is "zoe-nandu". */
export const fileSlug = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "person";

// --- Fill in a company (F-207) ---

export interface FillCompanyActions {
  /** Names of people in rolodex found in the text, or null if asking failed (already said). */
  findNames(text: string): Promise<NameMatches | null>;
  /** Resolves to true once saved; main.ts then opens the company. */
  save(ids: number[]): Promise<boolean>;
}

/** The most unticked people listed at once; the filter finds the rest. */
export const MAX_FILL_ROWS = 100;

/** A LinkedIn search for the user's own connections at a company. */
export const linkedInPeopleSearch = (company: string) =>
  `https://www.linkedin.com/search/results/people/?network=%5B%22F%22%5D&keywords=${encodeURIComponent(company)}`;

/** What rolodex knows of where a candidate works, for their row in the checklist. */
export function candidateNote(c: CompanyCandidate): string {
  if (c.here) return "already here";
  const company = c.current?.company;
  if (!company) return "no company yet";
  return c.current?.byYou ? `you entered ${company}` : `${company} (from your exports)`;
}

/** A paste is ticked unless the user entered a different company for them. */
export const autoTick = (c: CompanyCandidate) => !(c.current?.byYou && !c.here);

/**
 * Text like a LinkedIn results page, made from the first 8 candidates whose name is theirs
 * alone, for "Try a sample paste". Sample people are made up.
 */
export function samplePaste(candidates: CompanyCandidate[]): string {
  const count = new Map<string, number>();
  for (const c of candidates) count.set(c.name, (count.get(c.name) ?? 0) + 1);
  const picked = candidates.filter((c) => count.get(c.name) === 1).slice(0, 8);
  const lines = ["About 8 results", ""];
  picked.forEach((c, i) => {
    lines.push(
      `View ${c.name}’s profile`,
      i % 3 === 0 ? `${c.name} (They/Them)` : c.name,
      "• 1st",
      c.current?.title ?? "Open to work",
      "Message",
      "",
    );
  });
  lines.push("Page 1 of 1", "Next");
  return lines.join("\n");
}

/** What a paste found, in words. Never quotes the pasted text. */
export function foundText(found: NameMatches, untickedIds: number): string[] {
  if (found.ids.length === 0 && found.shared.length === 0) {
    return ["No names from your rolodex found. Tick people below instead."];
  }
  const lines: string[] = [];
  if (found.ids.length > 0) lines.push(`Found ${plural(found.ids.length, "person", "people")}.`);
  if (untickedIds > 0) {
    lines.push(
      `${plural(untickedIds, "of them has", "of them have")} a different company you entered, so ${untickedIds === 1 ? "isn't" : "aren't"} ticked. Tick them if they moved.`,
    );
  }
  if (found.shared.length > 0) {
    lines.push(
      `${plural(found.shared.length, "name belongs", "names belong")} to more than one person: pick the right one.`,
    );
  }
  return lines;
}

const filterKey = (s: string) => nameKey(s, null);

/**
 * Fill in one company for many people: paste text that lists people, or tick them.
 * The pasted text stays on this page: it goes to the Worker to find names and is never kept.
 */
export function fillCompanyView(
  source: Source,
  company: string,
  candidates: CompanyCandidate[],
  on: FillCompanyActions,
): HTMLElement {
  const byId = new Map(candidates.map((c) => [c.id, c]));
  const ticked = new Set<number>();
  /** Found by a paste but not ticked: shared names, or another company the user entered. */
  const found = new Set<number>();

  // Paste
  const paste = el("textarea", {
    id: "paste-text",
    rows: "6",
    maxlength: String(MAX_PASTE_CHARS),
    "aria-describedby": "paste-hint",
  });
  const foundStatus = el("div", { class: "fill-found", role: "status" });
  const findButton = button("Find names", () => void find());
  const pasteActions = el(
    "div",
    { class: "actions" },
    findButton,
    source === "sample"
      ? button(
          "Try a sample paste",
          () => {
            paste.value = samplePaste(candidates);
            paste.focus();
          },
          "button secondary",
        )
      : null,
  );

  // Checklist
  const filter = el("input", { type: "search", id: "fill-filter", autocomplete: "off" });
  const rows = el("div", { class: "fill-rows" });
  const more = el("p", { class: "hint fill-more" });
  const submit = el("button", { type: "submit", class: "button" }, "");
  const form = el(
    "form",
    { class: "fill-company-form" },
    el(
      "fieldset",
      {},
      el("legend", { class: "visually-hidden" }, `People who work at ${company}`),
      rows,
    ),
    more,
    el(
      "p",
      { class: "hint" },
      "Saving sets their company only. Titles you entered are kept.",
      source === "sample" ? ` ${sampleHint}` : "",
    ),
    submit,
  );

  const updateCount = () => {
    submit.textContent = `Save ${company} for ${plural(ticked.size, "person", "people")}`;
    if (ticked.size === 0) submit.setAttribute("aria-disabled", "true");
    else submit.removeAttribute("aria-disabled");
  };

  const row = (c: CompanyCandidate) => {
    const box = el("input", { type: "checkbox", id: `fill-${c.id}`, value: String(c.id) });
    box.checked = ticked.has(c.id);
    box.addEventListener("change", () => {
      if (box.checked) ticked.add(c.id);
      else ticked.delete(c.id);
      updateCount();
    });
    return el(
      "div",
      { class: "fill-row" },
      box,
      el(
        "label",
        { for: `fill-${c.id}` },
        el("span", { class: "fill-name" }, c.name),
        el("span", { class: "sub" }, candidateNote(c)),
      ),
    );
  };

  /** Ticked first, then the ones a paste found but didn't tick, then the rest, ranked. */
  const draw = () => {
    const q = filterKey(filter.value);
    const shown = q === "" ? candidates : candidates.filter((c) => filterKey(c.name).includes(q));
    const first = shown.filter((c) => ticked.has(c.id));
    const next = shown.filter((c) => !ticked.has(c.id) && found.has(c.id));
    const rest = shown.filter((c) => !ticked.has(c.id) && !found.has(c.id));
    const unticked = [...next, ...rest];
    rows.replaceChildren(
      ...[...first, ...unticked.slice(0, MAX_FILL_ROWS)].map(row),
      ...(shown.length === 0 ? [el("p", {}, "No one by that name.")] : []),
    );
    more.textContent =
      unticked.length > MAX_FILL_ROWS
        ? `Showing ${number.format(MAX_FILL_ROWS)} of ${number.format(unticked.length)}. Filter by name to find others.`
        : "";
    updateCount();
  };

  async function find(): Promise<void> {
    if (findButton.getAttribute("aria-disabled") === "true") return;
    if (paste.value.trim() === "") {
      foundStatus.replaceChildren(el("p", {}, "Paste some text first."));
      paste.focus();
      return;
    }
    findButton.setAttribute("aria-disabled", "true");
    try {
      const result = await on.findNames(paste.value);
      if (!result) return;
      found.clear();
      let elsewhere = 0;
      for (const id of result.ids) {
        const c = byId.get(id);
        if (!c) continue;
        if (autoTick(c)) ticked.add(id);
        else if (!ticked.has(id)) {
          found.add(id);
          elsewhere++;
        }
      }
      for (const id of result.shared.flat()) if (!ticked.has(id)) found.add(id);
      filter.value = "";
      draw();
      // Ticks changed without an input event: let the form see it is unsaved.
      form.dispatchEvent(new Event("input", { bubbles: true }));
      foundStatus.replaceChildren(...foundText(result, elsewhere).map((l) => el("p", {}, l)));
    } finally {
      findButton.removeAttribute("aria-disabled");
    }
  }

  filter.addEventListener("input", draw);
  trackForm(
    form,
    submit,
    () => ({ ids: [...ticked].sort((a, b) => a - b) }),
    async (v) => (v.ids.length > 0 && (await on.save(v.ids)) ? v : null),
  );
  draw();

  return el(
    "div",
    { class: "fill-company" },
    heading(`Who works at ${company}?`),
    section(
      "Paste from LinkedIn",
      el(
        "p",
        { id: "paste-hint" },
        `Search LinkedIn for your connections at ${company}, select the results, copy them and paste here. Rolodex looks only for the names of people already in your rolodex. What you paste isn't kept.`,
      ),
      // A new tab, so the user keeps their place here.
      el(
        "p",
        {},
        el(
          "a",
          { href: linkedInPeopleSearch(company), rel: "noreferrer", target: "_blank" },
          "Search LinkedIn",
        ),
      ),
      el("label", { for: "paste-text" }, "Pasted text"),
      paste,
      pasteActions,
      foundStatus,
    ),
    section(
      "Who works here",
      el("label", { for: "fill-filter" }, "Filter by name"),
      filter,
      candidates.length === 0 ? el("p", {}, "There's no one in your rolodex yet.") : form,
    ),
  );
}
