// Page controller: reads the address, asks the Worker, shows a view.
import type { ContactDetail, FillInList } from "../core/index";
import { isThin } from "../core/queries";
import { AppError, Client } from "./client";
import { readDrop, readPick } from "./files";
import type { Api, ImportInput, Source } from "./protocol";
import {
  backupCounts,
  blockedView,
  button,
  companyView,
  contactRoleLine,
  contactView,
  dashboardView,
  dateView,
  deleteDialog,
  el,
  errorText,
  errorView,
  type FillActions,
  fillView,
  hashFor,
  historySection,
  importerView,
  importSummary,
  loadingView,
  type NoteInput,
  noteForm,
  type Page,
  parseRoute,
  type RoleInput,
  restoreSummary,
  roleForm,
  searchView,
  startView,
  type TargetActions,
  targetControl,
  targetsSection,
  targetsView,
} from "./views";

const byId = (id: string): HTMLElement => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`missing #${id}`);
  return node;
};
const view = byId("view");
const banner = byId("banner");
const status = byId("status");

const client = new Client(
  () => new Worker(new URL("./worker.js", import.meta.url), { type: "module" }),
);

/** Set while the user's own storage is open in the current Worker. */
let storage: Api["open"]["data"]["storage"] | null = null;
/** An in-memory session ended with its Worker. Its contact ids mean nothing in another database. */
let memoryLost = false;
/** The open in progress, shared so overlapping renders can't restart each other's Worker. */
let opening: Promise<Api["open"]["data"]> | null = null;
/** An import or delete is running. One at a time. */
let busy = false;
/** Goes up with each render, so a slow reply can't replace a newer view. */
let turn = 0;
let firstRender = true;
/** The address of the view on screen, to go back to if the user stays to save a note. */
let shownHash = location.hash;

/** The note and role forms mark themselves while they hold changes that aren't saved (views.ts). */
const unsavedForm = () => view.querySelector("[data-unsaved]");

const isCode = (e: unknown, code: string) => e instanceof AppError && e.code === code;

function notify(lines: string[], kind: "info" | "error" = "info"): void {
  status.className = lines.length > 0 ? `status ${kind}` : "";
  status.replaceChildren(...lines.map((l) => el("p", {}, l)));
}

function showView(node: HTMLElement): void {
  view.replaceChildren(node);
  const h1 = node.querySelector("h1");
  document.title = `${h1?.textContent ?? "Your network"} | rolodex`;
  // A form field marked for it takes the focus, even on page load. Otherwise leave
  // focus alone on page load, and move it to the heading when the view changes.
  const field = node.querySelector<HTMLElement>("[data-autofocus]");
  if (field) field.focus();
  else if (!firstRender) h1?.focus();
  firstRender = false;
}

function showBanner(source: Source): void {
  banner.replaceChildren();
  if (source === "sample") {
    banner.append(
      el(
        "div",
        { class: "banner" },
        el("p", {}, el("strong", {}, "Sample data."), " These people are made up."),
        button("Exit sample", () => go("mine", { name: "home" }), "button secondary"),
      ),
    );
  } else if (storage === "memory") {
    banner.append(
      el(
        "div",
        { class: "banner" },
        el(
          "p",
          {},
          el("strong", {}, "Not saving."),
          " Your data is gone when you close or reload this tab.",
        ),
      ),
    );
  }
}

/** Go to a page, rendering even when the address is already right. */
function go(source: Source, page: Page): void {
  const hash = hashFor(source, page);
  if (location.hash === hash) void render();
  else location.hash = hash;
}

function restart(): void {
  client.restart();
  storage = null;
}

/** Open the user's storage if this Worker hasn't yet. */
async function ensureOpen(): Promise<void> {
  if (storage !== null) return;
  opening ??= client.openMine().finally(() => {
    opening = null;
  });
  storage = (await opening).storage;
}

/** The Worker stopped, and its open databases with it. */
function workerLost(): void {
  if (storage === "memory") memoryLost = true;
  storage = null;
}

/** Before changing data from a view already on screen: reopen storage if its Worker stopped. */
async function ensureSameData(source: Source): Promise<void> {
  if (source !== "mine") return;
  if (memoryLost) throw new AppError("WORKER_FAILED", "the in-memory session is gone");
  await ensureOpen();
}

