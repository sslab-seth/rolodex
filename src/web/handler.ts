// Answers page requests against the core. No Worker globals, so tests drive it directly.
import { baseName } from "../core/archive";
import type { BrowserDb } from "../core/browser";
import {
  addApplication,
  addBusinessDays,
  addPerson,
  addTarget,
  applicationReport,
  applicationsFor,
  checkBackupSize,
  clearOutreach,
  companyCandidates,
  createBackup,
  dataSummary,
  deletePerson,
  dismissMerge,
  draftMessage,
  type ExportSource,
  editPerson,
  fillInList,
  findNamesInText,
  findTarget,
  getApplication,
  getPitch,
  getSearchRole,
  importExport,
  isEmptyBackup,
  linkPerson,
  listApplications,
  listOutreach,
  listTargets,
  localDay,
  lostTouch,
  MAX_APPLICATIONS_LIST,
  mergePeople,
  mergeSuggestions,
  openExportBytes,
  openExportFile,
  openExportFiles,
  PersonExistsError,
  personRecord,
  RolodexError,
  reconnectList,
  recordBackup,
  removeApplication,
  removeTarget,
  restoreBackup,
  type SqlDatabase,
  setApplication,
  setCompanyFor,
  setNote,
  setOutreach,
  setPitch,
  setRole,
  setSearchRole,
  setTargetRole,
  show,
  showById,
  skipReconnect,
  stats,
  UsageError,
  undeletePerson,
  unlinkPerson,
  unskipAllReconnect,
  unskipReconnect,
  where,
  whoAt,
} from "../core/index";
import { generateExport, toZip } from "../sample/generate";
import type {
  Api,
  ApiType,
  ImportInput,
  Reply,
  ReplyError,
  Request,
  SearchResult,
} from "./protocol";

export interface HandlerDeps {
  /** Open the user's database. `memory` is true only after they agreed not to save. */
  openMine(opts: { memory: boolean }): Promise<BrowserDb>;
  /** Open an empty in-memory database for the sample data. */
  openSample(): Promise<BrowserDb>;
}

const SAMPLE = { seed: 203, connections: 180, messages: 700 };
const SAMPLE_NAME = "Complete_LinkedInDataExport_12-15-2026.zip";
const SAMPLE_TARGETS = ["Acme", "Hooli", "Wayne Enterprises"];
/** So the demo shows who to ask and why (F-210). */
const SAMPLE_ROLE = "Product Manager";
/** Synthetic, so the demo's drafts read naturally (F-211). */
const SAMPLE_PITCH =
  "I'm a product manager with six years in developer tools, most recently leading a team of eight.";

/** Outreach for three sample people: one due today, one replied, one meeting. */
function seedSampleOutreach(db: SqlDatabase, today: string): void {
  const ids: number[] = [];
  for (const t of listTargets(db, { today })) {
    for (const p of t.paths) {
      if (ids.length < 3 && !ids.includes(p.id)) ids.push(p.id);
    }
  }
  const [due, replied, meeting] = ids;
  const now = new Date();
  if (due !== undefined) {
    setOutreach(db, due, { stage: "contacted", on: addBusinessDays(today, -8) }, now, today);
  }
  if (replied !== undefined) {
    setOutreach(db, replied, { stage: "contacted", on: addBusinessDays(today, -6) }, now, today);
    setOutreach(db, replied, { stage: "replied", on: addBusinessDays(today, -2) }, now, today);
  }
  if (meeting !== undefined) {
    setOutreach(db, meeting, { stage: "contacted", on: addBusinessDays(today, -10) }, now, today);
    setOutreach(db, meeting, { stage: "meeting", on: addBusinessDays(today, -1) }, now, today);
  }
}

/** Only rolodex's own messages are safe to show; anything else could quote user data. */
function toReplyError(e: unknown): ReplyError {
  if (e instanceof PersonExistsError) {
    return { code: e.code, message: e.message, contactId: e.contactId };
  }
  if (e instanceof RolodexError) return { code: e.code, message: e.message };
  return { code: "INTERNAL", message: "unexpected error" };
}

/** Files never go into the sample: notes and targets there are edited by hand, in memory. */
function refuseSample(req: Request): void {
  if (req.source === "sample") {
    throw new RolodexError("sample data can't be changed", "SAMPLE_READ_ONLY");
  }
}

