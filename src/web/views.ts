// Routes, wording and page rendering. Export text is untrusted: every string
// reaches the page as a text node or a checked attribute, never as HTML.

import { APPLICATION_CHANNELS, APPLICATION_PARTS, APPLICATION_STAGES } from "../core/applications";
import { MAX_PASTE_CHARS } from "../core/fillcompany";
import type {
  Application,
  ApplicationChannel,
  ApplicationList,
  ApplicationPart,
  ApplicationPerson,
  ApplicationRow,
  ApplicationStage,
  ChannelReport,
  CompanyCandidate,
  ContactDetail,
  ContactMatch,
  DataSummary,
  Draft,
  FillInList,
  FillInRow,
  ImportResult,
  LostTouchRow,
  NameMatches,
  OutreachList,
  OutreachRow,
  OutreachStage,
  PathReason,
  ReconnectList,
  ReconnectReason,
  ReconnectRow,
  RestoreResult,
  Stats,
  Target,
  TargetPath,
  TargetRow,
  WhereResult,
  WhoAtRow,
} from "../core/index";
import { nameKey } from "../core/normalize";
import { MAX_NOTE_CHARS } from "../core/notes";
import { MAX_PITCH_CHARS, OUTREACH_STAGES } from "../core/outreach";
import { MAX_HOW_KNOWN_CHARS, MAX_NAME_CHARS, type MergeSuggestion } from "../core/people";
import { isThin } from "../core/queries";
import { MAX_ROLE_CHARS } from "../core/roles";
import { formatBytes } from "../core/yourdata";
import { AppError } from "./client";
import type { SearchResult, Source } from "./protocol";

// --- Routes ---

export type Page =
  | { name: "home" }
  | { name: "targets" }
  | { name: "fill" }
  | { name: "fillCompany"; company: string }
  | { name: "outreach" }
  | { name: "applications" }
  | { name: "application"; id: number }
  | { name: "data" }
  | { name: "company"; company: string }
  | { name: "contact"; contactId: number }
  | { name: "search"; text: string }
  | { name: "add"; text: string };

export interface Route {
  source: Source;
  page: Page;
}

/**
 * `#/`, `#/targets`, `#/fill`, `#/fill/<company>`, `#/outreach`, `#/applications`, `#/application/<id>`, `#/data`, `#/company/<name>`, `#/contact/<id>`, `#/search/<text>`,
 * `#/add` and `#/add/<name>` (the name prefilled), each also under `#/sample/`. The source
 * is in the address because contact ids differ between the two databases: Back and reload
 * must not open the wrong person.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  const source: Source = parts[0] === "sample" ? "sample" : "mine";
  if (source === "sample") parts.shift();
  const home: Route = { source, page: { name: "home" } };
  const [name, raw] = parts;
  if (
    (name === "targets" ||
      name === "fill" ||
      name === "outreach" ||
      name === "applications" ||
      name === "data") &&
    !raw
  )
    return { source, page: { name } };
  if (name === "add" && !raw && parts.length <= 2) return { source, page: { name, text: "" } };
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
  if (name === "application" && /^\d{1,15}$/.test(value)) {
    return { source, page: { name, id: Number(value) } };
  }
  if (name === "contact" && /^\d{1,15}$/.test(value)) {
    return { source, page: { name, contactId: Number(value) } };
  }
  return home;
}

export function hashFor(source: Source, page: Page): string {
  const base = source === "sample" ? "#/sample/" : "#/";
  switch (page.name) {
    case "home":
      return base;
    case "targets":
      return `${base}targets`;
    case "fill":
      return `${base}fill`;
    case "fillCompany":
      return `${base}fill/${encodeURIComponent(page.company)}`;
    case "outreach":
      return `${base}outreach`;
    case "applications":
      return `${base}applications`;
    case "application":
      return `${base}application/${page.id}`;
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
  ROLE_EMPTY: "Type a job title, such as Product Manager. Leave it blank to clear it.",
  ROLE_TOO_LONG: `A role can have up to ${MAX_ROLE_CHARS} characters.`,
  TARGET_NOT_FOUND: "That company isn't on your target list any more. Reload the page.",
  BAD_STAGE: "Choose a stage from the list.",
  BAD_DATE: "Use a date like 2026-12-28.",
  PITCH_TOO_LONG: `Your pitch can have up to ${MAX_PITCH_CHARS} characters. One or two sentences is plenty.`,
  NO_OUTREACH: "Choose a stage first, such as Contacted.",
  COMPANY_REQUIRED: "Type the company you applied to.",
  BAD_APPLICATION_STAGE: "Choose a stage from the list.",
  BAD_CHANNEL: "Choose how you applied from the list.",
  BAD_PART: "Choose what they did from the list.",
  NO_APPLICATION: "That application isn't in your rolodex any more. It may have been removed.",
  TOO_MANY_PEOPLE: "An application can have up to 20 people linked.",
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

const plural = (n: number, one: string, many = `${one}s`) =>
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
 * What a notes file holds: "notes on 3 people, companies for 2 people and 1 target",
 * plus ", and 2 people you added" when there are any.
 */
export function backupCounts(people: number, roles: number, targets: number, added = 0): string {
  const base = `notes on ${plural(people, "person", "people")}, companies for ${plural(roles, "person", "people")} and ${plural(targets, "target")}`;
  return added > 0 ? `${base}, and ${plural(added, "person", "people")} you added` : base;
}

