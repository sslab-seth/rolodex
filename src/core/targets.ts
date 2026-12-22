// Companies the user wants to work for, and who to ask at each, with reasons (F-201, F-210).
import { type Closeness, cleanRole, closeness, hasTitleWords } from "./closeness";
import { RolodexError } from "./errors";
import { companyTokens, normalizeCompany } from "./normalize";
import { estimateStrength, signalsByContact } from "./notes";
import { localDay, type OutreachStage } from "./outreach";
import { companyNorms, peopleAt, type WhoAtRow } from "./queries";
import { cleanCompany, MAX_ROLE_CHARS } from "./roles";
import type { SqlDatabase } from "./sql";

export const MAX_TARGET_CHARS = MAX_ROLE_CHARS;

export interface Target {
  id: number;
  name: string;
  createdAt: string;
  /** The role the user is after at this company, or null to use the search-wide one. */
  role: string | null;
}

/** Why a path ranks where it does. Data, not sentences: each interface words them. */
export type PathReason =
  | { kind: "strength"; value: number; yours: boolean }
  | { kind: "former" }
  | { kind: "role"; closeness: "same" | "related" }
  | { kind: "no-title" }
  | { kind: "lead" }
  | { kind: "recent"; last: string }
  | { kind: "contact"; last: string }
  | { kind: "no-contact" }
  | { kind: "added-by-you" };

export interface TargetPath extends WhoAtRow {
  /** Set by the user, or null. */
  strength: number | null;
  /** 1-4, from interactions. Used for ranking only when `strength` is null. */
  estimate: number;
  interactions: number;
  /** How close their title is to the role ranked for; null when no role is set. */
  closeness: Closeness | null;
  reasons: PathReason[];
  addedByYou: boolean;
  /** Where asking them for help stands (F-211), or null. Ranking ignores it. */
  outreach: { stage: OutreachStage; followUpOn: string | null; due: boolean } | null;
}

export interface TargetRow extends Target {
  /** The role the paths are ranked for, and whether it is this company's own or the search's. */
  rankedFor: { title: string; source: "target" | "search" } | null;
  /** With a role set: how many people here have no title on record. */
  noTitle: number;
  /** Everyone known there, best path first. */
  paths: TargetPath[];
}

/** A target's display name and matching key. Throws when there is no name in it. */
export function cleanTarget(raw: string): { name: string; norm: string } {
  return cleanCompany(raw);
}

/** Same name, or every word of the target in the company name. No typo matching, unlike `whoAt`. */
export function targetMatches(target: string, candidate: string): boolean {
  if (target === candidate) return true;
  const words = new Set(companyTokens(candidate));
  const wanted = companyTokens(target);
  return wanted.length > 0 && wanted.every((t) => words.has(t));
}

const COLUMNS = "id, name, created_at AS createdAt, role";
const SQL_FIND = `SELECT ${COLUMNS} FROM targets WHERE name_norm = $norm`;

/** The target with this name ("Acme" finds "Acme, Inc."), or null. */
export function findTarget(db: SqlDatabase, name: string): Target | null {
  return db.get<Target>(SQL_FIND, { norm: normalizeCompany(name) });
}

/**
 * Add a target. One with the same normalized name is kept as it is, and `added` is false.
 * With `opts.role`, the target's own role is set (blank goes back to the search-wide one),
 * whether it was added now or already there.
 */
export function addTarget(
  db: SqlDatabase,
  rawName: string,
  now: Date = new Date(),
  opts: { role?: string } = {},
): { target: Target; added: boolean } {
  const { name, norm } = cleanTarget(rawName);
  const role = opts.role === undefined ? undefined : cleanRole(opts.role);
  const { changes } = db.run(
    "INSERT OR IGNORE INTO targets (name, name_norm, created_at) VALUES ($name, $norm, $at)",
    { name, norm, at: now.toISOString() },
  );
  if (role !== undefined)
    db.run("UPDATE targets SET role = $role WHERE name_norm = $norm", { role, norm });
  return { target: db.get<Target>(SQL_FIND, { norm }) as Target, added: changes > 0 };
}

/** Remove a target by id. False if there was none. */
export function removeTarget(db: SqlDatabase, id: number): boolean {
  return db.run("DELETE FROM targets WHERE id = $id", { id }).changes > 0;
}

/** Set the role the user is after at one target; blank goes back to the search-wide one. */
export function setTargetRole(db: SqlDatabase, id: number, raw: string): Target {
  const role = cleanRole(raw);
  if (db.run("UPDATE targets SET role = $role WHERE id = $id", { role, id }).changes === 0) {
    throw new RolodexError("that company is not on the target list", "TARGET_NOT_FOUND");
  }
  return db.get<Target>(`SELECT ${COLUMNS} FROM targets WHERE id = $id`, { id }) as Target;
}

/** The role the user is after for the whole search, or null. */
export function getSearchRole(db: SqlDatabase): string | null {
  return (
    db.get<{ value: string }>("SELECT value FROM meta WHERE key = 'search_role'")?.value ?? null
  );
}

