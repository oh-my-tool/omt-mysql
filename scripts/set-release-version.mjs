import { readFile, writeFile } from "node:fs/promises";

const version = process.argv[2];
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

if (!version || !semver.test(version)) {
  throw new Error("Usage: npm run version:release -- <semver>");
}

const packagePath = new URL("../package.json", import.meta.url);
const manifestPath = new URL("../omt.manifest.json", import.meta.url);
const packageJson = JSON.parse(await readFile(packagePath, "utf8"));
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));

packageJson.version = version;
manifest.version = version;

await writeFile(packagePath, `${JSON.stringify(packageJson, null, 2)}\n`);
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