/** Build the view for a page whose data source is open. */
async function pageView(source: Source, page: Page): Promise<HTMLElement> {
  switch (page.name) {
    case "company": {
      const { company } = page;
      const [rows, target] = await Promise.all([
        client.request("whoAt", source, { company, exact: true }),
        client.request("findTarget", source, { company }),
      ]);
      const control = targetControl(
        source,
        target !== null,
        () => void addCompany(source, company, control),
      );
      return companyView(source, company, rows, control);
    }
    case "contact": {
      const contact = await client.request("contact", source, { contactId: page.contactId });
      const role = contact && roleForm(source, contact, (v) => saveRole(source, contact, v));
      const form = contact && noteForm(source, contact, (v) => saveNote(source, contact, v));
      return contactView(source, contact, role, form);
    }
    case "targets": {
      const [targets, stats] = await Promise.all([
        client.request("targets", source, {}),
        client.request("stats", source, {}),
      ]);
      const thin = isThin(stats);
      return targetsView(source, targets, targetActions(source, page, thin), thin);
    }
    case "search": {
      const [found, stats] = await Promise.all([
        client.request("search", source, { text: page.text }),
        client.request("stats", source, {}),
      ]);
      return searchView(source, page.text, found, isThin(stats));
    }
    case "fill":
      return fillPage(source, await client.request("fillInList", source, { limit: FILL_BATCH }));
    case "home": {
      const [stats, where, lostTouch, targets] = await Promise.all([
        client.request("stats", source, {}),
        client.request("where", source, { limit: 25 }),
        client.request("lostTouch", source, { limit: 10 }),
        client.request("targets", source, {}),
      ]);
      if (source === "mine" && stats.imports.length === 0) return startView(importer());
      const thin = isThin(stats);
      const fill = thin ? await client.request("fillInList", source, { limit: 5 }) : null;
      return dashboardView(
        source,
        {
          stats,
          where,
          lostTouch,
          targets: targetsSection(source, targets, targetActions(source, page, thin), thin),
          fill,
        },
        source === "mine"
          ? {
              importer: importer(),
              saved: storage === "opfs",
              onDownload: () => void downloadNotes().then((line) => notify([line])),
              onRestore: (file) => void restoreNotes(file),
              onDelete: confirmDelete,
            }
          : null,
      );
    }
  }
}

async function render(): Promise<void> {
  const mineTurn = ++turn;
  const { source, page } = parseRoute(location.hash);
  showBanner(source);
  let next: HTMLElement;
  try {
    if (source === "mine" && storage === null) {
      view.replaceChildren(loadingView());
      await ensureOpen();
      memoryLost = false;
    }
    next = await pageView(source, page);
  } catch (e) {
    if (isCode(e, "WORKER_FAILED")) workerLost();
    if (mineTurn !== turn) return;
    if (isCode(e, "STORAGE_UNAVAILABLE")) {
      next = blockedView({ retry, memory: () => void continueInMemory() });
    } else {
      next = errorView(e, retry);
    }
  }
  if (mineTurn !== turn) return;
  showBanner(source);
  showView(next);
}

function retry(): void {
  // A healthy in-memory session would be lost with its Worker, so keep it.
  if (storage !== "memory") restart();
  void render();
}

async function continueInMemory(): Promise<void> {
  try {
    storage = (await client.request("open", "mine", { allowMemory: true })).storage;
    memoryLost = false;
  } catch (e) {
    showView(errorView(e, retry));
    return;
  }
  await render();
}

// --- Notes and targets ---

/** Show an error without leaving the view, so nothing typed is lost. */
function fail(e: unknown): void {
  // NOT_OPEN: the Worker stopped while idle, and a new one answered.
  if (isCode(e, "WORKER_FAILED") || isCode(e, "NOT_OPEN")) workerLost();
  notify([errorText(e)], "error");
}

