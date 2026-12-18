// Dedicated Worker: runs the core off the page's main thread, where OPFS storage works.
import { openBrowserDb } from "../core/browser";
import { createHandler } from "./handler";
import type { Reply, Request } from "./protocol";

declare const self: {
  onmessage: ((e: { data: Request }) => void) | null;
  postMessage(msg: Reply): void;
};

const handle = createHandler({
  openMine: ({ memory }) => openBrowserDb(memory ? { memory: true } : { fallback: false }),
  openSample: () => openBrowserDb({ memory: true }),
});

// Set before any await, so no early message is lost.
self.onmessage = async (e) => {
  self.postMessage(await handle(e.data));
};
