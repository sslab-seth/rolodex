// Manual OPFS check (plan F-103, Level 4). Runs as a module Worker:
// `bun run core:harness`, serve `.harness/`, open harness.html. Not deployed.
import { importExport, openBrowserDb, openExportBytes, stats } from "../../src/core/browser";

declare const self: {
  postMessage(msg: unknown): void;
  onmessage: ((e: { data: { zip: ArrayBuffer; name: string } }) => void) | null;
};

const post = (type: string, data: unknown) => self.postMessage({ type, data });

try {
  const t0 = performance.now();
  const { db, storage } = await openBrowserDb();
  post("open", {
    storage,
    user_version: db.get<{ user_version: number }>("PRAGMA user_version")?.user_version,
    ms: Math.round(performance.now() - t0),
  });
  post("stats", stats(db));

  self.onmessage = async (e) => {
    try {
      const t = performance.now();
      const src = await openExportBytes(new Uint8Array(e.data.zip), e.data.name);
      const result = importExport(db, src);
      post("import", { ...result, ms: Math.round(performance.now() - t) });
      post("stats", stats(db));
    } catch (err) {
      post("error", String(err));
    }
  };
} catch (err) {
  post("error", String(err));
}
