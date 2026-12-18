// Messages between the page (client.ts) and the Worker (worker.ts, handler.ts).
import type {
  ContactDetail,
  ContactMatch,
  ImportResult,
  LostTouchRow,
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
  targets: { payload: Record<never, never>; data: TargetRow[] };
  findTarget: { payload: { company: string }; data: Target | null };
  addTarget: { payload: { company: string }; data: { target: Target; added: boolean } };
  removeTarget: { payload: { targetId: number }; data: boolean };
  /** The notes file's text, with how many people and targets are in it. */
  backup: {
    payload: Record<never, never>;
    data: { text: string; people: number; targets: number };
  };
  restore: { payload: { file: File }; data: RestoreResult };
  destroy: { payload: Record<never, never>; data: null };
}

export type ApiType = keyof Api;

export type Request<T extends ApiType = ApiType> = {
  [K in T]: { id: number; type: K; source: Source } & Api[K]["payload"];
}[T];

export interface ReplyError {
  code: string;
  message: string;
}

export type Reply =
  { id: number; ok: true; data: unknown } | { id: number; ok: false; error: ReplyError };
