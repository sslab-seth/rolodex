// Messages between the page (client.ts) and the Worker (worker.ts, handler.ts).
import type {
  ContactDetail,
  ContactMatch,
  FillInList,
  ImportResult,
  LostTouchRow,
  MergeSuggestion,
  RestoreResult,
  Stats,
  Target,
  TargetRow,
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

export interface SearchResult {
  people: ContactMatch[];
  atCompany: WhoAtRow[];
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
  whoAt: { payload: { company: string; exact?: boolean }; data: WhoAtRow[] };
  lostTouch: { payload: { minDays?: number; limit?: number }; data: LostTouchRow[] };
  contact: { payload: { contactId: number }; data: ContactDetail | null };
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
  targets: { payload: Record<never, never>; data: TargetRow[] };
  findTarget: { payload: { company: string }; data: Target | null };
  addTarget: { payload: { company: string }; data: { target: Target; added: boolean } };
  removeTarget: { payload: { targetId: number }; data: boolean };
  /** The role the user is after for the whole search, or null. */
  searchRole: { payload: Record<never, never>; data: string | null };
  /** Replies with the role as saved; blank clears it. */
  setSearchRole: { payload: { role: string }; data: string | null };
  /** One target's own role; blank goes back to the search-wide one. */
  setTargetRole: { payload: { targetId: number; role: string }; data: Target };
  /** The notes file's text, with how many notes, roles, targets and hand-added people are in it. */
  backup: {
    payload: Record<never, never>;
    data: { text: string; people: number; roles: number; targets: number; added: number };
  };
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
