// Companies the user wants to work for, and the best way into each.
import { UsageError } from "./errors";
import { companyTokens, normalizeCompany } from "./normalize";
import { estimateStrength, type Signals } from "./notes";
import { companyNorms, peopleAt, type WhoAtRow } from "./queries";
import type { SqlDatabase } from "./sql";

export const MAX_TARGET_CHARS = 200;

export interface Target {
  id: number;
  name: string;
  createdAt: string;
}

export interface TargetPath extends WhoAtRow {
  /** Set by the user, or null. */
  strength: number | null;
  /** 1-4, from interactions. Used for ranking only when `strength` is null. */
  estimate: number;
  interactions: number;
}

export interface TargetRow extends Target {
  /** Everyone known there, strongest path first. */
  paths: TargetPath[];
}

/** A target's display name and matching key. Throws when there is no name in it. */
export function cleanTarget(raw: string): { name: string; norm: string } {
  const name = raw
    .replace(/\s+/g, " ")
    .replace(/\p{Cc}/gu, "")
    .trim();
  const norm = normalizeCompany(name);
  if (norm === "") throw new UsageError("company name is empty");
  if (name.length > MAX_TARGET_CHARS) throw new UsageError("company name is too long");
  return { name, norm };
}

/** Same name, or every word of the target in the company name. No typo matching, unlike `whoAt`. */
export function targetMatches(target: string, candidate: string): boolean {
  if (target === candidate) return true;
  const words = new Set(companyTokens(candidate));
  const wanted = companyTokens(target);
  return wanted.length > 0 && wanted.every((t) => words.has(t));
}

const SQL_FIND = "SELECT id, name, created_at AS createdAt FROM targets WHERE name_norm = $norm";

/** The target with this name ("Acme" finds "Acme, Inc."), or null. */
export function findTarget(db: SqlDatabase, name: string): Target | null {
  return db.get<Target>(SQL_FIND, { norm: normalizeCompany(name) });
}

/** Add a target. One with the same normalized name is kept as it is, and `added` is false. */
export function addTarget(
  db: SqlDatabase,
  rawName: string,
  now: Date = new Date(),
): { target: Target; added: boolean } {
  const { name, norm } = cleanTarget(rawName);
  const { changes } = db.run(
    "INSERT OR IGNORE INTO targets (name, name_norm, created_at) VALUES ($name, $norm, $at)",
    { name, norm, at: now.toISOString() },
  );
  return { target: db.get<Target>(SQL_FIND, { norm }) as Target, added: changes > 0 };
}

/** Remove a target by id. False if there was none. */
export function removeTarget(db: SqlDatabase, id: number): boolean {
  return db.run("DELETE FROM targets WHERE id = $id", { id }).changes > 0;
}

const rank = (p: TargetPath) => (p.strength ?? p.estimate) - (p.status === "former" ? 1 : 0);

/** Strongest first; ties go to current employees, then most interactions, then latest contact. */
function comparePaths(a: TargetPath, b: TargetPath): number {
  if (rank(a) !== rank(b)) return rank(b) - rank(a);
  if (a.status !== b.status) return a.status === "current" ? -1 : 1;
  if (a.interactions !== b.interactions) return b.interactions - a.interactions;
  const la = a.lastInteraction ?? "";
  const lb = b.lastInteraction ?? "";
  if (la !== lb) return la < lb ? 1 : -1;
  return a.name.localeCompare(b.name) || a.id - b.id;
}

/** Every target by name, each with its paths ranked. */
export function listTargets(db: SqlDatabase, opts: { now?: Date } = {}): TargetRow[] {
  const now = opts.now ?? new Date();
  const targets = db.all<Target & { norm: string }>(
    "SELECT id, name, created_at AS createdAt, name_norm AS norm FROM targets",
  );
  if (targets.length === 0) return [];

  const norms = companyNorms(db);
  const signals = new Map<number, Signals>();
  for (const r of db.all<{ id: number; n: number; dirs: number; last: string }>(
    `SELECT contact_id AS id, COUNT(*) AS n, COUNT(DISTINCT direction) AS dirs,
            MAX(occurred_at) AS last
       FROM interactions GROUP BY contact_id`,
  )) {
    signals.set(r.id, { interactions: r.n, bothWays: r.dirs > 1, last: r.last });
  }
  const strengths = new Map(
    db
      .all<{ id: number; strength: number | null }>(
        "SELECT contact_id AS id, strength FROM contact_notes",
      )
      .map((r) => [r.id, r.strength]),
  );

  return targets
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ norm, ...target }) => {
      const people = peopleAt(
        db,
        norms.filter((n) => targetMatches(norm, n)),
      );
      const paths = people.map((p): TargetPath => {
        const s = signals.get(p.id) ?? { interactions: 0, bothWays: false, last: null };
        return {
          ...p,
          strength: strengths.get(p.id) ?? null,
          estimate: estimateStrength(s, now),
          interactions: s.interactions,
        };
      });
      return { ...target, paths: paths.sort(comparePaths) };
    });
}
