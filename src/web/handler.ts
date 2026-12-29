// Answers page requests against the core. No Worker globals, so tests drive it directly.
import { baseName } from "../core/archive";
import type { BrowserDb } from "../core/browser";
import {
  addPerson,
  checkBackupSize,
  companyCandidates,
  createBackup,
  dataSummary,
  deletePerson,
  dismissMerge,
  type ExportSource,
  editPerson,
  everyone,
  everyoneCsv,
  fillInList,
  findNamesInText,
  importExport,
  isEmptyBackup,
  lastInTouch,
  lastInTouchById,
  localDay,
  mergePeople,
  mergeSuggestions,
  openExportBytes,
  openExportFile,
  openExportFiles,
  PersonExistsError,
  personRecord,
  RolodexError,
  recordBackup,
  restoreBackup,
  type SqlDatabase,
  setCompanyFor,
  setLastInTouch,
  setNote,
  setRole,
  show,
  showById,
  stats,
  timeApart,
  UsageError,
  undeletePerson,
  type WhoAtRow,
  where,
  whoAt,
} from "../core/index";
import { exportNameDay, generateExport, toZip } from "../sample/generate";
import type {
  Api,
  ApiType,
  ImportInput,
  PersonAt,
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
  /** The user's own day, `YYYY-MM-DD`: the sample is dated from it (F-234). Defaults to `localDay(new Date())`. */
  today?: () => string;
}

const SAMPLE = { seed: 203, connections: 180, messages: 700 };
/** The sample zip's name, which carries its export date: the user's today (F-234). */
const sampleName = (day: string) => `Complete_LinkedInDataExport_${exportNameDay(day)}.zip`;
/** Only rolodex's own messages are safe to show; anything else could quote user data. */
function toReplyError(e: unknown): ReplyError {
  if (e instanceof PersonExistsError) {
    return { code: e.code, message: e.message, contactId: e.contactId };
  }
  if (e instanceof RolodexError) return { code: e.code, message: e.message };
  return { code: "INTERNAL", message: "unexpected error" };
}

/** Files never go into the sample: notes there are edited by hand, in memory. */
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

/** People at a company with the day the user was last in touch with each (F-231). */
function withLastInTouch(db: SqlDatabase, rows: WhoAtRow[]): PersonAt[] {
  if (rows.length === 0) return [];
  const days = lastInTouchById(db);
  return rows.map((r) => ({ ...r, lastInTouch: days.get(r.id)?.day ?? null }));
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
    atCompany = withLastInTouch(db, whoAt(db, text));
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
    const day = (deps.today ?? (() => localDay(new Date())))();
    const zip = toZip(generateExport({ ...SAMPLE, anchor: day }));
    importExport(opened.db, await openExportBytes(zip, sampleName(day)));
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
        return withLastInTouch(db, whoAt(db, req.company, { exact: req.exact }));
      case "contact":
        return showById(db, req.contactId);
      // Time apart (F-231): sample data allows setting a day too, in memory.
      case "timeApart":
        return timeApart(db, { today: req.today, minDays: req.minDays ?? null, limit: req.limit });
      case "lastInTouch":
        return lastInTouch(db, req.contactId);
      case "setLastInTouch":
        return setLastInTouch(db, req.contactId, req.day, req.today);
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
      case "backup": {
        const backup = createBackup(db);
        const empty = isEmptyBackup(backup);
        if (!empty) recordBackup(db);
        return {
          text: `${JSON.stringify(backup, null, 2)}\n`,
          people: backup.notes.length,
          roles: backup.roles.length,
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
      case "everyone":
        return everyone(db, { offset: req.offset, limit: req.limit, filter: req.filter });
      case "everyoneCsv":
        return everyoneCsv(db);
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
