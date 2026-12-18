// Routes, wording and page rendering. Export text is untrusted: every string
// reaches the page as a text node or a checked attribute, never as HTML.
import type {
  ContactDetail,
  ImportResult,
  LostTouchRow,
  Stats,
  WhereResult,
  WhoAtRow,
} from "../core/index";
import { AppError } from "./client";
import type { SearchResult, Source } from "./protocol";

// --- Routes ---

export type Page =
  | { name: "home" }
  | { name: "company"; company: string }
  | { name: "contact"; contactId: number }
  | { name: "search"; text: string };

export interface Route {
  source: Source;
  page: Page;
}

/**
 * `#/`, `#/company/<name>`, `#/contact/<id>`, `#/search/<text>`, each also under
 * `#/sample/`. The source is in the address because contact ids differ between
 * the two databases: Back and reload must not open the wrong person.
 */
export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/");
  const source: Source = parts[0] === "sample" ? "sample" : "mine";
  if (source === "sample") parts.shift();
  const home: Route = { source, page: { name: "home" } };
  const [name, raw] = parts;
  if (parts.length !== 2 || !raw) return home;
  let value: string;
  try {
    value = decodeURIComponent(raw).trim();
  } catch {
    return home;
  }
  if (value === "") return home;
  if (name === "company") return { source, page: { name, company: value } };
  if (name === "search") return { source, page: { name, text: value } };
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
    case "company":
      return `${base}company/${encodeURIComponent(page.company)}`;
    case "contact":
      return `${base}contact/${page.contactId}`;
    case "search":
      return `${base}search/${encodeURIComponent(page.text)}`;
  }
}

// --- Wording ---

const ERROR_TEXT: Record<string, string> = {
  ARCHIVE_ERROR:
    "That doesn't look like a complete LinkedIn export. Choose the zip LinkedIn sent you, or the unpacked folder with Connections.csv in it.",
  CSV_ERROR: "A file in this export is damaged. Try downloading the export again.",
  IMPORT_ERROR:
    "A file in this export doesn't have the columns rolodex expects. LinkedIn may have changed its format.",
  USAGE_ERROR: "Rolodex couldn't use that. Check it and try again.",
  NO_FILES: "There was no file in that. Choose the zip LinkedIn sent you.",
  TOO_MANY: "Add one export at a time.",
  SCHEMA_TOO_NEW:
    "Your saved data was made by a newer version of rolodex. Reload the page to update.",
  WORKER_FAILED: "Rolodex stopped unexpectedly. Try again, or reload the page.",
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

const backLink = (source: Source) =>
  el("p", {}, el("a", { href: hashFor(source, { name: "home" }) }, "Back to your network"));

// --- Views ---

export function loadingView(): HTMLElement {
  return el("div", {}, heading("Opening your network…"));
}

export function startView(importer: HTMLElement): HTMLElement {
  return el(
    "div",
    {},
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

/** Drop zone and pickers. Dropping also works anywhere on the page (main.ts). */
export function importerView(onPick: (files: File[]) => void): HTMLElement {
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
    el("p", {}, el("strong", {}, "Drop your LinkedIn export here"), ", as a zip or a folder"),
    el(
      "div",
      { class: "actions" },
      button("Choose zip", () => zip.click()),
      button("Choose folder", () => folder.click(), "button secondary"),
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

export interface DashboardData {
  stats: Stats;
  where: WhereResult;
  lostTouch: LostTouchRow[];
}

export function dashboardView(
  source: Source,
  data: DashboardData,
  mine: { importer: HTMLElement; saved: boolean; onDelete(): void } | null,
): HTMLElement {
  const { stats, where, lostTouch } = data;
  const total = (n: number, label: string) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, number.format(n)));
  return el(
    "div",
    {},
    heading("Your network"),
    searchForm(source, ""),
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
        ? el(
            "p",
            {},
            "None of your exports list companies. LinkedIn removed them on December 20, 2026.",
          )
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
    mine &&
      section(
        "Your data",
        el(
          "p",
          {},
          mine.saved
            ? "Your network is stored in this browser only. Keep your export file too: browsers can clear a site's data, and Safari may do so if you don't visit for a week. Importing it again is safe."
            : "Nothing is being saved. Keep your export file, so you can import it again.",
        ),
        button("Delete my data", mine.onDelete, "button danger"),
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

export function companyView(source: Source, company: string, rows: WhoAtRow[]): HTMLElement {
  const current = rows.filter((r) => r.status === "current");
  const former = rows.filter((r) => r.status === "former");
  return el(
    "div",
    {},
    backLink(source),
    heading(company),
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

export function contactView(source: Source, c: ContactDetail | null): HTMLElement {
  if (!c) {
    return el(
      "div",
      {},
      backLink(source),
      heading("Contact not found"),
      el("p", {}, "This person isn't in your imported exports."),
    );
  }
  const fact = (label: string, value: Child) =>
    el("div", {}, el("dt", {}, label), el("dd", {}, value));
  const role = [c.current?.title, c.current?.company].filter(Boolean).join(" at ");
  const i = c.interactions;
  const kinds = Object.entries(i.byKind).map(([k, n]) => {
    const [one, many] = KINDS[k] ?? ["interaction", "interactions"];
    return plural(n, one, many);
  });
  // Sample people don't exist, so their profile addresses lead nowhere.
  const href = source === "sample" ? null : profileHref(c.profileUrl);
  return el(
    "div",
    {},
    backLink(source),
    heading(c.name),
    role ? el("p", { class: "sub" }, role) : null,
    el(
      "dl",
      { class: "facts" },
      fact("Email", c.email ?? "Not in your exports"),
      fact("Connected", c.isConnection ? formatDate(c.connectedOn) : "Not a connection"),
      fact("Interactions", kinds.length > 0 ? kinds.join(", ") : "None recorded"),
      i.total > 0 ? fact("First contact", formatDate(i.first)) : null,
      i.total > 0 ? fact("Last contact", formatDate(i.last)) : null,
      href ? fact("Profile", el("a", { href, rel: "noreferrer" }, "View on LinkedIn")) : null,
    ),
    section(
      "Job history",
      c.history.length === 0
        ? el("p", {}, "Your exports don't list a job for this person.")
        : table(
            "Job history",
            ["Seen in export", "Company", "Title"],
            c.history.map((h) => [
              formatDate(h.observedOn),
              h.company ? companyLink(source, h.company) : "Unknown",
              h.title ?? "Unknown",
            ]),
          ),
    ),
  );
}

export function searchView(source: Source, text: string, r: SearchResult): HTMLElement {
  return el(
    "div",
    {},
    backLink(source),
    heading(`Results for “${text}”`),
    searchForm(source, text),
    section(
      "People at a matching company",
      r.atCompany.length === 0
        ? el("p", {}, "No company matches.")
        : peopleTable(source, "People at a matching company", r.atCompany),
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
  );
}

/** A modal that asks before deleting. Escape and Cancel both keep the data. */
export function deleteDialog(saved: boolean, onConfirm: () => void): HTMLDialogElement {
  const dialog = el("dialog", { "aria-labelledby": "delete-title" });
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener("close", () => dialog.remove());
  dialog.append(
    el("h2", { id: "delete-title" }, "Delete your data?"),
    el(
      "p",
      {},
      saved
        ? "This removes every contact and import from this browser. Your export file isn't touched, so you can import it again."
        : "This removes what you imported in this tab. Data saved earlier in this browser isn't touched.",
    ),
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
