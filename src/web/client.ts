// Promise-based client for the Worker. Runs on the page.
import type { Api, ApiType, Reply, Source } from "./protocol";

/** The parts of `Worker` the client uses, so tests can pass a fake. */
export interface WorkerLike {
  postMessage(msg: unknown): void;
  terminate(): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  onmessageerror: ((e: MessageEvent) => void) | null;
}

/** An error reply, or a Worker failure (`WORKER_FAILED`). Show text by `code`, not `message`. */
export class AppError extends Error {
  readonly code: string;
  /** Set for `PERSON_EXISTS`: the person already in rolodex. */
  readonly contactId: number | undefined;

  constructor(code: string, message: string, contactId?: number) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.contactId = contactId;
  }
}

interface Pending {
  resolve(data: unknown): void;
  reject(e: AppError): void;
}

const OPEN_RETRIES = 3;
const OPEN_RETRY_MS = 250;

export class Client {
  private worker: WorkerLike | null = null;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private readonly makeWorker: () => WorkerLike;
  private readonly retryMs: number;

  constructor(makeWorker: () => WorkerLike, retryMs = OPEN_RETRY_MS) {
    this.makeWorker = makeWorker;
    this.retryMs = retryMs;
  }

  request<T extends ApiType>(
    type: T,
    source: Source,
    payload: Api[T]["payload"],
  ): Promise<Api[T]["data"]> {
    const worker = this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (data: unknown) => void, reject });
      try {
        worker.postMessage({ ...payload, id, type, source });
      } catch {
        this.pending.delete(id);
        reject(new AppError("INTERNAL", "could not send the request"));
      }
    });
  }

  /**
   * Open the user's own storage. A page that was just reloaded or closed can
   * hold the storage lock for a moment, so retry before reporting it blocked.
   * Each retry needs a new Worker: SQLite remembers a failed storage setup.
   */
  async openMine(): Promise<Api["open"]["data"]> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.request("open", "mine", {});
      } catch (e) {
        const blocked = e instanceof AppError && e.code === "STORAGE_UNAVAILABLE";
        if (!blocked || attempt >= OPEN_RETRIES) throw e;
        this.restart();
        await new Promise((r) => setTimeout(r, this.retryMs));
      }
    }
  }

  /** End the Worker. The next request starts a new one. */
  restart(): void {
    this.stop("the Worker was restarted");
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.makeWorker();
    worker.onmessage = (e) => this.receive(e.data as Reply);
    worker.onerror = () => this.stop("the Worker failed");
    worker.onmessageerror = () => this.stop("the Worker sent an unreadable reply");
    this.worker = worker;
    return worker;
  }

  private receive(reply: Reply): void {
    const p = this.pending.get(reply.id);
    if (!p) return;
    this.pending.delete(reply.id);
    if (reply.ok) p.resolve(reply.data);
    else p.reject(new AppError(reply.error.code, reply.error.message, reply.error.contactId));
  }

  private stop(reason: string): void {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
    }
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) p.reject(new AppError("WORKER_FAILED", reason));
  }
}