/** Set the role the user is after for the whole search; blank clears it. One statement. */
export function setSearchRole(db: SqlDatabase, raw: string): string | null {
  const role = cleanRole(raw);
  if (role === null) db.run("DELETE FROM meta WHERE key = 'search_role'");
  else {
    db.run(
      `INSERT INTO meta (key, value) VALUES ('search_role', $role)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      { role },
    );
  }
  return role;
}

const CLOSENESS_ORDER: Record<Closeness, number> = {
  same: 0,
  related: 1,
  different: 2,
  unknown: 3,
};

/** 0: in touch in the last 12 months, 1: in the last 3 years, 2: earlier or never. */
function recencyBucket(last: string | null, now: Date): number {
  if (last === null) return 2;
  const day = last.slice(0, 10);
  const yearsAgo = (n: number) => {
    const d = new Date(now);
    d.setUTCFullYear(d.getUTCFullYear() - n);
    return d.toISOString().slice(0, 10);
  };
  if (day >= yearsAgo(1)) return 0;
  return day >= yearsAgo(3) ? 1 : 2;
}

interface Ranked {
  path: TargetPath;
  score: number;
  recency: number;
}

/**
 * Score first: strength (yours, else the estimate), one lower for a former employee, one
 * higher for the same role as the one wanted. Then closeness, then recency, then current
 * employees, most interactions, latest contact, name and id.
 */
function compareRanked(x: Ranked, y: Ranked): number {
  const a = x.path;
  const b = y.path;
  if (x.score !== y.score) return y.score - x.score;
  if (a.closeness !== null && b.closeness !== null && a.closeness !== b.closeness) {
    return CLOSENESS_ORDER[a.closeness] - CLOSENESS_ORDER[b.closeness];
  }
  if (x.recency !== y.recency) return x.recency - y.recency;
  if (a.status !== b.status) return a.status === "current" ? -1 : 1;
  if (a.interactions !== b.interactions) return b.interactions - a.interactions;
  const la = a.lastInteraction ?? "";
  const lb = b.lastInteraction ?? "";
  if (la !== lb) return la < lb ? 1 : -1;
  return a.name.localeCompare(b.name) || a.id - b.id;
}

/** Every target by name, each with its paths ranked and their reasons. */
export function listTargets(
  db: SqlDatabase,
  opts: { now?: Date; today?: string } = {},
): TargetRow[] {
  const now = opts.now ?? new Date();
  const today = opts.today ?? localDay(now);
  const targets = db.all<Target & { norm: string }>(
    `SELECT ${COLUMNS}, name_norm AS norm FROM targets`,
  );
  if (targets.length === 0) return [];

  const searchRole = getSearchRole(db);
  const norms = companyNorms(db);
  const signals = signalsByContact(db);
  const strengths = new Map(
    db
      .all<{ id: number; strength: number | null }>(
        "SELECT contact_id AS id, strength FROM contact_notes",
      )
      .map((r) => [r.id, r.strength]),
  );
  const addedByYou = new Set(
    db.all<{ id: number }>("SELECT id FROM contacts WHERE added_at IS NOT NULL").map((r) => r.id),
  );
  const reach = new Map(
    db
      .all<{ id: number; stage: OutreachStage; followUpOn: string | null }>(
        "SELECT contact_id AS id, stage, follow_up_on AS followUpOn FROM outreach",
      )
      .map((r) => [
        r.id,
        {
          stage: r.stage,
          followUpOn: r.followUpOn,
          due: r.followUpOn !== null && r.followUpOn <= today,
        },
      ]),
  );

  return targets
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ norm, ...target }): TargetRow => {
      const rankedFor =
        target.role !== null
          ? { title: target.role, source: "target" as const }
          : searchRole !== null
            ? { title: searchRole, source: "search" as const }
            : null;
      const people = peopleAt(
        db,
        norms.filter((n) => targetMatches(norm, n)),
      );
      let noTitle = 0;
      const ranked = people.map((p): Ranked => {
        const s = signals.get(p.id) ?? { interactions: 0, bothWays: false, last: null };
        const strength = strengths.get(p.id) ?? null;
        const estimate = estimateStrength(s, now);
        const match = rankedFor === null ? null : closeness(rankedFor.title, p.title);
        const recency = recencyBucket(s.last, now);
        const reasons: PathReason[] = [
          { kind: "strength", value: strength ?? estimate, yours: strength !== null },
        ];
        if (p.status === "former") reasons.push({ kind: "former" });
        if (match !== null) {
          if (!hasTitleWords(p.title)) {
            reasons.push({ kind: "no-title" });
            noTitle++;
          } else if (match.level === "same" || match.level === "related") {
            reasons.push({ kind: "role", closeness: match.level });
            if (match.lead) reasons.push({ kind: "lead" });
          }
        }
        if (s.last === null) reasons.push({ kind: "no-contact" });
        else reasons.push({ kind: recency === 0 ? "recent" : "contact", last: s.last });
        const added = addedByYou.has(p.id);
        if (added) reasons.push({ kind: "added-by-you" });
        const path: TargetPath = {
          ...p,
          strength,
          estimate,
          interactions: s.interactions,
          closeness: match?.level ?? null,
          reasons,
          addedByYou: added,
          outreach: reach.get(p.id) ?? null,
        };
        const score =
          (strength ?? estimate) -
          (p.status === "former" ? 1 : 0) +
          (match?.level === "same" ? 1 : 0);
        return { path, score, recency };
      });
      return {
        ...target,
        rankedFor,
        noTitle,
        paths: ranked.sort(compareRanked).map((r) => r.path),
      };
    });
}