async function saveNote(
  source: Source,
  contact: ContactDetail,
  value: NoteInput,
): Promise<ContactDetail | null> {
  try {
    await ensureSameData(source);
    const saved = await client.request("setNote", source, { contactId: contact.id, ...value });
    notify([`Saved your notes on ${contact.name}.`]);
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

async function saveRole(
  source: Source,
  contact: ContactDetail,
  value: RoleInput,
): Promise<ContactDetail | null> {
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("setRole", source, { contactId: contact.id, ...value });
    if (!saved) return null;
    notify([
      saved.role ? `Saved where ${contact.name} works.` : `Removed where ${contact.name} works.`,
    ]);
    if (shown === turn) {
      // Only the parts that show the role, so an unsaved note is left alone.
      view.querySelector(".contact-role")?.replaceWith(contactRoleLine(saved));
      view.querySelector(".history")?.replaceWith(historySection(source, saved));
    }
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** How many people the fill-in page asks for at a time (the core's most). */
const FILL_BATCH = 150;

/**
 * The fill-in page. Keeps the list here, drops each person once saved, sends
 * skips to the end (for this visit only), and asks again when the list runs out.
 */
function fillPage(source: Source, first: FillInList): HTMLElement {
  const shown = turn;
  let list: FillInList = { ...first, people: [...first.people] };
  const draw = () => fillView(source, list, actions);
  const redraw = async () => {
    if (list.people.length === 0 && list.total > 0) {
      try {
        const next = await client.request("fillInList", source, { limit: FILL_BATCH });
        if (shown !== turn) return;
        list = { ...next, people: [...next.people] };
      } catch (e) {
        fail(e);
        return;
      }
    }
    if (shown !== turn) return; // the user has gone to another view
    const node = draw();
    view.querySelector(".fill")?.replaceWith(node);
    (node.querySelector<HTMLElement>("[data-autofocus]") ?? node.querySelector("h1"))?.focus();
  };
  const actions: FillActions = {
    save: async (person, company, title) => {
      try {
        await ensureSameData(source);
        const saved = await client.request("setRole", source, {
          contactId: person.id,
          company,
          title,
        });
        notify([`Saved ${person.name}.`]);
        list.people = list.people.filter((p) => p.id !== person.id);
        // A title alone leaves them without a company: still to go, but not now.
        if (saved?.role?.company) {
          list.filled++;
          list.total = Math.max(0, list.total - 1);
        }
        await redraw();
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
    skip: (person) => {
      list.people = [...list.people.filter((p) => p.id !== person.id), person];
      notify([`Skipped ${person.name} for now.`]);
      void redraw();
    },
  };
  return draw();
}

/** Change the target list, then redraw only its part of the page and keep the focus there. */
function targetActions(source: Source, page: Page, thin = false): TargetActions {
  const change = async (run: () => Promise<string>) => {
    const shown = turn;
    try {
      await ensureSameData(source);
      const line = await run();
      const targets = await client.request("targets", source, {});
      if (shown !== turn) return; // the user has gone to another view
      const draw = page.name === "targets" ? targetsView : targetsSection;
      view
        .querySelector(".targets")
        ?.replaceWith(draw(source, targets, targetActions(source, page, thin), thin));
      notify([line]);
      document.getElementById("add-target")?.focus();
    } catch (e) {
      fail(e);
    }
  };
  return {
    add: (company) =>
      void change(async () => {
        const { target, added } = await client.request("addTarget", source, { company });
        return added
          ? `Added ${target.name} to your targets.`
          : `${target.name} is already on your target list.`;
      }),
    remove: (target) =>
      void change(async () => {
        await client.request("removeTarget", source, { targetId: target.id });
        return `Removed ${target.name} from your targets.`;
      }),
  };
}

async function addCompany(source: Source, company: string, control: HTMLElement): Promise<void> {
  try {
    await ensureSameData(source);
    const { target } = await client.request("addTarget", source, { company });
    notify([`Added ${target.name} to your targets.`]);
    const next = targetControl(source, true, () => {});
    control.replaceWith(next);
    next.querySelector("a")?.focus();
  } catch (e) {
    fail(e);
  }
}

/** Start the download. Resolves to a line saying what happened; never rejects. */
async function downloadNotes(): Promise<string> {
  try {
    await ensureSameData("mine");
    const { text, people, roles, targets } = await client.request("backup", "mine", {});
    if (people + roles + targets === 0) {
      return "You have no notes, strengths, companies or targets to download yet.";
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = el("a", { href: url, download: `rolodex-notes-${today()}.json`, hidden: "" });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000); // Safari reads it after the click returns
    return `Downloading ${backupCounts(people, roles, targets)}. Check the file is there before you delete anything.`;
  } catch (e) {
    if (isCode(e, "WORKER_FAILED") || isCode(e, "NOT_OPEN")) workerLost();
    return `The download didn't work. ${errorText(e)}`;
  }
}

async function restoreNotes(file: File): Promise<void> {
  if (busy) return;
  busy = true;
  notify(["Restoring…"]);
  try {
    await ensureSameData("mine");
    const result = await client.request("restore", "mine", { file });
    notify(restoreSummary(result));
    if (parseRoute(location.hash).source === "mine" && !unsavedForm()) await render();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

// --- Import ---

function importer(): HTMLElement {
  const slot = el("div");
  slot.className = "importer";
  slot.append(importerView((files) => void importFrom(() => readPick(files))));
  return slot;
}

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Swap the drop zone for the date question. */
function askDate(input: ImportInput): void {
  const slot = view.querySelector(".importer");
  if (!slot) return;
  const form = dateView(
    today(),
    (date) => void importFrom(() => input, date),
    () => {
      notify([]);
      slot.replaceWith(importer());
    },
  );
  slot.replaceChildren(form);
  form.querySelector("input")?.focus();
}

async function importFrom(
  read: () => ImportInput | Promise<ImportInput>,
  exportDate?: string,
): Promise<void> {
  if (busy) return;
  busy = true;
  notify(["Importing…"]);
  try {
    // `read` runs now, before any await: a drop's files are only available in its event.
    const input = await read();
    try {
      const result = await client.request("import", "mine", { input, exportDate });
      notify(importSummary(result));
      if (result.status === "imported" && storage === "opfs") {
        // Asks the browser not to clear the data on its own. It may say no.
        void navigator.storage?.persist?.().catch(() => false);
      }
      // The user may have opened a contact and started a note while this ran.
      if (parseRoute(location.hash).source === "mine" && !unsavedForm()) await render();
    } catch (e) {
      if (!isCode(e, "EXPORT_DATE_REQUIRED")) throw e;
      notify(["This export needs a date."]);
      askDate(input);
    }
  } catch (e) {
    notify([errorText(e)], "error");
    if (isCode(e, "WORKER_FAILED")) {
      workerLost();
      if (!unsavedForm()) await render();
    }
  } finally {
    busy = false;
  }
}

// --- Delete ---

function confirmDelete(): void {
  if (busy) return;
  const dialog = deleteDialog(storage === "opfs", downloadNotes, () => void deleteData());
  document.body.append(dialog);
  dialog.showModal();
}

async function deleteData(): Promise<void> {
  if (busy) return;
  busy = true;
  let message: [string[], "info" | "error"] = [["Your data was deleted."], "info"];
  try {
    await client.request("destroy", "mine", {});
  } catch {
    message = [
      [
        "Rolodex couldn't delete everything. Try again, or clear this site's data in your browser settings.",
      ],
      "error",
    ];
  }
  restart();
  busy = false;
  go("mine", { name: "home" });
  notify(...message);
}

// --- Events ---

const LEAVE = "Your changes on this page aren't saved. Leave without saving?";

window.addEventListener("beforeunload", (e) => {
  if (unsavedForm()) e.preventDefault();
});

window.addEventListener("hashchange", () => {
  const form = unsavedForm();
  if (form) {
    if (!window.confirm(LEAVE)) {
      // The address has already changed. Put it back; this fires no hashchange.
      history.pushState(null, "", shownHash || "#/");
      return;
    }
    form.removeAttribute("data-unsaved"); // asked once
  }
  shownHash = location.hash;
  if (!busy) notify([]);
  void render();
});

// Without this, a file dropped beside the drop zone would replace the page.
window.addEventListener("dragover", (e) => {
  e.preventDefault();
  view.querySelector(".drop")?.classList.add("over");
});
window.addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) view.querySelector(".drop")?.classList.remove("over");
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  view.querySelector(".drop")?.classList.remove("over");
  const items = e.dataTransfer?.items;
  if (items && view.querySelector(".importer")) void importFrom(() => readDrop([...items]));
});

// The address hash holds the route, so the skip link can't use it.
document.querySelector(".skip-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  byId("main").focus();
});

void render();