/** What a restore did, as separate lines. */
export function restoreSummary(r: RestoreResult): string[] {
  const lines = [
    `Restored notes for ${plural(r.restored, "person", "people")}, companies for ${plural(r.rolesRestored, "person", "people")} and added ${plural(r.targetsAdded, "target")}.`,
  ];
  if (r.kept + r.rolesKept > 0) {
    lines.push(
      `Kept what you already had for ${plural(r.kept + r.rolesKept, "note or company", "notes or companies")}, because it's the same or newer.`,
    );
  }
  if (r.searchRoleRestored) lines.push("Restored the role you're after.");
  if (r.rolesForTargets > 0) {
    lines.push(
      `Restored the role you're after at ${plural(r.rolesForTargets, "target company", "target companies")}.`,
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
  if (r.outreachRestored > 0) {
    lines.push(`Restored outreach for ${plural(r.outreachRestored, "person", "people")}.`);
  }
  if (r.pitchRestored) lines.push("Restored your pitch.");
  if (r.applicationsRestored > 0) {
    lines.push(`Restored ${plural(r.applicationsRestored, "application")}.`);
  }
  if (r.reconnectSkipsRestored > 0) {
    lines.push(
      `Restored ${plural(r.reconnectSkipsRestored, "person", "people")} skipped on the reconnect list.`,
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

const monthFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** One reason a person is a good path into a target (F-210). `role` is the role ranked for. */
export function reasonText(r: PathReason, role: string): string {
  switch (r.kind) {
    case "strength":
      if (!r.yours) return `estimated ${r.value} of 5`;
      return r.value >= 4
        ? `you know them well (${r.value} of 5, yours)`
        : `strength ${r.value} of 5 (yours)`;
    case "former":
      return "used to work there";
    case "role":
      return r.closeness === "same"
        ? `same role as the ${role} you're after`
        : `related to the ${role} you're after`;
    case "no-title":
      return "no title on record: fill it in";
    case "lead":
      return "senior: may be hiring";
    case "recent":
      return "in touch in the last year";
    case "contact": {
      const ms = Date.parse(r.last);
      return Number.isNaN(ms) ? "in touch before" : `last in touch ${monthFormat.format(ms)}`;
    }
    case "no-contact":
      return "no messages on record";
    case "added-by-you":
      return "you added them";
  }
}

const STAGE_TEXT: Record<OutreachStage, string> = {
  contacted: "Contacted",
  replied: "Replied",
  meeting: "Meeting",
  referral: "Referral",
  applied: "Applied",
  closed: "Closed",
};

/** An outreach stage in plain words. */
export const stageText = (stage: OutreachStage): string => STAGE_TEXT[stage] ?? "Unknown";

const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const shortDay = (day: string) => dayFormat.format(Date.parse(`${day}T00:00:00Z`));

/** When to follow up: "today", "due since Dec 26" or "Dec 28"; "None" when not set. */
export function followUpText(followUpOn: string | null, today: string): string {
  if (followUpOn === null) return "None";
  if (followUpOn === today) return "today";
  return followUpOn < today ? `due since ${shortDay(followUpOn)}` : shortDay(followUpOn);
}

/** The contact page's next step (F-222): start outreach, record a follow-up that is due, or none. */
export type NextStep = "start" | "followUp" | null;

/** "start" with no outreach; "followUp" when a follow-up is due today or earlier; else null. */
export function nextStep(o: ContactDetail["outreach"], today: string): NextStep {
  if (!o) return "start";
  return o.followUpOn !== null && o.followUpOn <= today ? "followUp" : null;
}

/** Beside a path into a target: "Contacted · follow up Dec 28", or "… follow up today" when due. */
export function pathStageText(o: NonNullable<TargetPath["outreach"]>): string {
  const when = o.due ? "today" : o.followUpOn ? shortDay(o.followUpOn) : null;
  return when ? `${stageText(o.stage)} · follow up ${when}` : stageText(o.stage);
}

/** A path's reasons, joined with a middle dot. */
const whyText = (p: TargetPath, role: string) =>
  p.reasons.map((r) => reasonText(r, role)).join(" · ");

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

const targetsLink = (source: Source, text: string) =>
  el("a", { href: hashFor(source, { name: "targets" }) }, text);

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

const outreachLink = (source: Source, text: string) =>
  el("a", { href: hashFor(source, { name: "outreach" }) }, text);

// --- Navigation (F-223) ---

export type NavItem = "home" | "targets" | "outreach" | "applications" | "data" | "add";

/** The bar's items, in the design brief's order (03-structure §2). Add a person sits last. */
export const NAV_ITEMS: readonly (readonly [NavItem, string])[] = [
  ["home", "Your network"],
  ["targets", "Targets"],
  ["outreach", "Outreach"],
  ["applications", "Applications"],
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
    case "targets":
    case "outreach":
    case "applications":
    case "data":
    case "add":
      return page.name;
    case "application":
      return "applications";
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

export interface TargetActions {
  add(company: string): void;
  remove(target: Target): void;
  /** Resolve to the role as saved (null: cleared), or undefined if saving failed. */
  setSearchRole(role: string): Promise<string | null | undefined>;
  setTargetRole(target: Target, role: string): Promise<string | null | undefined>;
}

const ESTIMATE_HINT =
  "Strength is your own 1 to 5 where you've set one. Otherwise it's a rough estimate from how often and how recently you were in touch. Open a person to set yours.";

function addTargetForm(on: TargetActions): HTMLFormElement {
  const input = el("input", { id: "add-target", autocomplete: "off", maxlength: "200" });
  const form = el(
    "form",
    {},
    el("label", { for: "add-target" }, "Add a company you want to work for"),
    el(
      "div",
      { class: "search-row" },
      input,
      el("button", { type: "submit", class: "button" }, "Add"),
    ),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const company = input.value.trim();
    if (company !== "") on.add(company);
  });
  return form;
}

const pathCells = (source: Source, p: TargetPath, t: TargetRow): Child[] => [
  p.outreach
    ? el(
        "span",
        {},
        contactLink(source, p),
        el("span", { class: `stage${p.outreach.due ? " due" : ""}` }, pathStageText(p.outreach)),
      )
    : contactLink(source, p),
  p.title ?? "Unknown",
  // The matched name, because "Target" also finds "Target Media".
  `${p.company ?? "Unknown"}${p.status === "former" ? " (used to work there)" : ""}`,
  strengthText(p),
  el("span", { class: "why" }, whyText(p, t.rankedFor?.title ?? "")),
];

const ROLE_HINT =
  "Rolodex ranks people at each company by how close their role is to this. Leave it blank to rank by how well you know them.";

/**
 * A one-field role form: marks itself unsaved while it differs from what was saved, and
 * saves on submit. `save` resolves to the role as saved, or undefined when saving failed.
 */
function roleWantedForm(
  id: string,
  label: string,
  hint: string,
  value: string | null,
  save: (role: string) => Promise<string | null | undefined>,
): HTMLFormElement {
  const input = el("input", {
    id,
    autocomplete: "off",
    maxlength: String(MAX_ROLE_CHARS),
    "aria-describedby": `${id}-hint`,
  });
  input.value = value ?? "";
  const submit = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "role-wanted" },
    el("label", { for: id }, label),
    el("div", { class: "search-row" }, input, submit),
    el("p", { id: `${id}-hint`, class: "hint" }, hint),
  );
  trackForm(
    form,
    submit,
    () => input.value.trim(),
    async (v) => {
      const saved = await save(v);
      return saved === undefined ? null : (saved ?? "");
    },
    (v) => {
      input.value = v;
    },
  );
  return form;
}

/** "Ranked for: Product Manager (your search)", or nothing when no role is set. */
const rankedForLine = (t: TargetRow): HTMLElement | null =>
  t.rankedFor &&
  el(
    "p",
    { class: "ranked-for" },
    "Ranked for: ",
    el("strong", {}, t.rankedFor.title),
    t.rankedFor.source === "search" ? " (your search)" : " (this company)",
  );

/** An empty path is often a missing company: say where to add who works there. */
const noPathCell = (source: Source, company: string): Child =>
  el("span", {}, "No one you know yet. ", fillCompanyLink(source, company));

/** The dashboard's target list: the best way into each company. */
export function targetsSection(
  source: Source,
  targets: TargetRow[],
  on: TargetActions,
): HTMLElement {
  const node = section(
    "Your target companies",
    addTargetForm(on),
    targets.length === 0
      ? el("p", { class: "hint" }, "Add one to see your best way in.")
      : table(
          "Your target companies",
          ["Target", "Best path", "Title", "Company", "Strength", "Why", "People"],
          targets.map((t) => {
            const [best] = t.paths;
            return [
              t.name,
              ...(best ? pathCells(source, best, t) : [noPathCell(source, t.name), "", "", "", ""]),
              number.format(t.paths.length),
            ];
          }),
        ),
    targets.length > 0 && targets.every((t) => t.rankedFor === null)
      ? el(
          "p",
          {},
          targetsLink(source, "Add the role you're after"),
          " to see who is closest to it.",
        )
      : null,
    targets.length === 0
      ? null
      : el("p", {}, targetsLink(source, "See every path, or edit the list")),
    targets.length === 0 ? null : el("p", { class: "hint" }, ESTIMATE_HINT),
  );
  node.classList.add("targets");
  return node;
}

/** Every target with every path, best first, and the role each is ranked for. */
export function targetsView(
  source: Source,
  targets: TargetRow[],
  searchRole: string | null,
  on: TargetActions,
  thin = false,
): HTMLElement {
  return el(
    "div",
    { class: "targets" },
    heading("Your target companies"),
    roleWantedForm("search-role", "Role you're after", ROLE_HINT, searchRole, (role) =>
      on.setSearchRole(role),
    ),
    addTargetForm(on),
    el("p", { class: "hint" }, ESTIMATE_HINT),
    ...targets.map((t) => {
      const remove = button("Remove", () => on.remove(t), "button secondary");
      remove.setAttribute("aria-label", `Remove ${t.name} from your targets`);
      return section(
        t.name,
        rankedForLine(t),
        t.noTitle > 0
          ? el(
              "p",
              { class: "no-title" },
              `${plural(t.noTitle, "person here has", "people here have")} no title on record. `,
              fillLink(source, "Fill in companies"),
            )
          : null,
        t.paths.length === 0
          ? el(
              "p",
              {},
              "No one you know works or worked here, as far as your exports show.",
              ...(thin
                ? [" Your export has no companies. ", fillLink(source, "Fill in companies"), "."]
                : []),
            )
          : table(
              `Paths into ${t.name}`,
              ["Name", "Title", "Company", "Strength", "Why", "Interactions", "Last contact"],
              t.paths.map((p) => [
                ...pathCells(source, p, t),
                number.format(p.interactions),
                p.lastInteraction ? formatDate(p.lastInteraction) : "None recorded",
              ]),
            ),
        roleWantedForm(
          `target-role-${t.id}`,
          "Use a different role here",
          searchRole === null
            ? "Leave it blank to rank by how well you know them."
            : `Leave it blank to use the role for your search, ${searchRole}.`,
          t.role,
          (role) => on.setTargetRole(t, role),
        ),
        el("div", { class: "actions" }, fillCompanyLink(source, t.name), remove),
      );
    }),
  );
}

/** A company page's target control: a button, or a note that it's on the list. */
export function targetControl(source: Source, isTarget: boolean, onAdd: () => void): HTMLElement {
  return el(
    "p",
    { class: "target-control" },
    ...(isTarget
      ? ["On your ", targetsLink(source, "target list"), "."]
      : [button("Add to targets", onAdd, "button secondary")]),
  );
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
    el("p", {}, "These already work: people you've lost touch with, strengths and notes."),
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
  lostTouch: LostTouchRow[];
  targets: HTMLElement;
  /** The top of the fill-in list, fetched only for a thin export. */
  fill: FillInList | null;
  /** "Possible duplicates" (`duplicatesSection`), or null when there are none. */
  duplicates: HTMLElement | null;
  /** Follow-ups due today or earlier. */
  followUps: number;
  /** "Reconnect this week" (`reconnectSection`). */
  reconnect: HTMLElement;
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
  const { stats, where, lostTouch } = data;
  const total = (n: number, label: string) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, number.format(n)));
  return el(
    "div",
    {},
    heading("Your network"),
    thinPanel(source, stats, data.fill),
    searchForm(source, ""),
    data.followUps > 0
      ? section(
          "Follow-ups",
          el(
            "p",
            {},
            `${plural(data.followUps, "person", "people")} to follow up with today. `,
            outreachLink(source, "See your outreach"),
          ),
        )
      : null,
    data.reconnect,
    data.duplicates,
    data.targets,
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
      "People you've lost touch with",
      lostTouch.length === 0
        ? el(
            "p",
            {},
            "No one yet. This needs message dates, which are in LinkedIn's larger archive, and at least six months without contact.",
          )
        : table(
            "People you've lost touch with",
            ["Name", "Company", "Interactions", "Last contact"],
            lostTouch.map((r) => [
              contactLink(source, r),
              r.company ?? "Unknown",
              number.format(r.interactions),
              formatDate(r.lastInteraction),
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

// --- Reconnect this week (F-213) ---

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Why someone is on the reconnect list, in words. */
export function reconnectReasonText(r: ReconnectReason, daysSince: number | null): string {
  switch (r.kind) {
    case "target_current":
      return `Works at ${r.company}, one of your targets`;
    case "target_former":
      return `Used to work at ${r.company}, one of your targets`;
    case "job_change":
      return `Moved to ${r.company}`;
    case "anniversary":
      return `Connected ${plural(r.years, "year")} ago on ${Number(r.day.slice(8))} ${MONTH_NAMES[Number(r.day.slice(5, 7)) - 1]}`;
    case "lost_touch":
      return daysSince === null
        ? "You used to talk often"
        : `You used to talk often; last ${number.format(daysSince)} days ago`;
    default:
      return "";
  }
}

export interface ReconnectActions {
  onSkip(row: ReconnectRow): void;
  onUndo(): void;
  /** Called as the "Start outreach" link is followed, before the page changes. */
  onStart(row: ReconnectRow): void;
}

/** "Reconnect this week": a few people with reasons, Skip and Start outreach on each. */
export function reconnectSection(
  source: Source,
  list: ReconnectList,
  hasTargets: boolean,
  on: ReconnectActions,
): HTMLElement {
  const rows = list.people.map((p) => {
    const start = el(
      "a",
      { href: hashFor(source, { name: "contact", contactId: p.id }) },
      "Start outreach",
    );
    start.addEventListener("click", () => on.onStart(p));
    const skip = button("Skip", () => on.onSkip(p), "button secondary");
    skip.setAttribute("aria-label", `Skip ${p.name} this week`);
    return el(
      "li",
      {},
      el(
        "p",
        { class: "who" },
        contactLink(source, p),
        p.company ? el("span", { class: "sub" }, ` · ${p.company}`) : null,
      ),
      el(
        "p",
        { class: "why" },
        p.reasons.map((r) => reconnectReasonText(r, p.daysSince)).join(". "),
        ".",
      ),
      el("p", { class: "actions" }, skip, start),
    );
  });
  const node = section(
    "Reconnect this week",
    rows.length === 0
      ? el("p", {}, "No one to reconnect with this week.")
      : el("ul", { class: "reconnect-list" }, ...rows),
    hasTargets
      ? null
      : el(
          "p",
          { class: "hint" },
          "Add ",
          el("a", { href: hashFor(source, { name: "targets" }) }, "target companies"),
          " to see who works at them.",
        ),
    list.skipped > 0
      ? el(
          "p",
          { class: "skipped" },
          `${plural(list.skipped, "person", "people")} skipped this week. `,
          button("Undo skips", on.onUndo, "button secondary"),
        )
      : null,
  );
  node.classList.add("reconnect");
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
  "Download your notes, strengths, the companies you filled in, the people you added, targets and outreach to keep a copy. The file isn't encrypted: anyone who has it can read it.";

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
  const extras = [
    s.pitchSet ? "your pitch" : null,
    s.searchRoleSet ? "the role you're after" : null,
  ].filter((x): x is string => x !== null);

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
        item("Target companies", n(s.targets)),
        item("Outreach", n(s.outreach)),
        item("Applications", n(s.applications)),
        item("Skipped this week", n(s.reconnectSkips)),
        item("Deletions remembered", n(s.deletedPeople)),
        item("Imports", n(s.imports)),
      ),
      s.latestExport ? el("p", {}, `Latest export: ${formatDate(s.latestExport)}.`) : null,
      extras.length > 0
        ? el(
            "p",
            {},
            `${extras.join(" and ").replace(/^./, (c) => c.toUpperCase())} ${extras.length > 1 ? "are" : "is"} saved too.`,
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
            ? "Keep your export file too: browsers can clear a site's data. Importing it again is safe, but it won't bring back your notes, strengths, the companies you filled in, the people you added or targets."
            : "Keep your export file, so you can import it again, and download your notes before you close this tab.",
        ),
        el("p", {}, BACKUP_TEXT),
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
            ? "This removes every contact, import, note and target from this browser. Your export file isn't touched."
            : "This removes what you imported in this tab.",
        ),
        el("div", { class: "actions" }, button("Delete my data", on.onDelete, "button danger")),
      ),
  );
}

const peopleTable = (source: Source, caption: string, rows: WhoAtRow[]) =>
  table(
    caption,
    ["Name", "Title", "Company", "Last contact"],
    rows.map((r) => [
      contactLink(source, r),
      r.title ?? "Unknown",
      r.company ?? "Unknown",
      r.lastInteraction ? formatDate(r.lastInteraction) : "None recorded",
    ]),
  );

export function companyView(
  source: Source,
  company: string,
  rows: WhoAtRow[],
  target: HTMLElement,
): HTMLElement {
  const current = rows.filter((r) => r.status === "current");
  const former = rows.filter((r) => r.status === "former");
  return el(
    "div",
    {},
    heading(company),
    target,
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

/**
 * The contact page's next step under the name (F-222): the page's one vermilion element.
 * With no step the wrapper is empty and hidden, so main.ts can always replace `.next-step`.
 */
export function nextStepButton(
  step: NextStep,
  onClick: (step: "start" | "followUp") => void,
): HTMLElement {
  const wrap = el("div", { class: "next-step" });
  if (step === null) {
    wrap.hidden = true;
    return wrap;
  }
  const b = button(
    step === "start" ? "Start outreach" : "Record follow-up",
    () => onClick(step),
    "button accent",
  );
  b.setAttribute("aria-describedby", "outreach-hint");
  wrap.append(b);
  return wrap;
}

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
  /** `nextStepButton` */
  next: HTMLElement;
  /** `outreachSection` */
  outreach: HTMLElement;
  /** `contactApplicationsSection` */
  applications: HTMLElement;
}

/**
 * A person's page: the next step first, then outreach and notes, with job history and the
 * corrections (name, link, download, delete) folded away (F-222).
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
    parts.next,
    parts.people.notice,
    contactFacts(source, c),
    parts.outreach,
    section("Your notes", parts.note),
    section("Where they work now", parts.role),
    parts.applications,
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
    i.total > 0 ? fact("Last contact", formatDate(i.last)) : null,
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
          wholeCompanyHint(source),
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
const wholeCompanyHint = (source: Source) =>
  el(
    "p",
    { class: "hint" },
    "Or fill in a whole company at once: choose Fill in who works here on its page or on your ",
    targetsLink(source, "target list"),
    ".",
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

// --- Outreach (F-211) ---

export interface OutreachPageActions {
  /** Resolves to the pitch as saved (null when cleared), or undefined when saving failed. */
  savePitch(pitch: string): Promise<string | null | undefined>;
}

const PITCH_HINT = "One or two sentences about you. Drafts use it; rolodex never sends anything.";

/** The user's pitch: a textarea that marks itself unsaved, like the note form. */
function pitchForm(source: Source, pitch: string | null, on: OutreachPageActions): HTMLElement {
  const text = el("textarea", {
    id: "pitch",
    rows: "3",
    maxlength: String(MAX_PITCH_CHARS),
    "aria-describedby": "pitch-hint",
  });
  text.value = pitch ?? "";
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "pitch-form" },
    el("label", { for: "pitch" }, "Your pitch"),
    text,
    el(
      "p",
      { id: "pitch-hint", class: "hint" },
      source === "sample" ? `${PITCH_HINT} ${sampleHint}` : PITCH_HINT,
    ),
    save,
  );
  trackForm(
    form,
    save,
    () => ({ pitch: text.value }),
    async (v) => {
      const saved = await on.savePitch(v.pitch);
      return saved === undefined ? null : { pitch: saved ?? "" };
    },
    (v) => {
      text.value = v.pitch;
    },
  );
  return form;
}

