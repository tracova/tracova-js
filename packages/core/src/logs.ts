import type { Client } from "./client";
import { background } from "./trace";
import type { Data, Level } from "./types";

const EVERY = 5000;
const MAX_LINES = 100;
const MAX_CHARS = 200_000;

/** Collects log lines, so that not every line is a request. */
export class LogBuffer {
  private lines: string[] = [];
  private chars = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly client: Client) {}

  add(level: Level, message: string, attributes: Data | undefined, userId: string | undefined): void {
    const { scrub } = this.client;
    const trace = this.client.tracing.link();
    const line = JSON.stringify({
      timestamp: new Date().toISOString(), level, body: scrub.value(String(message)), ...trace,
      ...(userId ? { user: { id: String(userId) } } : {}), ...(attributes ? { attributes: scrub.value(attributes) } : {}),
    });
    this.lines.push(line);
    this.chars += line.length;
    if (this.lines.length >= MAX_LINES || this.chars >= MAX_CHARS) this.send();
    else this.timer ??= background(() => this.send(), EVERY);
  }

  send(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.lines.length) return;
    const { service, release, environment = "production" } = this.client.options;
    const head = JSON.stringify({ service, release, environment }).slice(0, -1);
    const n = this.lines.length;
    this.client.transport?.add("log", "log", `${head},"items":[${this.lines.join(",")}]}`, undefined, n);
    this.lines = [];
    this.chars = 0;
  }
}
