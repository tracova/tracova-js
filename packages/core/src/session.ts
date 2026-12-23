import { uuid } from "./id";

type Status = "ok" | "exited" | "errored" | "crashed";

/** One use of the application. The server keeps the update with the highest
 * seq, so updates may be repeated or arrive out of order. */
export class Session {
  private readonly sid = uuid();
  private readonly started = new Date();
  private seq = 0;
  private errors = 0;
  private crashed = false;
  private ended = false;

  constructor(
    private readonly attrs: { release: string; environment: string },
    private userId: string | undefined,
    private readonly send: (payload: string) => void,
  ) {
    this.update("ok");
  }

  setUser(id: string | undefined): void {
    if (id === this.userId) return;
    this.userId = id;
    if (!this.ended) this.update(this.status("ok"));
  }

  /** Only the first error and the first crash are worth an update; the end
   * carries the final count. */
  error(crash: boolean): void {
    this.errors++;
    if (this.errors === 1 || (crash && !this.crashed)) {
      this.crashed ||= crash;
      this.update(this.status("ok"));
    }
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    this.update(this.status("exited"));
  }

  /** The application came back to a session that had ended. */
  resume(): void {
    this.ended = false;
  }

  private status(otherwise: Status): Status {
    return this.crashed ? "crashed" : this.errors ? "errored" : otherwise;
  }

  private update(status: Status): void {
    const now = new Date();
    this.send(JSON.stringify({
      sid: this.sid, init: this.seq === 0, seq: this.seq++, status, errors: this.errors,
      started: this.started.toISOString(), timestamp: now.toISOString(),
      duration: Math.max(0, (now.getTime() - this.started.getTime()) / 1000),
      attrs: this.attrs, ...(this.userId ? { did: String(this.userId) } : {}),
    }));
  }
}