function openInput(input: ImportInput, exportDate?: string): Promise<ExportSource> {
  const opts = exportDate === undefined ? {} : { exportDate };
  if (input.kind === "zip") return openExportFile(input.file, opts);
  return openExportFiles(
    input.files.map(({ path, file }) => ({
      name: baseName(path),
      size: file.size,
      webkitRelativePath: path,
      arrayBuffer: () => file.arrayBuffer(),
    })),
    { ...opts, sourceName: input.name },
  );
}

function search(db: SqlDatabase, text: string): SearchResult {
  if (text.trim() === "") return { people: [], atCompany: [] };
  const found = show(db, text);
  const people = Array.isArray(found)
    ? found
    : [
        {
          id: found.id,
          name: found.name,
          profileUrl: found.profileUrl,
          company: found.current?.company ?? null,
          title: found.current?.title ?? null,
        },
      ];
  let atCompany: SearchResult["atCompany"] = [];
  try {
    atCompany = whoAt(db, text);
  } catch (e) {
    // Punctuation only: not a company name, so no company matches.
    if (!(e instanceof UsageError)) throw e;
  }
  return { people, atCompany };
}

/** Build `handle(request)`. Requests run one at a time, in the order received. It never rejects. */
export function createHandler(deps: HandlerDeps): (req: Request) => Promise<Reply> {
  let mine: BrowserDb | null = null;
  let sample: BrowserDb | null = null;

  async function ensureSample(): Promise<BrowserDb> {
    if (sample) return sample;
    const opened = await deps.openSample();
    const zip = toZip(generateExport(SAMPLE));
    importExport(opened.db, await openExportBytes(zip, SAMPLE_NAME));
    for (const name of SAMPLE_TARGETS) addTarget(opened.db, name);
    setSearchRole(opened.db, SAMPLE_ROLE);
    setPitch(opened.db, SAMPLE_PITCH);
    seedSampleOutreach(opened.db, localDay(new Date()));
    sample = opened;
    return opened;
  }

  async function current(req: Request): Promise<BrowserDb> {
    if (req.source === "sample") return ensureSample();
    if (!mine) throw new RolodexError("storage is not open", "NOT_OPEN");
    return mine;
  }

  async function run(req: Request): Promise<Api[ApiType]["data"]> {
    if (req.type === "open" && req.source === "mine") {
      mine ??= await deps.openMine({ memory: req.allowMemory === true });
    }
    const store = await current(req);
    const { db } = store;
    switch (req.type) {
      case "open":
        return { storage: store.storage, stats: stats(db) };
      case "import":
        refuseSample(req);
        return importExport(db, await openInput(req.input, req.exportDate));
      case "stats":
        return stats(db);
      case "where":
        return where(db, { limit: req.limit });
      case "whoAt":
        return whoAt(db, req.company, { exact: req.exact });
      case "lostTouch":
        return lostTouch(db, { minDays: req.minDays, limit: req.limit });
      case "contact":
        return showById(db, req.contactId);
      case "search":
        return search(db, req.text);
      case "setNote":
        setNote(db, req.contactId, { strength: req.strength, note: req.note });
        return showById(db, req.contactId);
      case "setRole":
        setRole(db, req.contactId, { company: req.company, title: req.title });
        return showById(db, req.contactId);
      case "fillInList":
        return fillInList(db, { limit: req.limit ?? 150 });
      // Fill in a company (F-207): sample data allows these too, in memory. The pasted
      // text is read here and dropped; nothing keeps a reference to it.
      case "companyCandidates":
        return companyCandidates(db, req.company);
      case "findNames":
        return findNamesInText(db, req.text);
      case "setCompanyFor":
        return setCompanyFor(db, req.company, req.contactIds);
      case "targets":
        return listTargets(db, { today: req.today });
      case "findTarget":
        return findTarget(db, req.company);
      case "addTarget":
        return addTarget(db, req.company);
      case "removeTarget":
        return removeTarget(db, req.targetId);
      // Sample data allows these too, in memory.
      case "searchRole":
        return getSearchRole(db);
      case "setSearchRole":
        return setSearchRole(db, req.role);
      case "setTargetRole":
        return setTargetRole(db, req.targetId, req.role);
      case "backup": {
        const backup = createBackup(db);
        const empty = isEmptyBackup(backup);
        if (!empty) recordBackup(db);
        return {
          text: `${JSON.stringify(backup, null, 2)}\n`,
          people: backup.notes.length,
          roles: backup.roles.length,
          targets: backup.targets.length,
          added: backup.people.length,
          empty,
        };
      }
      case "restore":
        refuseSample(req);
        checkBackupSize(req.file.size); // before reading any of it
        return restoreBackup(db, await req.file.text());
      case "destroy":
        // Forget it first: after a failed delete the handle is closed and unusable anyway.
        if (req.source === "sample") sample = null;
        else mine = null;
        await store.destroy();
        return null;
      // People: sample data allows these too, in memory (its database is separate).
      case "addPerson":
        return {
          contactId: addPerson(db, {
            first: req.first,
            last: req.last,
            profileUrl: req.profileUrl,
            howKnown: req.howKnown,
            company: req.company,
            title: req.title,
          }),
        };
      case "editPerson":
        editPerson(db, req.contactId, {
          first: req.first,
          last: req.last,
          profileUrl: req.profileUrl,
          howKnown: req.howKnown,
        });
        return showById(db, req.contactId);
      case "deletePerson":
        return deletePerson(db, req.contactId);
      case "undelete":
        return undeletePerson(db, req.profileUrl);
      case "dataSummary":
        return dataSummary(db, req.today);
      case "mergeSuggestions":
        return mergeSuggestions(db, { contactId: req.contactId });
      case "mergePeople":
        return mergePeople(db, req.keepId, req.otherId);
      case "dismissMerge":
        dismissMerge(db, req.aId, req.bId);
        return null;
      case "personRecord": {
        const record = personRecord(db, req.contactId);
        return (
          record && { text: `${JSON.stringify(record, null, 2)}\n`, name: record.contact.name }
        );
      }
      // Applications (F-212): sample data allows these too, in memory.
      case "applications":
        return {
          list: listApplications(db, { limit: MAX_APPLICATIONS_LIST }),
          report: applicationReport(db),
        };
      case "application":
        return getApplication(db, req.applicationId);
      case "applicationsFor":
        return applicationsFor(db, req.contactId);
      case "addApplication":
        return addApplication(
          db,
          {
            company: req.company,
            jobTitle: req.jobTitle,
            appliedOn: req.appliedOn === "" ? undefined : req.appliedOn,
            channel: req.channel,
          },
          new Date(),
          req.today,
        );
      case "setApplication":
        return setApplication(
          db,
          req.applicationId,
          { stage: req.stage, on: req.on, channel: req.channel, jobTitle: req.jobTitle },
          new Date(),
          req.today,
        );
      case "linkApplicationPerson":
        return linkPerson(db, req.applicationId, req.contactId, req.part);
      case "unlinkApplicationPerson":
        return unlinkPerson(db, req.applicationId, req.contactId);
      case "removeApplication":
        return removeApplication(db, req.applicationId);
      // Outreach: sample data allows these too, in memory.
      case "outreach":
        return listOutreach(db, { today: req.today, dueOnly: req.dueOnly, limit: 200 });
      case "reconnect":
        return reconnectList(db, { today: req.today, limit: req.limit });
      case "skipReconnect":
        if (req.undo) {
          unskipReconnect(db, req.contactId);
          return { untilDay: null };
        }
        return { untilDay: skipReconnect(db, req.contactId, req.today).untilDay };
      case "unskipAllReconnect":
        return unskipAllReconnect(db, req.today);
      case "setOutreach":
        setOutreach(
          db,
          req.contactId,
          { stage: req.stage, on: req.on, company: req.company, followUpOn: req.followUpOn },
          new Date(),
          req.today,
        );
        return showById(db, req.contactId);
      case "clearOutreach":
        clearOutreach(db, req.contactId);
        return showById(db, req.contactId);
      case "pitch":
        return getPitch(db);
      case "setPitch":
        return setPitch(db, req.pitch);
      case "draft":
        return draftMessage(db, req.contactId);
    }
  }

  let queue: Promise<unknown> = Promise.resolve();
  return (req) => {
    const reply = queue.then(async (): Promise<Reply> => {
      try {
        return { id: req.id, ok: true, data: await run(req) };
      } catch (e) {
        return { id: req.id, ok: false, error: toReplyError(e) };
      }
    });
    queue = reply;
    return reply;
  };
}
