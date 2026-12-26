import { createServer } from "node:https";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { lanAddresses, localName } from "../../../tools/lan.ts";
import { serverPort } from "../../../tools/gamePorts.ts";
import { loadTls } from "../../../tools/tls.ts";
import { builtGame, engineFolder, projectFolder } from "../../../tools/build/gameFolder.ts";
import { attachGame } from "./gameSocket.ts";
import { createRequestHandler } from "./staticFiles.ts";

const { values } = parseArgs({
  options: {
    port: { type: "string", default: String(serverPort) },
    lan: { type: "boolean", default: false },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let port = Number(values.port);
// Port 0 selects a free port. The browser tests use it.
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`The port "${values.port}" is not valid.`);

let tls: ReturnType<typeof loadTls>;
try {
  tls = loadTls(projectFolder);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

const handle = createRequestHandler(process.env["GAME_DIST"] ? resolve(engineFolder, process.env["GAME_DIST"]) : builtGame);
const server = createServer(tls, (request, response) => {
  handle(request, response).catch((error: unknown) => {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  });
});

server.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EADDRINUSE") fail(error.message);
  if (port >= Number(values.port) + 20) fail(`The ports ${values.port} to ${port} are all in use. Give another one: --port <number>`);
  // Another game runs on this computer.
  console.log(`Port ${port} is in use. The server tries ${port + 1}.`);
  port += 1;
  listen();
});

/** The address for the other devices of the local network. The room link uses it when the host plays on `localhost`. */
function lanSite(): string | undefined {
  const address = server.address();
  return values.lan && typeof address === "object" && address ? `https://${localName()}:${address.port}` : undefined;
}

attachGame(server, lanSite);

const listen = () => void server.listen(port, values.lan ? "0.0.0.0" : "localhost");
server.on("listening", () => {
  const address = server.address();
  const openPort = typeof address === "object" && address ? address.port : port;
  console.log(`Game server: https://localhost:${openPort}`);
  if (!values.lan) return;
  console.log("Open one of these addresses on another device:");
  for (const host of [localName(), ...lanAddresses()]) console.log(`  https://${host}:${openPort}`);
});
listen();