const outreachRows = (source: Source, rows: OutreachRow[], today: string): Child[][] =>
  rows.map((r) => [
    contactLink(source, r),
    r.company ?? "Unknown",
    stageText(r.stage),
    formatDate(r.stageOn),
    r.followUpOn === null
      ? "None"
      : el("span", { class: r.due ? "due" : "" }, followUpText(r.followUpOn, today)),
  ]);

const OUTREACH_HEADERS = ["Name", "Company", "Stage", "Since", "Follow up"];

/** The Outreach page: the pitch, who to follow up with today, and everyone by stage. */
export function outreachView(
  source: Source,
  list: OutreachList,
  pitch: string | null,
  today: string,
  on: OutreachPageActions,
): HTMLElement {
  const due = list.people.filter((p) => p.due);
  const byStage = OUTREACH_STAGES.map((stage) => ({
    stage,
    rows: list.people.filter((p) => p.stage === stage),
  })).filter((g) => g.rows.length > 0);
  return el(
    "div",
    { class: "outreach" },
    heading("Outreach"),
    el(
      "p",
      {},
      "Who you've asked for help and where each conversation stands. Rolodex keeps stages and dates, never messages, and sends nothing.",
    ),
    section("Your pitch", pitchForm(source, pitch, on)),
    list.total === 0
      ? section(
          "Everyone you've reached out to",
          el("p", {}, "No one yet. Open a person and record that you contacted them."),
        )
      : null,
    list.total > 0
      ? section(
          "Follow up today",
          due.length === 0
            ? el("p", {}, "No one to follow up with today.")
            : table("Follow up today", OUTREACH_HEADERS, outreachRows(source, due, today)),
        )
      : null,
    list.total > 0
      ? section(
          "Everyone you've reached out to",
          ...byStage.flatMap((g) => [
            el("h3", {}, `${stageText(g.stage)} (${number.format(g.rows.length)})`),
            table(
              `${stageText(g.stage)}: everyone at this stage`,
              OUTREACH_HEADERS,
              outreachRows(source, g.rows, today),
            ),
          ]),
        )
      : null,
  );
}

