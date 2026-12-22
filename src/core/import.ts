import type { ExportSource } from "./archive";
import { readTable } from "./csv";
import {
  noProfileKey,
  normalizeCompany,
  normalizeProfileUrl,
  parseDayMonYear,
  parseUsShortDate,
  parseUtcTimestamp,
  sha256Hex,
} from "./normalize";
import { deletedKeys, isDeletedKey } from "./people";
import type { SqlDatabase } from "./sql";

export interface ImportCounts {
  /** Distinct contacts touched by this import. */
  contacts: number;
  newContacts: number;
  observations: number;
  interactions: number;
  /** Rows that could not be keyed or dated and were left out. */
  skippedRows: number;
  /** Interaction counterparts with no usable profile URL. */
  skippedNoUrl: number;
  /** Rows about people the user deleted, left out. */
  skippedDeleted: number;
}

export interface ImportResult {
  status: "imported" | "duplicate";
  importId?: number;
  counts: ImportCounts;
  warnings: string[];
}

type Kind = "message" | "invitation" | "endorsement_received" | "endorsement_given";

const emptyCounts = (): ImportCounts => ({
  contacts: 0,
  newContacts: 0,
  observations: 0,
  interactions: 0,
  skippedRows: 0,
  skippedNoUrl: 0,
  skippedDeleted: 0,
});

/** Split a display name into first and rest. Only used when no better name is known. */
function splitName(full: string): [string, string] {
  const s = full.trim().replace(/\s+/g, " ");
  const i = s.indexOf(" ");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
}

const SQL_IMPORT_EXISTS = "SELECT 1 FROM imports WHERE sha256 = $sha";
const SQL_INSERT_IMPORT = `INSERT INTO imports (sha256, source_name, kind, export_date, imported_at, counts)
             VALUES ($sha, $name, $kind, $date, $at, '{}') RETURNING id`;
const SQL_SELECT_SELF = "SELECT value FROM meta WHERE key = 'self_url'";
const SQL_INSERT_SELF = "INSERT INTO meta (key, value) VALUES ('self_url', $v)";
const SQL_SELECT_CONTACT = "SELECT id FROM contacts WHERE profile_key = $key";
const SQL_INSERT_CONTACT = `INSERT INTO contacts (profile_key, profile_url, first_name, last_name, email, connected_on,
                             is_connection, first_import_id, last_import_id)
       VALUES ($key, $url, $first, $last, $email, $connected, $conn, $imp, $imp) RETURNING id`;
// Connection rows: non-empty values overwrite, except a name the user fixed.
const SQL_UPDATE_CONNECTION = `UPDATE contacts SET
         profile_url = COALESCE($url, profile_url),
         first_name = CASE WHEN name_by_you_at IS NULL THEN COALESCE($first, first_name) ELSE first_name END,
         last_name = CASE WHEN name_by_you_at IS NULL THEN COALESCE($last, last_name) ELSE last_name END,
         email = COALESCE($email, email),
         connected_on = COALESCE($connected, connected_on),
         is_connection = 1,
         last_import_id = $imp
       WHERE id = $id`;
// Other sources: only fill names that are still missing.
const SQL_UPDATE_PARTICIPANT = `UPDATE contacts SET
         profile_url = COALESCE(profile_url, $url),
         first_name = CASE WHEN name_by_you_at IS NULL THEN COALESCE(first_name, $first) ELSE first_name END,
         last_name = CASE WHEN name_by_you_at IS NULL THEN COALESCE(last_name, $last) ELSE last_name END,
         last_import_id = $imp
       WHERE id = $id`;
const SQL_INSERT_OBSERVATION = `INSERT OR IGNORE INTO employment_observations
         (contact_id, company, company_norm, title, observed_on, import_id)
       VALUES ($cid, $company, $norm, $title, $obs, $imp)`;
const SQL_INSERT_INTERACTION = `INSERT OR IGNORE INTO interactions (contact_id, kind, direction, occurred_at, source_key, import_id)
       VALUES ($cid, $kind, $dir, $at, $sk, $imp)`;
const SQL_UPDATE_IMPORT_COUNTS = "UPDATE imports SET counts = $c WHERE id = $id";

/** Self = inviter on OUTGOING invitations; else the most frequent URL across message participants. */
function detectSelf(src: ExportSource): string | null {
  const inv = src.files.get("Invitations.csv");
  if (inv) {
    const t = readTable(inv, "Invitations.csv", ["direction", "inviterprofileurl"]);
    for (const r of t.rows) {
      if ((r.direction ?? "").trim().toUpperCase() !== "OUTGOING") continue;
      const u = normalizeProfileUrl(r.inviterprofileurl ?? "");
      if (u) return u;
    }
  }
  const msg = src.files.get("messages.csv");
  if (msg) {
    const t = readTable(msg, "messages.csv", ["sender profile url", "recipient profile urls"]);
    const freq = new Map<string, number>();
    for (const r of t.rows) {
      const urls = [
        r["sender profile url"] ?? "",
        ...(r["recipient profile urls"] ?? "").split(","),
      ];
      const seen = new Set<string>();
      for (const raw of urls) {
        const u = normalizeProfileUrl(raw);
        if (!u || seen.has(u)) continue;
        seen.add(u);
        freq.set(u, (freq.get(u) ?? 0) + 1);
      }
    }
    let best: string | null = null;
    let bestN = 0;
    for (const [u, n] of freq) {
      if (n > bestN) {
        best = u;
        bestN = n;
      }
    }
    return best;
  }
  return null;
}

