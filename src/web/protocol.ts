// Messages between the page (client.ts) and the Worker (worker.ts, handler.ts).
import type {
  Application,
  ApplicationList,
  ApplicationRow,
  ChannelReport,
  CompanyCandidate,
  ContactDetail,
  ContactMatch,
  DataSummary,
  Draft,
  FillInList,
  ImportResult,
  LostTouchRow,
  MergeSuggestion,
  NameMatches,
  OutreachList,
  ReconnectList,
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
  /** Everyone with outreach; due follow-ups first. */
  outreach: { payload: { today: string; dueOnly?: boolean }; data: OutreachList };
  /** The reconnect list for `today`, the user's own day (`localDay` on the page). */
  reconnect: { payload: { today: string; limit?: number }; data: ReconnectList };
  /** Skip someone for this week, or (`undo`) bring them back. Replies with the day they show again, or null. */
  skipReconnect: {
    payload: { contactId: number; today: string; undo?: boolean };
    data: { untilDay: string | null };
  };
  /** Bring back everyone skipped. Replies with how many skips were still active. */
  unskipAllReconnect: { payload: { today: string }; data: number };
  /** Record a stage, or change the company or follow-up. Replies with the contact as saved. */
  setOutreach: {
    payload: {
      contactId: number;
      stage?: string;
      on?: string;
      company?: string;
      followUpOn?: string | null;
      today: string;
    };
    data: ContactDetail | null;
  };
  /** Stop tracking outreach with someone. Replies with the contact as saved. */
  clearOutreach: { payload: { contactId: number }; data: ContactDetail | null };
  /** Every application (open first) and the report by channel (F-212). */
  applications: {
    payload: Record<never, never>;
    data: { list: ApplicationList; report: ChannelReport[] };
  };
  application: { payload: { applicationId: number }; data: Application | null };
  /** The applications a person is linked to. */
  applicationsFor: { payload: { contactId: number }; data: ApplicationRow[] };
  addApplication: {
    payload: {
      company: string;
      jobTitle: string;
      /** "" for today. */
      appliedOn: string;
      channel: string;
      today: string;
    };
    data: Application;
  };
  /** Change the stage (an event), channel or job title; blank title clears it. */
  setApplication: {
    payload: {
      applicationId: number;
      stage?: string;
      on?: string;
      channel?: string;
      jobTitle?: string;
      today: string;
    };
    data: Application;
  };
  linkApplicationPerson: {
    payload: { applicationId: number; contactId: number; part: string };
    data: Application;
  };
  unlinkApplicationPerson: {
    payload: { applicationId: number; contactId: number };
    data: Application;
  };
  removeApplication: { payload: { applicationId: number }; data: boolean };
  /** The user's pitch for drafts, or null. */
  pitch: { payload: Record<never, never>; data: string | null };
  /** Replies with the pitch as saved; blank clears it. */
  setPitch: { payload: { pitch: string }; data: string | null };
  /** A message to send, built now and never stored, or null if there is no such contact. */
  draft: { payload: { contactId: number }; data: Draft | null };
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
  /** `today` is the user's own day (`localDay` on the page), for which follow-ups are due. */
  targets: { payload: { today: string }; data: TargetRow[] };
  findTarget: { payload: { company: string }; data: Target | null };
  addTarget: { payload: { company: string }; data: { target: Target; added: boolean } };
  removeTarget: { payload: { targetId: number }; data: boolean };
  /** The role the user is after for the whole search, or null. */
  searchRole: { payload: Record<never, never>; data: string | null };
  /** Replies with the role as saved; blank clears it. */
  setSearchRole: { payload: { role: string }; data: string | null };
  /** One target's own role; blank goes back to the search-wide one. */
  setTargetRole: { payload: { targetId: number; role: string }; data: Target };
  /**
   * The notes file's text, with how many notes, roles, targets and hand-added people are in it.
   * `empty` when it holds nothing the user entered; otherwise the last backup is recorded.
   */
  backup: {
    payload: Record<never, never>;
    data: {
      text: string;
      people: number;
      roles: number;
      targets: number;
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