export interface OutreachInput {
  /** "" for not started. */
  stage: string;
  /** "" for today. */
  on: string;
  company: string;
  /** "" for none. */
  followUp: string;
}

export interface OutreachFormActions {
  /** Resolves to the contact as saved, or null when saving failed or there was nothing to save. */
  save(value: OutreachInput, initial: OutreachInput): Promise<ContactDetail | null>;
  stop(): void;
  /** Resolves to a fresh draft, or null when it failed. */
  draft(): Promise<Draft | null>;
}

const outreachInput = (c: ContactDetail): OutreachInput => ({
  stage: c.outreach?.stage ?? "",
  on: "",
  company: c.outreach ? (c.outreach.company ?? "") : (c.current?.company ?? ""),
  followUp: c.outreach?.followUpOn ?? "",
});

const MISSING_TEXT: Record<Draft["missing"][number], (source: Source) => Child> = {
  pitch: (source) => el("span", {}, outreachLink(source, "Add your pitch on the Outreach page")),
  role: (source) =>
    el("span", {}, targetsLink(source, "Add the role you're after on the targets page")),
  company: () => "Add their company above, then save.",
};

/** A draft message in a read-only box, a Copy button and what to add for a better one. */
export function draftBox(source: Source, d: Draft, onCopy: (text: HTMLTextAreaElement) => void) {
  const text = el("textarea", { id: "draft", rows: "12", readonly: "" });
  text.value = d.message;
  return el(
    "div",
    { class: "draft" },
    el("label", { for: "draft" }, "Draft message"),
    text,
    el(
      "p",
      { class: "hint" },
      "Rolodex doesn't keep or send this. Copy it into your own message and edit it as you like.",
    ),
    d.missing.length > 0
      ? el(
          "ul",
          { class: "missing" },
          ...d.missing.map((m) => el("li", {}, MISSING_TEXT[m](source))),
        )
      : null,
    el(
      "div",
      { class: "actions" },
      button("Copy", () => onCopy(text)),
    ),
  );
}