/**
 * Import an opened export into the database, in one transaction.
 * Free-text columns (message content, subject, attachments, conversation
 * title, invitation message) are never read from parsed records.
 */
export function importExport(
  db: SqlDatabase,
  src: ExportSource,
  now: Date = new Date(),
): ImportResult {
  return db.transaction((): ImportResult => {
    const counts = emptyCounts();
    const warnings: string[] = [];
    const deleted = deletedKeys(db);

    if (db.get(SQL_IMPORT_EXISTS, { sha: src.sha256 })) {
      return { status: "duplicate", counts, warnings };
    }

    const importId = Number(
      (
        db.get<{ id: number }>(SQL_INSERT_IMPORT, {
          sha: src.sha256,
          name: src.sourceName,
          kind: src.kind,
          date: src.exportDate,
          at: now.toISOString(),
        }) as { id: number }
      ).id,
    );

    // --- self ---
    const existingSelf = db.get<{ value: string }>(SQL_SELECT_SELF);
    let self = existingSelf?.value ?? null;
    if (!self) {
      self = detectSelf(src);
      if (self) {
        db.run(SQL_INSERT_SELF, { v: self });
      } else {
        warnings.push("could not identify your own profile; every profile is treated as a contact");
      }
    }

    const touched = new Set<number>();
    const idCache = new Map<string, number>();
    const nz = (s: string | undefined) => {
      const t = (s ?? "").trim();
      return t === "" ? null : t;
    };

    const upsert = (
      key: string,
      url: string | null,
      fields: { first?: string; last?: string; email?: string; connected?: string | null },
      isConnection: boolean,
    ): number | null => {
      // The user deleted this person: leave the row out. Nothing about them is stored.
      if (
        isDeletedKey(deleted, key) ||
        (url !== null && url !== key && isDeletedKey(deleted, url))
      ) {
        counts.skippedDeleted++;
        return null;
      }
      const first = nz(fields.first);
      const last = nz(fields.last);
      let id = idCache.get(key);
      if (id === undefined) {
        const row = db.get<{ id: number }>(SQL_SELECT_CONTACT, { key });
        if (row) id = row.id;
      }
      if (id === undefined) {
        id = (
          db.get<{ id: number }>(SQL_INSERT_CONTACT, {
            key,
            url,
            first,
            last,
            email: nz(fields.email),
            connected: fields.connected ?? null,
            conn: isConnection ? 1 : 0,
            imp: importId,
          }) as { id: number }
        ).id;
        counts.newContacts++;
      } else if (isConnection) {
        db.run(SQL_UPDATE_CONNECTION, {
          id,
          url,
          first,
          last,
          email: nz(fields.email),
          connected: fields.connected ?? null,
          imp: importId,
        });
      } else {
        db.run(SQL_UPDATE_PARTICIPANT, { id, url, first, last, imp: importId });
      }
      idCache.set(key, id);
      touched.add(id);
      return id;
    };

    const addInteraction = (
      cid: number,
      kind: Kind,
      dir: "in" | "out",
      at: string,
      keyParts: string,
    ) => {
      const r = db.run(SQL_INSERT_INTERACTION, {
        cid,
        kind,
        dir,
        at,
        sk: sha256Hex(keyParts),
        imp: importId,
      });
      counts.interactions += r.changes;
    };

    // --- Connections.csv ---
    const conn = src.files.get("Connections.csv");
    if (conn) {
      const t = readTable(conn, "Connections.csv", [
        "first name",
        "last name",
        "url",
        "connected on",
      ]);
      for (const r of t.rows) {
        const first = r["first name"] ?? "";
        const last = r["last name"] ?? "";
        const connectedRaw = (r["connected on"] ?? "").trim();
        const connected = parseDayMonYear(connectedRaw);
        const url = normalizeProfileUrl(r.url ?? "");
        let key: string;
        if (url) key = url;
        else if (connected && (first.trim() || last.trim()))
          key = noProfileKey(first, last, connected);
        else {
          counts.skippedRows++;
          continue;
        }
        if (self && key === self) continue;
        const cid = upsert(key, url, { first, last, email: r["email address"], connected }, true);
        if (cid === null) continue;
        const company = nz(r.company);
        const title = nz(r.position);
        if (company || title) {
          const res = db.run(SQL_INSERT_OBSERVATION, {
            cid,
            company,
            norm: company ? normalizeCompany(company) : null,
            title,
            obs: src.exportDate,
            imp: importId,
          });
          counts.observations += res.changes;
        }
      }
    }

    // --- messages.csv (metadata only) ---
    const msg = src.files.get("messages.csv");
    if (msg) {
      const t = readTable(msg, "messages.csv", [
        "conversation id",
        "sender profile url",
        "recipient profile urls",
        "date",
        "folder",
      ]);
      for (const r of t.rows) {
        if ((r.folder ?? "").trim().toUpperCase() === "SPAM") continue;
        const at = parseUtcTimestamp(r.date ?? "");
        if (!at) {
          counts.skippedRows++;
          continue;
        }
        const convId = (r["conversation id"] ?? "").trim();
        const sender = normalizeProfileUrl(r["sender profile url"] ?? "");
        const fromSelf = sender !== null && sender === self;
        const recipients = (r["recipient profile urls"] ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s !== "");
        const participants: { url: string; isSender: boolean }[] = [];
        if (sender) participants.push({ url: sender, isSender: true });
        else counts.skippedNoUrl++;
        for (const raw of recipients) {
          const u = normalizeProfileUrl(raw);
          if (u) participants.push({ url: u, isSender: false });
          else counts.skippedNoUrl++;
        }
        const recipientCount = participants.filter((p) => !p.isSender).length;
        const seen = new Set<string>();
        for (const p of participants) {
          if (p.url === self || seen.has(p.url)) continue;
          seen.add(p.url);
          // Names are only known for the sender, or the recipient of a one-to-one message.
          let names: [string, string] = ["", ""];
          if (p.isSender) names = splitName(r.from ?? "");
          else if (recipientCount === 1) names = splitName(r.to ?? "");
          const cid = upsert(p.url, p.url, { first: names[0], last: names[1] }, false);
          if (cid === null) continue;
          addInteraction(
            cid,
            "message",
            fromSelf ? "out" : "in",
            at,
            `msg|${convId}|${at}|${sender ?? ""}|${p.url}`,
          );
        }
      }
    }

    // --- Invitations.csv (the Message column is never read) ---
    const inv = src.files.get("Invitations.csv");
    if (inv) {
      const t = readTable(inv, "Invitations.csv", [
        "sent at",
        "direction",
        "inviterprofileurl",
        "inviteeprofileurl",
      ]);
      for (const r of t.rows) {
        const outgoing = (r.direction ?? "").trim().toUpperCase() === "OUTGOING";
        const at = parseUsShortDate(r["sent at"] ?? "");
        if (!at) {
          counts.skippedRows++;
          continue;
        }
        const url = normalizeProfileUrl(
          (outgoing ? r.inviteeprofileurl : r.inviterprofileurl) ?? "",
        );
        if (!url) {
          counts.skippedNoUrl++;
          continue;
        }
        if (url === self) continue;
        const [first, last] = splitName((outgoing ? r.to : r.from) ?? "");
        const cid = upsert(url, url, { first, last }, false);
        if (cid === null) continue;
        addInteraction(
          cid,
          "invitation",
          outgoing ? "out" : "in",
          at,
          `inv|${outgoing ? "out" : "in"}|${(r["sent at"] ?? "").trim()}|${url}`,
        );
      }
    }

    // --- Endorsements ---
    const endorsements: [string, string, Kind, "in" | "out"][] = [
      ["Endorsement_Received_Info.csv", "endorser", "endorsement_received", "in"],
      ["Endorsement_Given_Info.csv", "endorsee", "endorsement_given", "out"],
    ];
    for (const [file, who, kind, dir] of endorsements) {
      const bytes = src.files.get(file);
      if (!bytes) continue;
      const t = readTable(bytes, file, ["endorsement date", `${who} public url`]);
      for (const r of t.rows) {
        const at = parseUtcTimestamp(r["endorsement date"] ?? "");
        if (!at) {
          counts.skippedRows++;
          continue;
        }
        const url = normalizeProfileUrl(r[`${who} public url`] ?? "");
        if (!url) {
          counts.skippedNoUrl++;
          continue;
        }
        if (url === self) continue;
        const cid = upsert(
          url,
          url,
          { first: r[`${who} first name`], last: r[`${who} last name`] },
          false,
        );
        if (cid === null) continue;
        addInteraction(
          cid,
          kind,
          dir,
          at,
          `${kind}|${at}|${(r["skill name"] ?? "").trim()}|${url}`,
        );
      }
    }

    counts.contacts = touched.size;
    db.run(SQL_UPDATE_IMPORT_COUNTS, {
      c: JSON.stringify(counts),
      id: importId,
    });
    return { status: "imported", importId, counts, warnings };
  });
}
