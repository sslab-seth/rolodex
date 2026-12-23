/**
 * Typed errors. Messages name files, line numbers and column headers only,
 * never cell values, so they are safe to print.
 */
export class RolodexError extends Error {
  readonly code: string;

  constructor(message: string, code = "ROLODEX_ERROR", options?: { cause?: unknown }) {
    super(message, options);
    this.name = "RolodexError";
    this.code = code;
  }
}

/** Malformed CSV. `line` is 1-based. */
export class CsvError extends RolodexError {
  readonly file: string;
  readonly line: number;

  constructor(reason: string, file: string, line: number) {
    super(`${file}: line ${line}: ${reason}`, "CSV_ERROR");
    this.name = "CsvError";
    this.file = file;
    this.line = line;
  }
}

/** Unreadable, oversized or incomplete export archive. */
export class ArchiveError extends RolodexError {
  constructor(message: string, code = "ARCHIVE_ERROR") {
    super(message, code);
    this.name = "ArchiveError";
  }
}

/** A present export file lacks required columns. Lists header names only. */
export class ImportError extends RolodexError {
  readonly file: string;
  readonly missing: string[];

  constructor(file: string, missing: string[]) {
    super(`${file}: missing required column(s): ${missing.join(", ")}`, "IMPORT_ERROR");
    this.name = "ImportError";
    this.file = file;
    this.missing = missing;
  }
}

/** Bad command-line usage or missing input the user must supply. */
export class UsageError extends RolodexError {
  constructor(message: string, code = "USAGE_ERROR") {
    super(message, code);
    this.name = "UsageError";
  }
}

/** The person is already in rolodex. Carries their id; never their name or link. */
export class PersonExistsError extends RolodexError {
  readonly contactId: number;

  constructor(contactId: number) {
    super("that person is already in your rolodex", "PERSON_EXISTS");
    this.name = "PersonExistsError";
    this.contactId = contactId;
  }
}

/** No contact has that id. Carries the id; never a name or link. */
export class ContactNotFoundError extends RolodexError {
  readonly contactId: number;

  constructor(contactId: number) {
    super("no such contact", "CONTACT_NOT_FOUND");
    this.name = "ContactNotFoundError";
    this.contactId = contactId;
  }
}