/**
 * A contact's outreach: stage, day, company and follow-up, the stage history, a draft and
 * "Stop tracking". The whole section is redrawn after a save (main.ts), never the page.
 */
export function outreachSection(
  source: Source,
  c: ContactDetail,
  today: string,
  on: OutreachFormActions,
  onCopy: (text: HTMLTextAreaElement) => void,
): HTMLElement {
  const o = c.outreach;
  const stage = el("select", { id: "outreach-stage", "aria-describedby": "outreach-hint" });
  if (!o) stage.append(el("option", { value: "" }, "Not started"));
  for (const s of OUTREACH_STAGES) stage.append(el("option", { value: s }, stageText(s)));
  const day = el("input", { id: "outreach-on", type: "date", "aria-describedby": "outreach-hint" });
  const company = el("input", {
    id: "outreach-company",
    autocomplete: "off",
    maxlength: String(MAX_ROLE_CHARS),
  });
  const followUp = el("input", {
    id: "outreach-follow-up",
    type: "date",
    "aria-describedby": "follow-up-hint",
  });
  const fill = (v: OutreachInput) => {
    stage.value = v.stage;
    day.value = v.on;
    company.value = v.company;
    followUp.value = v.followUp;
  };
  const initial = outreachInput(c);
  fill(initial);
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "outreach-form" },
    el("label", { for: "outreach-stage" }, "Stage"),
    stage,
    el("label", { for: "outreach-on" }, "On"),
    day,
    el(
      "p",
      { id: "outreach-hint", class: "hint" },
      "The day they reached this stage. Leave it blank for today.",
    ),
    el("label", { for: "outreach-company" }, "Company"),
    company,
    el("label", { for: "outreach-follow-up" }, "Follow up on"),
    followUp,
    el(
      "p",
      { id: "follow-up-hint", class: "hint" },
      "Contacted sets a follow-up 5 business days later. Change it, or clear it for none.",
    ),
    save,
  );
  const read = (): OutreachInput => ({
    stage: stage.value,
    on: day.value,
    company: company.value,
    followUp: followUp.value,
  });
  trackForm(form, save, read, async (v) => ((await on.save(v, initial)) ? v : null));

  const slot = el("div", { class: "draft-slot" });
  const draft = button(
    "Draft a message",
    async () => {
      const d = await on.draft();
      if (d) {
        slot.replaceChildren(draftBox(source, d, onCopy));
        slot.querySelector<HTMLElement>("#draft")?.focus();
      }
    },
    "button secondary",
  );
  const stop = o ? button("Stop tracking", on.stop, "button secondary") : null;

  const node = section(
    "Outreach",
    o
      ? el(
          "p",
          { class: "sub" },
          `${stageText(o.stage)} since ${formatDate(o.stageOn)}. Follow up: ${followUpText(o.followUpOn, today)}.`,
        )
      : el(
          "p",
          { class: "hint" },
          "Record when you ask them for help, and rolodex reminds you to follow up.",
        ),
    form,
    o && o.events.length > 0
      ? el(
          "ul",
          { class: "events", "aria-label": "Stage history" },
          ...o.events.map((e) => el("li", {}, `${stageText(e.stage)}, ${formatDate(e.on)}`)),
        )
      : null,
    el("div", { class: "actions" }, draft, stop),
    slot,
  );
  node.classList.add("outreach-section");
  return node;
}

