import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { lanAddresses, localName } from "./lan.ts";
import { tlsPaths } from "./tls.ts";
import { projectFolder } from "./build/gameFolder.ts";

const repoRoot = projectFolder;
const paths = tlsPaths(repoRoot);
const names = ["localhost", "127.0.0.1", "::1", localName(), ...lanAddresses()];

let caRoot: string;
try {
  caRoot = execFileSync("mkcert", ["-CAROOT"], { encoding: "utf8" }).trim();
} catch {
  console.error("mkcert is missing. Run: brew install mkcert");
  process.exit(1);
}

mkdirSync(dirname(paths.cert), { recursive: true });
execFileSync("mkcert", ["-cert-file", paths.cert, "-key-file", paths.key, ...names], {
  stdio: "inherit",
});
chmodSync(paths.key, 0o600);
// Copy only the public certificate. The key of the root certificate must stay in the mkcert folder.
copyFileSync(join(caRoot, "rootCA.pem"), paths.rootCa);
console.log(`Certificate names: ${names.join(", ")}`);
console.log(`Root certificate for other devices: ${paths.rootCa}`);
