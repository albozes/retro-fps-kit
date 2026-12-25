import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface TlsFiles {
  readonly cert: string;
  readonly key: string;
  /** The public root certificate. Other devices install this file. */
  readonly rootCa: string;
}

export function tlsPaths(repoRoot: string): TlsFiles {
  const dir = join(repoRoot, "certs");
  return {
    cert: join(dir, "local.pem"),
    key: join(dir, "local-key.pem"),
    // An older certificate keeps its file name, so devices that trust it still work.
    rootCa: join(dir, (existsSync(dir) && readdirSync(dir).find((file) => file.endsWith("root-ca.crt"))) || "root-ca.crt"),
  };
}

/** The start of the address of the dev server: https only with a certificate. */
export function devOrigin(repoRoot: string, port: number | string): string {
  return `${existsSync(tlsPaths(repoRoot).cert) ? "https" : "http"}://localhost:${port}`;
}

/** Reads the local certificate. It throws a clear error when the files are missing. */
export function loadTls(repoRoot: string): { cert: Buffer; key: Buffer } {
  const paths = tlsPaths(repoRoot);
  if (!existsSync(paths.cert) || !existsSync(paths.key)) {
    throw new Error("The local certificate is missing. Run: npm run cert");
  }
  return { cert: readFileSync(paths.cert), key: readFileSync(paths.key) };
}