// --- Applications (F-212) ---

const APP_STAGE_TEXT: Record<ApplicationStage, string> = {
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  accepted: "Accepted",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  no_reply: "No reply",
};
export const appStageText = (s: ApplicationStage): string => APP_STAGE_TEXT[s] ?? "Unknown";

const CHANNEL_TEXT: Record<ApplicationChannel, string> = {
  referral: "Referral",
  recruiter: "Recruiter",
  network: "Your network",
  direct: "Applied directly",
};
export const channelText = (c: ApplicationChannel): string => CHANNEL_TEXT[c] ?? "Unknown";

const CHANNEL_HINT: Record<ApplicationChannel, string> = {
  referral: "Referral: someone referred you",
  recruiter: "Recruiter: a recruiter put you forward",
  network: "Your network: you talked to someone you know first",
  direct: "Applied directly: no one you know was involved",
};

const PART_TEXT: Record<ApplicationPart, string> = {
  referrer: "Referred you",
  recruiter: "Recruiter",
  contact: "You talked to them",
};
export const partText = (p: ApplicationPart): string => PART_TEXT[p] ?? "Unknown";

/** "Data Engineer at Acme", or the company alone. */
export const applicationTitle = (a: { company: string; jobTitle: string | null }): string =>
  a.jobTitle ? `${a.jobTitle} at ${a.company}` : a.company;

const applicationLink = (
  source: Source,
  a: { id: number; company: string; jobTitle: string | null },
) => el("a", { href: hashFor(source, { name: "application", id: a.id }) }, applicationTitle(a));

const applicationsLink = (source: Source, text: string) =>
  el("a", { href: hashFor(source, { name: "applications" }) }, text);

function selectOf<T extends string>(
  id: string,
  values: readonly T[],
  text: (v: T) => string,
  describedBy?: string,
): HTMLSelectElement {
  const s = el("select", { id, ...(describedBy ? { "aria-describedby": describedBy } : {}) });
  for (const v of values) s.append(el("option", { value: v }, text(v)));
  return s;
}

