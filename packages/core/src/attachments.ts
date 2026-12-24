import { utf8 } from "./bytes";
import type { Part } from "./transport";
import type { Attachment } from "./types";

// The server's limit for one, and room in a request beside its event.
const MAX_ATTACHMENT = 640 << 10;
const MAX_TOTAL = 700 << 10;

/** The items of the files that can go along; the event matters more. */
export function attachmentParts(files: Attachment[] = [], log: (...a: unknown[]) => void): Part[] {
  let room = MAX_TOTAL;
  const out: Part[] = [];
  for (const { filename, contentType, data, type = "attachment" } of files) {
    const text = typeof data === "string";
    const body = text ? utf8(data) : new Uint8Array(data).slice(); // the caller may change it
    if (!body.length) continue;
    if (body.length > MAX_ATTACHMENT || body.length > room) {
      log(`attachment ${filename} of ${body.length} bytes left out: no room`);
      continue;
    }
    room -= body.length;
    out.push({
      header: { type: "attachment", attachment_type: type, filename: String(filename), content_type: contentType ?? (text ? "text/plain" : "application/octet-stream") },
      body,
    });
  }
  return out;
}
