export interface Dsn {
  /** …/api/v1/ingest/<project_id> */
  base: string;
  key: string;
}

// Not the URL class: React Native's is incomplete.
const pattern = /^(https?):\/\/([^:@/]+)(?::[^@/]*)?@([^/?#@]+)\/([^/?#]+)\/?$/;

export function parseDsn(raw: string): Dsn {
  const m = pattern.exec(raw.trim());
  if (!m) throw new Error("tracova: invalid DSN, want https://<key>@<host>/<project_id>");
  return { base: `${m[1]}://${m[3]}/api/v1/ingest/${m[4]}`, key: m[2]! };
}
