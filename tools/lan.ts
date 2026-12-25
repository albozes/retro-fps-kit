import { execFileSync } from "node:child_process";
import { hostname, networkInterfaces } from "node:os";

/** Gives the name that other devices on the LAN use for this computer. */
export function localName(): string {
  if (process.platform === "darwin") {
    const name = execFileSync("scutil", ["--get", "LocalHostName"], { encoding: "utf8" }).trim();
    return `${name}.local`;
  }
  return `${hostname().split(".")[0]}.local`;
}

/** Gives the IPv4 addresses of this computer on the LAN. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal)
    // 169.254.x.x is an automatic address. Other devices cannot reach it.
    .filter((entry) => !entry.address.startsWith("169.254."))
    .map((entry) => entry.address);
}
