// Messages between the page (client.ts) and the Worker (worker.ts, handler.ts).
import type {
  CompanyCandidate,
  ContactDetail,
  ContactMatch,
  DataSummary,
  Everyone,
  FillInList,
  ImportResult,
  LastInTouch,
  MergeSuggestion,
  NameMatches,
  RestoreResult,
  Stats,
  TimeApart,
  WhereResult,
  WhoAtRow,
} from "../core/index";

/** `mine` is the user's own data; `sample` is a separate in-memory demo database. */
export type Source = "mine" | "sample";

/** A file from a folder, with its path inside it (`Folder/sub/file.csv`). */
export interface PathFile {
  path: string;
  file: File;
}

/** An export as the page hands it over: file handles only, never contents. */
export type ImportInput =
  { kind: "zip"; file: File } | { kind: "folder"; name: string; files: PathFile[] };

/** Someone at a company, with the day you were last in touch (F-231), or null when unknown. */
export type PersonAt = WhoAtRow & { lastInTouch: string | null };

export interface SearchResult {
  people: ContactMatch[];
  atCompany: PersonAt[];
}

/** Request type -> its payload and reply data. */
export interface Api {
  open: {
    payload: { allowMemory?: boolean };
    data: { storage: "opfs" | "memory"; stats: Stats };
  };
  import: { payload: { input: ImportInput; exportDate?: string }; data: ImportResult };
  stats: { payload: Record<never, never>; data: Stats };
  where: { payload: { limit?: number }; data: WhereResult };
  whoAt: { payload: { company: string; exact?: boolean }; data: PersonAt[] };
  contact: { payload: { contactId: number }; data: ContactDetail | null };
  /**
   * Time apart (F-231) for `today`, the user's own day: every bucket's count, and the people in
   * `minDays` (0 for under 30 days, 30, 90, 180 or 365) when one is picked.
   */
  timeApart: { payload: { today: string; minDays?: number; limit?: number }; data: TimeApart };
  /** When the user was last in touch with someone, or null when unknown. */
  lastInTouch: { payload: { contactId: number }; data: LastInTouch | null };
  /** Set the day by hand, or clear it with null. `DAY_IN_FUTURE` after `today`. */
  setLastInTouch: {
    payload: { contactId: number; day: string | null; today: string };
    data: LastInTouch | null;
  };
  search: { payload: { text: string }; data: SearchResult };
  /** Replies with the contact as saved. `null` clears the strength; blank text clears the note. */
  setNote: {
    payload: { contactId: number; strength: number | null; note: string };
    data: ContactDetail | null;
  };
  /** Replies with the contact as saved. A blank company or title clears it. */
  setRole: {
    payload: { contactId: number; company: string; title: string };
    data: ContactDetail | null;
  };
  /** Connections with no company, the ones worth filling in first at the top. */
  fillInList: { payload: { limit?: number }; data: FillInList };
  /** Everyone who could work at a company, strongest first (F-207). */
  companyCandidates: {
    payload: { company: string };
    data: { company: string; candidates: CompanyCandidate[] };
  };
  /** Names of people in rolodex found in pasted text. The text is never kept. */
  findNames: { payload: { text: string }; data: NameMatches };
  /** Set one company for many people at once; `saved` counts the changes. */
  setCompanyFor: {
    payload: { company: string; contactIds: number[] };
    data: { company: string; saved: number };
  };
  /**
   * The notes file's text, with how many notes, roles and hand-added people are in it.
   * `empty` when it holds nothing the user entered; otherwise the last backup is recorded.
   */
  backup: {
    payload: Record<never, never>;
    data: {
      text: string;
      people: number;
      roles: number;
      added: number;
      empty: boolean;
    };
  };
  /** What is stored, in counts, with the size and the last backup. */
  dataSummary: { payload: { today: string }; data: DataSummary };
  /** Let a deleted person back in by profile link; false when no deletion has that link. */
  undelete: { payload: { profileUrl: string }; data: boolean };
  restore: { payload: { file: File }; data: RestoreResult };
  destroy: { payload: Record<never, never>; data: null };
  /** Add a person by hand. `PERSON_EXISTS` (with `contactId`) when their link is already in rolodex. */
  addPerson: {
    payload: {
      first: string;
      last: string;
      profileUrl: string;
      howKnown: string;
      company: string;
      title: string;
    };
    data: { contactId: number };
  };
  /** Replies with the contact as saved. A field left out keeps its value. */
  editPerson: {
    payload: {
      contactId: number;
      first?: string;
      last?: string;
      profileUrl?: string;
      howKnown?: string;
    };
    data: ContactDetail | null;
  };
  /** Removes everything about the person; later imports skip them. */
  deletePerson: { payload: { contactId: number }; data: { name: string } };
  /** Likely duplicates, all of them or those involving one contact. */
  mergeSuggestions: { payload: { contactId?: number }; data: MergeSuggestion[] };
  mergePeople: {
    payload: { keepId: number; otherId: number };
    data: { keptId: number; name: string };
  };
  /** "Not the same person": the pair is never suggested again. */
  dismissMerge: { payload: { aId: number; bId: number }; data: null };
  /** Everything rolodex holds about one person, as JSON text, or null if they aren't there. */
  personRecord: { payload: { contactId: number }; data: { text: string; name: string } | null };
  /** Everyone (F-235), sorted by name: a page of them, filtered by name or current company. */
  everyone: { payload: { offset?: number; limit?: number; filter?: string }; data: Everyone };
  /** Everyone as CSV text for a download, whatever the filter, and how many people it holds. */
  everyoneCsv: { payload: Record<never, never>; data: { text: string; count: number } };
}

export type ApiType = keyof Api;

export type Request<T extends ApiType = ApiType> = {
  [K in T]: { id: number; type: K; source: Source } & Api[K]["payload"];
}[T];

export interface ReplyError {
  code: string;
  message: string;
  /** Set for `PERSON_EXISTS`: the person already there. */
  contactId?: number;
}

export type Reply =
  { id: number; ok: true; data: unknown } | { id: number; ok: false; error: ReplyError };
