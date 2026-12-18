// Test access to the synthetic export generator, plus a writer for folders on disk.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export * from "../../src/sample/generate";

/** Write files (name -> text or bytes) into a folder, creating it. */
export function writeFolder(dir: string, files: Map<string, string | Uint8Array>): string {
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of files) {
    const full = join(dir, name);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
}
