/** UTF-8 of s; also where TextEncoder is missing (older React Native). */
export function utf8(s: string): Uint8Array {
  if (typeof TextEncoder === "function") return new TextEncoder().encode(s);
  // Half a surrogate pair has no UTF-8.
  const whole = s.replace(/[\ud800-\udbff](?![\udc00-\udfff])|([^\ud800-\udbff]|^)[\udc00-\udfff]/g, "$1\ufffd");
  return Uint8Array.from(unescape(encodeURIComponent(whole)), (c) => c.charCodeAt(0));
}

export function concat(chunks: (string | Uint8Array)[]): Uint8Array {
  const parts = chunks.map((c) => (typeof c === "string" ? utf8(c) : c));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
