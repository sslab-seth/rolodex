// Page controller: reads the address, asks the Worker, shows a view.
import type {
  Application,
  ApplicationPerson,
  ContactDetail,
  Draft,
  FillInList,
  MergeSuggestion,
  ReconnectList,
  ReconnectRow,
} from "../core/index";
import { isThin } from "../core/queries";
import { AppError, Client } from "./client";
import { readDrop, readPick } from "./files";
import type { Api, ImportInput, Source } from "./protocol";
import {
  type ApplicationEdit,
  type ApplicationInput,
  addPersonView,
  applicationsView,
  applicationTitle,
  applicationView,
  appStageText,
  type BrowserStorage,
  backupCounts,
  blockedView,
  button,
  companyView,
  contactApplicationsSection,
  contactFacts,
  contactRoleLine,
  contactView,
  dashboardView,
  dataView,
  dateView,
  deleteDialog,
  deletePersonDialog,
  duplicateNotice,
  duplicatesSection,
  el,
  errorText,
  errorView,
  existsNotice,
  type FillActions,
  fileSlug,
  fillCompanyView,
  fillView,
  followUpText,
  formatDate,
  hashFor,
  historySection,
  importerView,
  importSummary,
  loadingView,
  mergeDialog,
  type NameInput,
  type NoteInput,
  nameForm,
  navBar,
  nextStep,
  nextStepButton,
  noteForm,
  type OutreachInput,
  outreachSection,
  outreachView,
  type Page,
  type PersonDetailsInput,
  type PersonInput,
  parseRoute,
  personActions,
  personForm,
  type RoleInput,
  reconnectSection,
  restoreSummary,
  roleForm,
  searchView,
  stageText,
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
const nav = byId("nav");
const wordmark = document.querySelector<HTMLAnchorElement>(".wordmark");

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
/** A selector to focus when the next view is shown, in place of its heading (one view only). */
let focusNext: string | null = null;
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
  document.title = `${h1?.textContent ?? "Your network"} | Project Rolodex`;
  // A form field marked for it takes the focus, even on page load. Otherwise leave
  // focus alone on page load, and move it to the heading when the view changes.
  const wanted = focusNext ? node.querySelector<HTMLElement>(focusNext) : null;
  focusNext = null;
  const field = wanted ?? node.querySelector<HTMLElement>("[data-autofocus]");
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

/**
 * The navigation bar (F-223): on every page but the first run, blocked storage and errors.
 * In the app, the wordmark goes to the dashboard of the data on screen.
 */
function showNav(source: Source, page: Page, shown: boolean): void {
  if (shown) nav.replaceChildren(navBar(source, page));
  else nav.replaceChildren();
  if (wordmark) {
    wordmark.href = hashFor(source, { name: "home" });
    wordmark.setAttribute("aria-label", "Project Rolodex, your network");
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
      const { contactId } = page;
      const [contact, suggestions, linked, apps] = await Promise.all([
        client.request("contact", source, { contactId }),
        client.request("mergeSuggestions", source, { contactId }),
        client.request("applicationsFor", source, { contactId }),
        client.request("applications", source, {}),
      ]);
      if (!contact) return contactView(source, null);
      return contactView(source, contact, {
        role: roleForm(source, contact, (v) => saveRole(source, contact, v)),
        note: noteForm(source, contact, (v) => saveNote(source, contact, v)),
        next: nextStepFor(contact),
        people: {
          name: nameForm(source, contact, (v) => saveName(source, contact, v)),
          person: contact.addedByYou
            ? personForm(source, contact, (v) => savePersonDetails(source, contact, v))
            : null,
          notice: duplicateNotice(
            source,
            contactId,
            suggestions,
            (s) => void reviewMerge(source, s),
          ),
          actions: actionsFor(source, contact),
        },
        outreach: outreachFor(source, contact),
        applications: contactApplicationsSection(
          source,
          linked,
          apps.list.applications,
          contactId,
          (id, part) => void linkFromContact(source, contact, id, part),
        ),
      });
    }
    case "applications":
      return applicationsView(source, await client.request("applications", source, {}), {
        add: (v) => addApplicationFrom(source, v),
      });
    case "application": {
      const app = await client.request("application", source, { applicationId: page.id });
      return applicationView(source, app, applicationActions(source, app));
    }
    case "outreach": {
      const day = today();
      const [list, pitch] = await Promise.all([
        client.request("outreach", source, { today: day }),
        client.request("pitch", source, {}),
      ]);
      return outreachView(source, list, pitch, day, {
        savePitch: (p) => savePitch(source, p),
      });
    }
    case "add":
      return addPersonView(source, page.text, (v) => savePerson(source, v));
    case "targets": {
      const [targets, stats, searchRole] = await Promise.all([
        client.request("targets", source, { today: today() }),
        client.request("stats", source, {}),
        client.request("searchRole", source, {}),
      ]);
      const thin = isThin(stats);
      return targetsView(source, targets, searchRole, targetActions(source, page, thin), thin);
    }
    case "search": {
      const [found, stats] = await Promise.all([
        client.request("search", source, { text: page.text }),
        client.request("stats", source, {}),
      ]);
      return searchView(source, page.text, found, isThin(stats));
    }
    case "data": {
      const [summary, browser] = await Promise.all([
        client.request("dataSummary", source, { today: today() }),
        source === "mine" ? browserStorage() : Promise.resolve(null),
      ]);
      return dataView(
        source,
        summary,
        browser,
        source === "mine"
          ? {
              onDownload: () => void downloadAndShow(),
              onRestore: (file) => void restoreNotes(file),
              onDelete: confirmDelete,
            }
          : null,
        (link) => undeleteLink(source, link),
      );
    }
    case "fillCompany": {
      const { company, candidates } = await client.request("companyCandidates", source, {
        company: page.company,
      });
      return fillCompanyView(source, company, candidates, {
        findNames: (text) => findNames(source, text),
        save: (ids) => saveCompanyFor(source, company, ids),
      });
    }
    case "fill":
      return fillPage(source, await client.request("fillInList", source, { limit: FILL_BATCH }));
    case "home": {
      const day = today();
      const [stats, where, lostTouch, targets, suggestions, outreach, summary, reconnect] =
        await Promise.all([
          client.request("stats", source, {}),
          client.request("where", source, { limit: 25 }),
          client.request("lostTouch", source, { limit: 10 }),
          client.request("targets", source, { today: day }),
          client.request("mergeSuggestions", source, {}),
          client.request("outreach", source, { today: day, dueOnly: true }),
          client.request("dataSummary", source, { today: today() }),
          client.request("reconnect", source, { today: day, limit: 7 }),
        ]);
      if (source === "mine" && stats.imports.length === 0) return startView(importer(true));
      const thin = isThin(stats);
      const fill = thin ? await client.request("fillInList", source, { limit: 5 }) : null;
      return dashboardView(
        source,
        {
          stats,
          where,
          lostTouch,
          targets: targetsSection(source, targets, targetActions(source, page, thin)),
          fill,
          duplicates: duplicatesSection(source, suggestions, (s) => void reviewMerge(source, s)),
          followUps: outreach.due,
          reconnect: reconnectFor(source, reconnect, targets.length > 0),
          summary,
        },
        source === "mine"
          ? {
              importer: importer(),
              saved: storage === "opfs",
              onDownload: () => void downloadAndShow(),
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
  let bar = true;
  try {
    if (source === "mine" && storage === null) {
      showNav(source, page, false);
      view.replaceChildren(loadingView());
      await ensureOpen();
      memoryLost = false;
    }
    next = await pageView(source, page);
  } catch (e) {
    if (isCode(e, "WORKER_FAILED")) workerLost();
    bar = false;
    if (mineTurn !== turn) return;
    if (isCode(e, "STORAGE_UNAVAILABLE")) {
      next = blockedView({ retry, memory: () => void continueInMemory() });
    } else {
      next = errorView(e, retry);
    }
  }
  if (mineTurn !== turn) return;
  showBanner(source);
  showNav(source, page, bar && !next.hasAttribute("data-first-run"));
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

// --- Reconnect this week (F-213) ---

/** The dashboard's "Reconnect this week" card, wired to skip, undo and start outreach. */
function reconnectFor(source: Source, list: ReconnectList, hasTargets: boolean): HTMLElement {
  return reconnectSection(source, list, hasTargets, {
    onSkip: (row) => void skipReconnect(source, row),
    onUndo: () => void undoSkips(source),
    // The person's page opens with the outreach form's first field focused.
    onStart: () => {
      focusNext = "#outreach-stage";
    },
  });
}

/** Skip someone for this week, then redraw the dashboard (same address) and say so. */
async function skipReconnect(source: Source, row: ReconnectRow): Promise<void> {
  try {
    await ensureSameData(source);
    const { untilDay } = await client.request("skipReconnect", source, {
      contactId: row.id,
      today: today(),
    });
    await render();
    notify([
      `Skipped ${row.name} for this week.${untilDay ? ` They can show again on ${formatDate(untilDay)}.` : ""}`,
    ]);
  } catch (e) {
    fail(e);
  }
}

/** Bring back everyone skipped this week. */
async function undoSkips(source: Source): Promise<void> {
  try {
    await ensureSameData(source);
    const n = await client.request("unskipAllReconnect", source, { today: today() });
    await render();
    notify([
      n === 1
        ? "1 person is back on the reconnect list."
        : `${n} people are back on the reconnect list.`,
    ]);
  } catch (e) {
    fail(e);
  }
}

// --- Outreach (F-211) ---

/** The contact page's outreach section, wired to save, stop, draft and copy. */
function outreachFor(source: Source, contact: ContactDetail): HTMLElement {
  return outreachSection(
    source,
    contact,
    today(),
    {
      save: (v, initial) => saveOutreach(source, contact, v, initial),
      stop: () => void stopOutreach(source, contact),
      draft: () => draftFor(source, contact),
    },
    (text) => void copyDraft(text),
  );
}

/** The next-step button under a contact's name (F-222). */
function nextStepFor(contact: ContactDetail): HTMLElement {
  return nextStepButton(nextStep(contact.outreach, today()), focusOutreach);
}

/** Bring the outreach field for a next step into view and focus it. */
function focusOutreach(step: "start" | "followUp"): void {
  const field = view.querySelector<HTMLElement>(
    step === "start" ? "#outreach-stage" : "#outreach-follow-up",
  );
  if (!field) return;
  // No smooth scrolling, so reduced motion is honoured.
  field.scrollIntoView({ block: "center" });
  field.focus({ preventScroll: true });
}

/**
 * Put a saved contact's outreach section and next step in place of the old ones, leaving
 * the rest alone. Only the stage field takes focus, never the new button.
 */
function redrawOutreach(source: Source, saved: ContactDetail, shown: number): void {
  if (shown !== turn) return;
  const node = outreachFor(source, saved);
  view.querySelector(".outreach-section")?.replaceWith(node);
  view.querySelector(".next-step")?.replaceWith(nextStepFor(saved));
  node.querySelector<HTMLElement>("#outreach-stage")?.focus();
}

async function saveOutreach(
  source: Source,
  contact: ContactDetail,
  v: OutreachInput,
  initial: OutreachInput,
): Promise<ContactDetail | null> {
  const shown = turn;
  // Only what changed: an untouched follow-up lets "Contacted" set its own.
  const stageChanged = v.stage !== "" && v.stage !== initial.stage;
  const change: Omit<Api["setOutreach"]["payload"], "contactId" | "today"> = {};
  if (stageChanged) change.stage = v.stage;
  if (stageChanged && v.on !== "") change.on = v.on;
  if (v.company !== initial.company) change.company = v.company;
  if (v.followUp !== initial.followUp) change.followUpOn = v.followUp === "" ? null : v.followUp;
  if (Object.keys(change).length === 0) {
    notify([
      contact.outreach
        ? "Nothing changed. To record a new stage, choose it from the list."
        : "Choose a stage first, such as Contacted.",
    ]);
    return null;
  }
  if (!contact.outreach && !stageChanged) {
    notify(["Choose a stage first, such as Contacted."], "error");
    return null;
  }
  try {
    await ensureSameData(source);
    const saved = await client.request("setOutreach", source, {
      contactId: contact.id,
      today: today(),
      ...change,
    });
    if (!saved?.outreach) return null;
    const o = saved.outreach;
    notify([
      `Saved: ${contact.name}, ${stageText(o.stage).toLowerCase()}${followUpNote(o.followUpOn)}.`,
    ]);
    redrawOutreach(source, saved, shown);
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** ", follow up Dec 28", ", follow up today" or ", follow-up due since Dec 26"; "" with none. */
function followUpNote(followUpOn: string | null): string {
  if (followUpOn === null) return "";
  const day = today();
  return followUpOn < day
    ? `, follow-up ${followUpText(followUpOn, day)}`
    : `, follow up ${followUpText(followUpOn, day)}`;
}

async function stopOutreach(source: Source, contact: ContactDetail): Promise<void> {
  if (
    !window.confirm(`Stop tracking outreach with ${contact.name}? Its stage history is removed.`)
  ) {
    return;
  }
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("clearOutreach", source, { contactId: contact.id });
    if (!saved) return;
    notify([`Stopped tracking outreach with ${contact.name}.`]);
    redrawOutreach(source, saved, shown);
  } catch (e) {
    fail(e);
  }
}

async function draftFor(source: Source, contact: ContactDetail): Promise<Draft | null> {
  try {
    await ensureSameData(source);
    const d = await client.request("draft", source, { contactId: contact.id });
    if (d) notify(["Here is a draft. Rolodex doesn't keep or send it."]);
    return d;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** Copy a draft. Without clipboard access (an insecure page, or refused), select it instead. */
async function copyDraft(text: HTMLTextAreaElement): Promise<void> {
  try {
    await navigator.clipboard.writeText(text.value);
    notify(["Copied the draft. Paste it into your message."]);
  } catch {
    text.focus();
    text.select();
    notify(["Press Ctrl+C or ⌘C to copy the selected draft."]);
  }
}

async function savePitch(source: Source, pitch: string): Promise<string | null | undefined> {
  try {
    await ensureSameData(source);
    const saved = await client.request("setPitch", source, { pitch });
    notify([saved ? "Saved your pitch." : "Cleared your pitch."]);
    return saved;
  } catch (e) {
    fail(e);
    return undefined;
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

/** Names in pasted text. The text goes to the Worker only, and is never shown or kept. */
async function findNames(source: Source, text: string): Promise<Api["findNames"]["data"] | null> {
  try {
    await ensureSameData(source);
    return await client.request("findNames", source, { text });
  } catch (e) {
    fail(e);
    return null;
  }
}

/**
 * Save one company for the people ticked, then open the company. `goAndSay` changes the
 * address, whose hashchange runs after the form has seen the save succeed, so leaving
 * doesn't ask.
 */
async function saveCompanyFor(source: Source, company: string, ids: number[]): Promise<boolean> {
  try {
    await ensureSameData(source);
    const result = await client.request("setCompanyFor", source, { company, contactIds: ids });
    goAndSay(source, { name: "company", company: result.company }, [
      result.saved === 0
        ? `Nothing to change: everyone ticked was already at ${result.company}.`
        : `Saved ${result.company} for ${result.saved === 1 ? "1 person" : `${result.saved.toLocaleString("en-US")} people`}.`,
    ]);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

/**
 * Change the target list or a role, then redraw only its part of the page and put the focus
 * back on the field used (`focusId`). Resolves to what `run` gave, or undefined if it failed.
 */
function targetActions(source: Source, page: Page, thin = false): TargetActions {
  async function change<T>(
    run: () => Promise<{ line: string; value: T }>,
    focusId = "add-target",
  ): Promise<T | undefined> {
    const shown = turn;
    try {
      await ensureSameData(source);
      const { line, value } = await run();
      const [targets, searchRole] = await Promise.all([
        client.request("targets", source, { today: today() }),
        client.request("searchRole", source, {}),
      ]);
      if (shown !== turn) return value; // the user has gone to another view
      const actions = targetActions(source, page, thin);
      view
        .querySelector(".targets")
        ?.replaceWith(
          page.name === "targets"
            ? targetsView(source, targets, searchRole, actions, thin)
            : targetsSection(source, targets, actions),
        );
      notify([line]);
      document.getElementById(focusId)?.focus();
      return value;
    } catch (e) {
      fail(e);
      return undefined;
    }
  }
  return {
    setSearchRole: (role) =>
      change(async () => {
        const saved = await client.request("setSearchRole", source, { role });
        return {
          line: saved
            ? `Saved the role you're after: ${saved}.`
            : "Cleared the role you're after. People are ranked by how well you know them.",
          value: saved,
        };
      }, "search-role"),
    setTargetRole: (target, role) =>
      change(async () => {
        const saved = await client.request("setTargetRole", source, {
          targetId: target.id,
          role,
        });
        return {
          line: saved.role
            ? `${saved.name} is ranked for ${saved.role}.`
            : `${saved.name} uses the role for your search again.`,
          value: saved.role,
        };
      }, `target-role-${target.id}`),
    add: (company) =>
      void change(async () => {
        const { target, added } = await client.request("addTarget", source, { company });
        return {
          line: added
            ? `Added ${target.name} to your targets.`
            : `${target.name} is already on your target list.`,
          value: null,
        };
      }),
    remove: (target) =>
      void change(async () => {
        await client.request("removeTarget", source, { targetId: target.id });
        return { line: `Removed ${target.name} from your targets.`, value: null };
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

/** Start the download. Resolves to a line saying what happened, and whether a file was made. */
async function download(): Promise<{ line: string; saved: boolean }> {
  try {
    await ensureSameData("mine");
    const { text, people, roles, targets, added, empty } = await client.request(
      "backup",
      "mine",
      {},
    );
    if (empty) {
      return {
        line: "You have nothing to download yet: no notes, companies, targets, outreach or people you added.",
        saved: false,
      };
    }
    saveFile(text, `rolodex-notes-${today()}.json`);
    return {
      line: `Downloading ${backupCounts(people, roles, targets, added)}. Check the file is there before you delete anything.`,
      saved: true,
    };
  } catch (e) {
    if (isCode(e, "WORKER_FAILED") || isCode(e, "NOT_OPEN")) workerLost();
    return { line: `The download didn't work. ${errorText(e)}`, saved: false };
  }
}

/** For the delete dialog: the line only. Never rejects. */
const downloadNotes = async (): Promise<string> => (await download()).line;

/** From a page's Download button: say what happened, and redraw so the last backup shows. */
async function downloadAndShow(): Promise<void> {
  const { line, saved } = await download();
  const route = parseRoute(location.hash);
  if (saved && route.source === "mine") goAndSay("mine", route.page, [line]);
  else notify([line]);
}

/** What the browser says about its storage. Missing APIs and refusals are unknown (null). */
async function browserStorage(): Promise<BrowserStorage> {
  const ask = <T>(f: () => Promise<T> | undefined): Promise<T | null> =>
    Promise.resolve()
      .then(f)
      .then((v) => v ?? null)
      .catch(() => null);
  const [persisted, estimate] = await Promise.all([
    ask(() => navigator.storage?.persisted?.()),
    ask(() => navigator.storage?.estimate?.()),
  ]);
  return {
    saved: storage === "opfs",
    persisted: typeof persisted === "boolean" ? persisted : null,
    usage: typeof estimate?.usage === "number" ? estimate.usage : null,
  };
}

/** Let a deleted person back in. The link is never shown back: it is untrusted text. */
async function undeleteLink(source: Source, link: string): Promise<boolean | null> {
  try {
    await ensureSameData(source);
    const done = await client.request("undelete", source, { profileUrl: link });
    notify([
      done
        ? "Done. The next import that lists them brings them back."
        : "No deleted person has that profile link. Nothing was changed.",
    ]);
    return done;
  } catch (e) {
    fail(e);
    return null;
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

// --- Applications (F-212) ---

async function addApplicationFrom(source: Source, v: ApplicationInput): Promise<boolean> {
  try {
    await ensureSameData(source);
    const app = await client.request("addApplication", source, { ...v, today: today() });
    goAndSay(source, { name: "application", id: app.id }, [
      `Recorded your application: ${applicationTitle(app)}. Link the people behind it below.`,
    ]);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

/** Redraw an application's page after a change, unless the user has moved on. */
function redrawApplication(source: Source, app: Application, shown: number, lines: string[]): void {
  notify(lines);
  if (shown !== turn) return;
  const node = applicationView(source, app, applicationActions(source, app));
  view.replaceChildren(node);
  node.querySelector<HTMLElement>("h1")?.focus();
}

function applicationActions(source: Source, app: Application | null) {
  return {
    save: (v: ApplicationEdit, initial: ApplicationEdit) =>
      app ? saveApplication(source, app, v, initial) : Promise.resolve(null),
    find: (text: string) => findPeople(source, text),
    link: (contactId: number, part: string) => {
      if (app) void linkToApplication(source, app, contactId, part);
    },
    unlink: (p: ApplicationPerson) => {
      if (app) void unlinkFromApplication(source, app, p);
    },
    remove: () => {
      if (app) void removeApplicationAsked(source, app);
    },
  };
}

async function saveApplication(
  source: Source,
  app: Application,
  v: ApplicationEdit,
  initial: ApplicationEdit,
): Promise<Application | null> {
  const shown = turn;
  const change: Omit<Api["setApplication"]["payload"], "applicationId" | "today"> = {};
  if (v.stage !== initial.stage) {
    change.stage = v.stage;
    if (v.on !== "") change.on = v.on;
  }
  if (v.channel !== initial.channel) change.channel = v.channel;
  if (v.jobTitle !== initial.jobTitle) change.jobTitle = v.jobTitle;
  if (Object.keys(change).length === 0) {
    notify(["Nothing changed. To record a new stage, choose it from the list."]);
    return null;
  }
  try {
    await ensureSameData(source);
    const saved = await client.request("setApplication", source, {
      applicationId: app.id,
      today: today(),
      ...change,
    });
    redrawApplication(source, saved, shown, [
      `Saved: ${applicationTitle(saved)}, ${appStageText(saved.stage).toLowerCase()}.`,
    ]);
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

async function findPeople(source: Source, text: string) {
  try {
    await ensureSameData(source);
    return (await client.request("search", source, { text })).people;
  } catch (e) {
    fail(e);
    return null;
  }
}

async function linkToApplication(
  source: Source,
  app: Application,
  contactId: number,
  part: string,
): Promise<void> {
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("linkApplicationPerson", source, {
      applicationId: app.id,
      contactId,
      part,
    });
    const who = saved.people.find((p) => p.id === contactId)?.name ?? "them";
    redrawApplication(source, saved, shown, [`Linked ${who}.`]);
  } catch (e) {
    fail(e);
  }
}

async function unlinkFromApplication(
  source: Source,
  app: Application,
  p: ApplicationPerson,
): Promise<void> {
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("unlinkApplicationPerson", source, {
      applicationId: app.id,
      contactId: p.id,
    });
    redrawApplication(source, saved, shown, [`Unlinked ${p.name}. They stay in your rolodex.`]);
  } catch (e) {
    fail(e);
  }
}

async function removeApplicationAsked(source: Source, app: Application): Promise<void> {
  if (
    !window.confirm(
      `Remove your application for ${applicationTitle(app)}? Its stage history and links go with it. The people stay in your rolodex.`,
    )
  ) {
    return;
  }
  try {
    await ensureSameData(source);
    await client.request("removeApplication", source, { applicationId: app.id });
    goAndSay(source, { name: "applications" }, [`Removed ${applicationTitle(app)}.`]);
  } catch (e) {
    fail(e);
  }
}

async function linkFromContact(
  source: Source,
  contact: ContactDetail,
  id: number,
  part: string,
): Promise<void> {
  try {
    await ensureSameData(source);
    const saved = await client.request("linkApplicationPerson", source, {
      applicationId: id,
      contactId: contact.id,
      part,
    });
    goAndSay(source, { name: "contact", contactId: contact.id }, [
      `Linked ${contact.name} to ${applicationTitle(saved)}.`,
    ]);
  } catch (e) {
    fail(e);
  }
}

// --- People ---

/** Lines to show once the next hashchange has drawn its page (it clears the status). */
let carried: string[] | null = null;
let carriedKind: "info" | "error" = "info";

/** Go to a page and say something there. */
function goAndSay(
  source: Source,
  page: Page,
  lines: string[],
  kind: "info" | "error" = "info",
): void {
  const hash = hashFor(source, page);
  if (location.hash !== hash) {
    carried = lines;
    carriedKind = kind;
    location.hash = hash;
    return;
  }
  notify(lines, kind);
  // Same address: redraw in place, unless that would lose something typed.
  if (!unsavedForm() || window.confirm(LEAVE)) void render();
}

/** Save a file the user asked for. */
function saveFile(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = el("a", { href: url, download: name, hidden: "" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000); // Safari reads it after the click returns
}

async function savePerson(source: Source, value: PersonInput): Promise<boolean> {
  try {
    await ensureSameData(source);
    const { contactId } = await client.request("addPerson", source, value);
    const added = await client.request("contact", source, { contactId });
    goAndSay(source, { name: "contact", contactId }, [`Added ${added?.name ?? "them"}.`]);
    return true;
  } catch (e) {
    const id = e instanceof AppError && e.code === "PERSON_EXISTS" ? e.contactId : undefined;
    const slot = view.querySelector(".add-exists");
    if (id !== undefined && slot) {
      const there = await client.request("contact", source, { contactId: id }).catch(() => null);
      if (there) {
        notify([]);
        slot.replaceChildren(existsNotice(source, there));
        return false;
      }
    }
    fail(e);
    return false;
  }
}

/** After a name or details change: redraw the parts that show them, leaving the forms alone. */
function showPerson(source: Source, shown: number, saved: ContactDetail): void {
  if (shown !== turn) return;
  const h1 = view.querySelector("h1");
  if (h1) h1.textContent = saved.name;
  document.title = `${saved.name} | Project Rolodex`;
  view.querySelector(".facts")?.replaceWith(contactFacts(source, saved));
  view.querySelector(".person-actions")?.replaceWith(actionsFor(source, saved));
}

const actionsFor = (source: Source, c: ContactDetail) =>
  personActions(c, {
    download: () => void downloadPerson(source, c.id),
    delete: () => confirmDeletePerson(source, c),
  });

async function saveName(
  source: Source,
  contact: ContactDetail,
  value: NameInput,
): Promise<ContactDetail | null> {
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("editPerson", source, {
      contactId: contact.id,
      first: value.first,
      last: value.last,
    });
    if (!saved) return null;
    notify([`Saved the name ${saved.name}.`]);
    showPerson(source, shown, saved);
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

async function savePersonDetails(
  source: Source,
  contact: ContactDetail,
  value: PersonDetailsInput,
): Promise<ContactDetail | null> {
  const shown = turn;
  try {
    await ensureSameData(source);
    const saved = await client.request("editPerson", source, {
      contactId: contact.id,
      profileUrl: value.profileUrl,
      howKnown: value.howKnown,
    });
    if (!saved) return null;
    notify([`Saved ${saved.name}'s details.`]);
    showPerson(source, shown, saved);
    return saved;
  } catch (e) {
    fail(e);
    return null;
  }
}

/** Open the merge dialog for a suggestion. */
async function reviewMerge(source: Source, s: MergeSuggestion): Promise<void> {
  if (busy || document.querySelector("dialog[open]")) return;
  busy = true;
  try {
    await ensureSameData(source);
    const [keep, other] = await Promise.all([
      client.request("contact", source, { contactId: s.other.id }),
      client.request("contact", source, { contactId: s.person.id }),
    ]);
    if (!keep || !other) {
      notify([errorText(new AppError("CONTACT_NOT_FOUND", "gone"))], "error");
      return;
    }
    const dialog = mergeDialog(s, keep, other, {
      merge: () => void mergeNow(source, keep, other),
      notSame: () => void notSame(source, keep, other),
    });
    document.body.append(dialog);
    dialog.showModal();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

async function mergeNow(source: Source, keep: ContactDetail, other: ContactDetail): Promise<void> {
  if (busy) return;
  busy = true;
  let lines: string[] | null = null;
  let keptId = keep.id;
  try {
    await ensureSameData(source);
    const r = await client.request("mergePeople", source, { keepId: keep.id, otherId: other.id });
    keptId = r.keptId;
    lines = [`Merged ${other.name} into ${r.name}.`];
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
  if (lines) goAndSay(source, { name: "contact", contactId: keptId }, lines);
}

async function notSame(source: Source, keep: ContactDetail, other: ContactDetail): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    await ensureSameData(source);
    await client.request("dismissMerge", source, { aId: other.id, bId: keep.id });
    notify([`${other.name} and ${keep.name} won't be suggested as the same person again.`]);
    // Only the suggestions go, so nothing typed elsewhere on the page is lost.
    view.querySelector(".duplicates-notice, .duplicates")?.remove();
    if (!unsavedForm()) void render();
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}

function confirmDeletePerson(source: Source, c: ContactDetail): void {
  if (busy || document.querySelector("dialog[open]")) return;
  const dialog = deletePersonDialog(c, () => void deletePersonNow(source, c));
  document.body.append(dialog);
  dialog.showModal();
}

async function deletePersonNow(source: Source, c: ContactDetail): Promise<void> {
  if (busy) return;
  busy = true;
  let lines: string[] | null = null;
  try {
    await ensureSameData(source);
    const { name } = await client.request("deletePerson", source, { contactId: c.id });
    lines = [`Deleted ${name}. Rolodex will skip them in future imports.`];
    // Anything typed about them went with them: leave without asking.
    for (const f of view.querySelectorAll("[data-unsaved]")) f.removeAttribute("data-unsaved");
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
  if (lines) goAndSay(source, { name: "home" }, lines);
}

async function downloadPerson(source: Source, contactId: number): Promise<void> {
  try {
    await ensureSameData(source);
    const record = await client.request("personRecord", source, { contactId });
    if (!record) {
      notify([errorText(new AppError("CONTACT_NOT_FOUND", "gone"))], "error");
      return;
    }
    saveFile(record.text, `rolodex-${fileSlug(record.name)}-${today()}.json`);
    notify([
      `Downloading everything about ${record.name}. The file isn't encrypted, and it includes their email address if rolodex has one.`,
    ]);
  } catch (e) {
    fail(e);
  }
}

// --- Import ---

/** The importer; `primary` on the first run only, where *Choose zip* is the accent. */
function importer(primary = false): HTMLElement {
  const slot = el("div");
  slot.className = "importer";
  slot.append(importerView((files) => void importFrom(() => readPick(files)), primary));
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
  // Cancel puts back the same importer: with the accent on the first run only.
  const primary = slot.querySelector(".button.accent") !== null;
  const form = dateView(
    today(),
    (date) => void importFrom(() => input, date),
    () => {
      notify([]);
      slot.replaceWith(importer(primary));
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
  // From the Your data page the address changes, which clears the status: carry the message.
  goAndSay("mine", { name: "home" }, ...message);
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
      if (carried) notify(carried, carriedKind);
      carried = null;
      return;
    }
    // Asked once. Every form, since a contact page can have several.
    for (const f of view.querySelectorAll("[data-unsaved]")) f.removeAttribute("data-unsaved");
  }
  shownHash = location.hash;
  if (!busy) notify(carried ?? [], carriedKind);
  carried = null;
  carriedKind = "info";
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

// The address hash holds the route, so the skip link can't use it. It skips the navigation
// bar too, landing on the view (F-223).
document.querySelector(".skip-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  view.focus();
});

void render();