export interface ApplicationInput {
  company: string;
  jobTitle: string;
  /** "" for today. */
  appliedOn: string;
  channel: string;
}

export interface ApplicationsPageActions {
  /** Resolves to true once recorded (main.ts then opens it). */
  add(value: ApplicationInput): Promise<boolean>;
}

/** "2 of 5": how many of a channel's applications reached a step. */
const ofText = (n: number, total: number) => `${number.format(n)} of ${number.format(total)}`;

/** The report: per way of applying, how far applications got. Counts, never percentages. */
export function applicationReportTable(report: ChannelReport[]): HTMLElement {
  return table(
    "Which way of applying gets you interviews",
    ["How you applied", "Applications", "Reached screening", "Reached interview", "Offers"],
    report.map((r) => [
      channelText(r.channel),
      number.format(r.applications),
      ofText(r.screening, r.applications),
      ofText(r.interview, r.applications),
      ofText(r.offer, r.applications),
    ]),
  );
}

const applicationRows = (source: Source, rows: ApplicationRow[]): Child[][] =>
  rows.map((a) => [
    applicationLink(source, a),
    channelText(a.channel),
    appStageText(a.stage),
    formatDate(a.stageOn),
    a.people.length === 0
      ? "None"
      : el("span", {}, ...a.people.flatMap((p, i) => [i > 0 ? ", " : "", contactLink(source, p)])),
  ]);

const APPLICATION_HEADERS = ["Job", "How you applied", "Stage", "Since", "People"];

/** The Applications page: the report, a form to record one, and every application. */
export function applicationsView(
  source: Source,
  data: { list: ApplicationList; report: ChannelReport[] },
  on: ApplicationsPageActions,
): HTMLElement {
  const { list, report } = data;
  const open = list.applications.filter((a) => a.open);
  const closed = list.applications.filter((a) => !a.open);
  return el(
    "div",
    { class: "applications" },
    heading("Applications"),
    el(
      "p",
      {},
      "Each job you applied for, how you applied, how far it got and who helped. Rolodex keeps stages and dates, never the job ad or messages.",
    ),
    list.total > 0
      ? section(
          "Which way of applying gets you interviews",
          applicationReportTable(report),
          el(
            "p",
            { class: "hint" },
            "Counts what each application reached at any point, so an interview still counts if it ended in a rejection.",
          ),
        )
      : null,
    section("Record an application", newApplicationForm(on)),
    section(
      "In progress",
      open.length === 0
        ? el("p", {}, list.total === 0 ? "No applications yet." : "None in progress.")
        : table("Applications in progress", APPLICATION_HEADERS, applicationRows(source, open)),
    ),
    closed.length > 0
      ? section(
          "Finished",
          table("Finished applications", APPLICATION_HEADERS, applicationRows(source, closed)),
        )
      : null,
    list.total > list.applications.length
      ? el(
          "p",
          { class: "hint" },
          `Showing ${number.format(list.applications.length)} of ${number.format(list.total)}.`,
        )
      : null,
  );
}

function newApplicationForm(on: ApplicationsPageActions): HTMLElement {
  const [companyLabel, company] = textField(
    "app-company",
    "Company",
    MAX_ROLE_CHARS,
    "app-company-hint",
  );
  const [titleLabel, title] = textField(
    "app-title",
    "Job title",
    MAX_ROLE_CHARS,
    "app-company-hint",
  );
  const day = el("input", { id: "app-on", type: "date", "aria-describedby": "app-on-hint" });
  const channel = selectOf("app-channel", APPLICATION_CHANNELS, (c) => CHANNEL_HINT[c]);
  channel.value = "direct";
  const save = el("button", { type: "submit", class: "button" }, "Record application");
  const form = el(
    "form",
    { class: "application-form" },
    companyLabel,
    company,
    titleLabel,
    title,
    el("p", { id: "app-company-hint", class: "hint" }, "The job title is optional."),
    el("label", { for: "app-on" }, "Applied on"),
    day,
    el("p", { id: "app-on-hint", class: "hint" }, "Leave it blank for today."),
    el("label", { for: "app-channel" }, "How you applied"),
    channel,
    save,
  );
  const read = (): ApplicationInput => ({
    company: company.value,
    jobTitle: title.value,
    appliedOn: day.value,
    channel: channel.value,
  });
  trackForm(form, save, read, async (v) => ((await on.add(v)) ? v : null));
  return form;
}

export interface ApplicationEdit {
  stage: string;
  /** "" for today. */
  on: string;
  channel: string;
  jobTitle: string;
}

export interface ApplicationActions {
  /** Resolves to the application as saved, or null when saving failed or nothing changed. */
  save(value: ApplicationEdit, initial: ApplicationEdit): Promise<Application | null>;
  /** People whose name matches, or null when asking failed (already said). */
  find(text: string): Promise<ContactMatch[] | null>;
  link(contactId: number, part: string): void;
  unlink(person: ApplicationPerson): void;
  remove(): void;
}

const applicationEdit = (a: Application): ApplicationEdit => ({
  stage: a.stage,
  on: "",
  channel: a.channel,
  jobTitle: a.jobTitle ?? "",
});

/** One application: its stage and details, its history and the people behind it. */
export function applicationView(
  source: Source,
  a: Application | null,
  on: ApplicationActions,
): HTMLElement {
  if (!a) {
    return el(
      "div",
      {},
      heading("Application not found"),
      el("p", {}, "This application isn't in your rolodex. It may have been removed."),
    );
  }
  return el(
    "div",
    { class: "application" },
    heading(applicationTitle(a)),
    el(
      "p",
      { class: "sub" },
      `${appStageText(a.stage)} since ${formatDate(a.stageOn)}. Applied ${formatDate(a.appliedOn)}, ${channelText(a.channel).toLowerCase()}.`,
    ),
    applicationForm(a, on),
    peopleSection(source, a, on),
    el(
      "div",
      { class: "actions" },
      button("Remove this application", on.remove, "button secondary"),
    ),
  );
}

