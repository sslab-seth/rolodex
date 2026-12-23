// Rewrites a zip so its bytes depend only on its files' names and contents: no build time,
// no file modes from the build machine's umask, no directory walk order.
import { unzipSync, type Zippable, zipSync } from "fflate";

/**
 * Every entry's time: 2020-01-01 00:00 in local time. Zips store local (DOS) time, so the
 * same local fields give the same bytes in every time zone; a new Date on each call keeps
 * them right even if TZ changes after this module loads. DOS time starts in 1980.
 */
export const fixedTime = (): Date => new Date(2020, 0, 1);

/** The same files, sorted by name, each with fixedTime() and Unix mode 0644 (a regular file). */
export function normalizeZip(bytes: Uint8Array): Uint8Array {
  const files = unzipSync(bytes);
  const mtime = fixedTime();
  const entries: Zippable = {};
  const sorted = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [name, data] of sorted) {
    entries[name] = [data, { mtime, os: 3, attrs: 0o100644 << 16, level: 9 }];
  }
  return zipSync(entries);
}
