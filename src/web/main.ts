// Page controller: reads the address, asks the Worker, shows a view.
import { AppError, Client } from "./client";
import { readDrop, readPick } from "./files";
import type { Api, ImportInput, Source } from "./protocol";
import {
  blockedView,
  button,
  companyView,
  contactView,
  dashboardView,
  dateView,
  deleteDialog,
  el,
  errorText,
  errorView,
  hashFor,
  importerView,
  importSummary,
  loadingView,
  type Page,
  parseRoute,
  searchView,
  startView,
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
/** The open in progress, shared so overlapping renders can't restart each other's Worker. */
let opening: Promise<Api["open"]["data"]> | null = null;
/** An import or delete is running. One at a time. */
let busy = false;
/** Goes up with each render, so a slow reply can't replace a newer view. */
let turn = 0;
let firstRender = true;

const isCode = (e: unknown, code: string) => e instanceof AppError && e.code === code;

function notify(lines: string[], kind: "info" | "error" = "info"): void {
  status.className = lines.length > 0 ? `status ${kind}` : "";
  status.replaceChildren(...lines.map((l) => el("p", {}, l)));
}

function showView(node: HTMLElement): void {
  view.replaceChildren(node);
  const h1 = node.querySelector("h1");
  document.title = `${h1?.textContent ?? "Your network"} | rolodex`;
  // Leave focus alone on page load; move it to the heading when the view changes.
  if (!firstRender) h1?.focus();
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

/** Build the view for a page whose data source is open. */
async function pageView(source: Source, page: Page): Promise<HTMLElement> {
  switch (page.name) {
    case "company":
      return companyView(
        source,
        page.company,
        await client.request("whoAt", source, { company: page.company, exact: true }),
      );
    case "contact":
      return contactView(
        source,
        await client.request("contact", source, { contactId: page.contactId }),
      );
    case "search":
      return searchView(
        source,
        page.text,
        await client.request("search", source, { text: page.text }),
      );
    case "home": {
      const [stats, where, lostTouch] = await Promise.all([
        client.request("stats", source, {}),
        client.request("where", source, { limit: 25 }),
        client.request("lostTouch", source, { limit: 10 }),
      ]);
      if (source === "mine" && stats.imports.length === 0) return startView(importer());
      return dashboardView(
        source,
        { stats, where, lostTouch },
        source === "mine"
          ? { importer: importer(), saved: storage === "opfs", onDelete: confirmDelete }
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
      opening ??= client.openMine().finally(() => {
        opening = null;
      });
      storage = (await opening).storage;
    }
    next = await pageView(source, page);
  } catch (e) {
    if (isCode(e, "WORKER_FAILED")) storage = null; // its databases went with it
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
  } catch (e) {
    showView(errorView(e, retry));
    return;
  }
  await render();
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
      if (parseRoute(location.hash).source === "mine") await render();
    } catch (e) {
      if (!isCode(e, "EXPORT_DATE_REQUIRED")) throw e;
      notify(["This export needs a date."]);
      askDate(input);
    }
  } catch (e) {
    notify([errorText(e)], "error");
    if (isCode(e, "WORKER_FAILED")) {
      storage = null;
      await render();
    }
  } finally {
    busy = false;
  }
}

// --- Delete ---

function confirmDelete(): void {
  if (busy) return;
  const dialog = deleteDialog(storage === "opfs", () => void deleteData());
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

window.addEventListener("hashchange", () => {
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
