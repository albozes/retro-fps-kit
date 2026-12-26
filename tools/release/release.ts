// Makes the upload folders of the game (`npm run release`):
//   release/public/  the game for the public web host. It has no test levels.
//   release/test/    the same game with all files.
// Each folder is complete: upload its content to a folder of the web host.
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { build } from "vite";
import game from "@game/data/game.json" with { type: "json" };
import site from "@game/data/site.json" with { type: "json" };
import releaseData from "@game/data/view/release.json" with { type: "json" };
import { lastAssetReport } from "../build/assetPlugin.ts";
import { engineFolder, projectFolder } from "../build/gameFolder.ts";

const repoRoot = projectFolder;
const { withheld } = releaseData;
const project = JSON.parse(readFileSync(join(projectFolder, "package.json"), "utf8")) as { name: string; version: string };
const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function filesOf(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => statSync(join(folder, file)).isFile());
}

function fail(message: string): never {
  console.error(`Release failed: ${message}`);
  process.exit(1);
}

async function make(name: "public" | "test"): Promise<void> {
  const outDir = resolve(repoRoot, "release", name);
  // The client code reads this value (packages/client/src/build.ts), and the asset step too.
  process.env["VITE_PUBLIC_BUILD"] = name === "public" ? "1" : "0";
  rmSync(outDir, { recursive: true, force: true });
  await build({
    configFile: resolve(engineFolder, "packages/client/vite.config.ts"),
    build: { outDir, emptyOutDir: true, sourcemap: false },
    logLevel: "error",
  });
  // The asset step of the build (vite.config.ts) leaves its numbers here.
  const report = lastAssetReport();
  if (!report) fail(`${name}: the asset step of the build did not run.`);
  copyFileSync(resolve(import.meta.dirname, "htaccess.txt"), join(outDir, ".htaccess"));
  // The preview of a shared link needs full addresses. Only the public folder gets them.
  if (name === "public" && site.url !== "") {
    if (!/^https:\/\/.+\/$/.test(site.url)) fail(`data/site.json: "${site.url}" must start with https:// and end with a slash.`);
    const page = join(outDir, "index.html");
    // A new picture needs a new file name: chat apps keep the old picture of a known address.
    const sharePicture = site.picture;
    if (!existsSync(join(outDir, sharePicture))) fail(`${name}: the preview picture ${sharePicture} is missing.`);
    const tags = `<meta property="og:url" content="${site.url}" />\n    <meta property="og:image" content="${site.url}${sharePicture}" />\n    <meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />\n    <meta property="og:image:alt" content="${site.alt}" />\n    <meta name="twitter:card"`;
    const text = readFileSync(page, "utf8");
    // The game data that search engines read. The description comes from the page, so the text has one source.
    const description = /<meta name="description" content="([^"]+)"/.exec(text)?.[1];
    if (!description) fail("index.html has no description for the game data.");
    const entry = {
      "@context": "https://schema.org",
      "@type": ["VideoGame", "WebApplication"],
      name: game.title,
      url: site.url,
      image: site.url + sharePicture,
      description,
      genre: site.genre,
      playMode: ["SinglePlayer", "MultiPlayer"],
      gamePlatform: "Web browser",
      applicationCategory: "GameApplication",
      operatingSystem: "Any",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "EUR" },
    };
    // Google takes the name of the site from here, before og:site_name.
    const webSite = { "@context": "https://schema.org", "@type": "WebSite", name: game.title, url: site.url };
    const data = `<script type="application/ld+json">${JSON.stringify([webSite, entry]).replaceAll("<", "\\u003c")}</script>\n  </head>`;
    if (!text.includes('<meta name="twitter:card"')) fail("index.html has no twitter:card tag to put the preview tags before.");
    writeFileSync(page, text.replace('<meta name="twitter:card"', tags).replace("</head>", () => data));
  }

  // Checks of the folder. A fault stops the release.
  const files = filesOf(outDir);
  const bytes = files.reduce((sum, file) => sum + statSync(join(outDir, file)).size, 0);
  if (!existsSync(join(outDir, "index.html"))) fail(`${name}: index.html is missing.`);
  const plain = files.filter((file) => /\.(glb|gltf|mp3|wav|map|ts|blend)$/i.test(file));
  if (plain.length > 0) fail(`${name}: these files must not ship as plain files: ${plain.join(", ")}`);
  const html = readFileSync(join(outDir, "index.html"), "utf8");
  const absolute = [...html.matchAll(/(?:src|href)="(\/[^"/][^"]*)"/g)].map((match) => match[1]);
  if (absolute.length > 0) fail(`${name}: index.html has addresses from the root of the host: ${absolute.join(", ")}`);
  // The age label for youth protection programs. It must be in the root of the domain. A game without one has none of the files.
  const labels = ["age-de.xml", "age.xml", "miracle.xml"];
  if (labels.some((label) => existsSync(join(outDir, label)))) for (const label of labels) if (!existsSync(join(outDir, label))) fail(`${name}: the age label file ${label} is missing.`);
  if (name === "public" && withheld.files.length > 0 && report.withheld.length === 0) fail("public: the build left no file out. Check game/data/view/release.json.");
  if (name === "test" && report.withheld.length > 0) fail("test: the build left files out.");
  // The source of each pack file, for the measuring test. It stays outside the upload folder.
  writeFileSync(resolve(repoRoot, "release", `names-${name}.json`), `${JSON.stringify(report.names, null, 1)}\n`);
  const largest = files.map((file) => ({ file, size: statSync(join(outDir, file)).size })).sort((a, b) => b.size - a.size)[0]!;
  writeFileSync(
    join(outDir, "version.txt"),
    `${project.name} ${project.version} (${name})\nBuilt: ${new Date().toISOString()}\nFiles: ${files.length + 1}\n`,
  );
  console.log(`release/${name}/: ${files.length + 1} files, ${megabytes(bytes)}. Largest file: ${megabytes(largest.size)}.`);
  console.log(`  ${report.packed} pack files: ${megabytes(report.sourceBytes)} of game files became ${megabytes(report.packedBytes)}.`);
  console.log(`  ${report.pictures} UI pictures as WebP: ${megabytes(report.pictureSourceBytes)} became ${megabytes(report.pictureBytes)}.`);
  if (name === "public") console.log(`  Left out (test levels): ${report.withheld.length} files.`);
}

await make("public");
await make("test");
console.log(`\nUpload the content of ${relative(process.cwd(), resolve(repoRoot, "release/public"))}/ to the public folder of the web host.`);
if (site.url === "") console.log("Note: data/site.json has no web address, so a shared link shows no preview picture.");
console.log("The file .htaccess is hidden in the Finder (Cmd+Shift+. shows it). Upload it too.");