function applicationForm(a: Application, on: ApplicationActions): HTMLElement {
  const stage = selectOf("app-stage", APPLICATION_STAGES, appStageText, "app-stage-hint");
  const day = el("input", {
    id: "app-stage-on",
    type: "date",
    "aria-describedby": "app-stage-hint",
  });
  const channel = selectOf("app-edit-channel", APPLICATION_CHANNELS, (c) => CHANNEL_HINT[c]);
  const [titleLabel, title] = textField(
    "app-edit-title",
    "Job title",
    MAX_ROLE_CHARS,
    "app-title-hint",
  );
  const initial = applicationEdit(a);
  const fill = (v: ApplicationEdit) => {
    stage.value = v.stage;
    day.value = v.on;
    channel.value = v.channel;
    title.value = v.jobTitle;
  };
  fill(initial);
  const save = el("button", { type: "submit", class: "button" }, "Save");
  const form = el(
    "form",
    { class: "application-edit" },
    el("label", { for: "app-stage" }, "Stage"),
    stage,
    el("label", { for: "app-stage-on" }, "On"),
    day,
    el(
      "p",
      { id: "app-stage-hint", class: "hint" },
      "The day it reached this stage. Leave it blank for today.",
    ),
    el("label", { for: "app-edit-channel" }, "How you applied"),
    channel,
    titleLabel,
    title,
    el("p", { id: "app-title-hint", class: "hint" }, "Leave it blank if you don't want to say."),
    save,
  );
  const read = (): ApplicationEdit => ({
    stage: stage.value,
    on: day.value,
    channel: channel.value,
    jobTitle: title.value,
  });
  trackForm(form, save, read, async (v) => ((await on.save(v, initial)) ? v : null));
  return section(
    "Where it stands",
    form,
    el(
      "ul",
      { class: "events", "aria-label": "Stage history" },
      ...a.events.map((e) => el("li", {}, `${appStageText(e.stage)}, ${formatDate(e.on)}`)),
    ),
  );
}

function peopleSection(source: Source, a: Application, on: ApplicationActions): HTMLElement {
  const list =
    a.people.length === 0
      ? el(
          "p",
          {},
          "No one linked yet. Link who referred you, the recruiter, or anyone you talked to.",
        )
      : el(
          "ul",
          { class: "app-people" },
          ...a.people.map((p) =>
            el(
              "li",
              {},
              contactLink(source, p),
              ` · ${partText(p.part)}`,
              p.outreach
                ? ` · outreach: ${stageText(p.outreach.stage).toLowerCase()} since ${formatDate(p.outreach.stageOn)}`
                : "",
              " ",
              button(`Unlink ${p.name}`, () => on.unlink(p), "button secondary small"),
            ),
          ),
        );

  const name = el("input", {
    id: "app-find",
    type: "search",
    autocomplete: "off",
    "aria-describedby": "app-find-hint",
  });
  const part = selectOf("app-part", APPLICATION_PARTS, partText);
  const results = el("div", { class: "app-find-results", role: "status" });
  const find = el("button", { type: "submit", class: "button secondary" }, "Find");
  const form = el(
    "form",
    { class: "app-find" },
    el("label", { for: "app-find" }, "Name"),
    name,
    el("p", { id: "app-find-hint", class: "hint" }, "Type part of their name, then pick them."),
    el("label", { for: "app-part" }, "What they did"),
    part,
    find,
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (name.value.trim() === "") {
      results.replaceChildren(el("p", {}, "Type a name first."));
      return;
    }
    const found = await on.find(name.value);
    if (found === null) return;
    const linked = new Set(a.people.filter((p) => p.part === part.value).map((p) => p.id));
    const choices = found.filter((m) => !linked.has(m.id)).slice(0, 10);
    results.replaceChildren(
      choices.length === 0
        ? el("p", {}, "No one by that name who isn't linked already.")
        : el(
            "ul",
            {},
            ...choices.map((m) =>
              el(
                "li",
                {},
                button(`Link ${m.name}`, () => on.link(m.id, part.value), "button secondary small"),
                [m.title, m.company].filter(Boolean).length > 0
                  ? ` ${[m.title, m.company].filter(Boolean).join(" at ")}`
                  : "",
              ),
            ),
          ),
    );
  });
  return section("People", list, el("h3", {}, "Link a person"), form, results);
}

/** On a contact's page: the applications they're linked to, and a way to link another. */
export function contactApplicationsSection(
  source: Source,
  linked: ApplicationRow[],
  all: ApplicationRow[],
  contactId: number,
  onLink: (applicationId: number, part: string) => void,
): HTMLElement {
  const mine = (a: ApplicationRow) =>
    a.people.filter((p) => p.id === contactId).map((p) => partText(p.part).toLowerCase());
  const choices = all.filter((a) => a.open || linked.some((l) => l.id === a.id));
  const app = el("select", { id: "contact-app" });
  for (const a of choices) {
    app.append(el("option", { value: String(a.id) }, applicationTitle(a)));
  }
  const part = selectOf("contact-app-part", APPLICATION_PARTS, partText);
  const form = el(
    "form",
    { class: "contact-app-form" },
    el("label", { for: "contact-app" }, "Application"),
    app,
    el("label", { for: "contact-app-part" }, "What they did"),
    part,
    el("button", { type: "submit", class: "button secondary" }, "Link"),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (app.value !== "") onLink(Number(app.value), part.value);
  });
  const node = section(
    "Applications",
    linked.length === 0
      ? el("p", { class: "hint" }, "Not linked to any of your applications.")
      : el(
          "ul",
          {},
          ...linked.map((a) =>
            el(
              "li",
              {},
              applicationLink(source, a),
              ` · ${mine(a).join(", ")} · ${appStageText(a.stage).toLowerCase()}`,
            ),
          ),
        ),
    choices.length > 0
      ? form
      : el(
          "p",
          { class: "hint" },
          applicationsLink(source, "Record an application"),
          " to link them to it.",
        ),
  );
  node.classList.add("contact-applications");
  return node;
}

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
