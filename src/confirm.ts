import { createHash, randomBytes } from "node:crypto";
import { link, mkdir, open, readFile, readdir, rename, rmdir, rm, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";


const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

function confirmationDirectory(): string {
  return join(process.env.OH_MY_TOOL_HOME || join(homedir(), ".oh-my-tool"), "confirmations");
}

function canonicalize(value: unknown, seen = new Set<object>()): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new TypeError("Invalid confirmation binding");
    seen.add(value);
    const result = `[${value.map((item) => canonicalize(item, seen)).join(",")}]`;
    seen.delete(value);
    return result;
  }
  if (typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype) {
    if (seen.has(value)) throw new TypeError("Invalid confirmation binding");
    seen.add(value);
    const result = `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalize((value as Record<string, unknown>)[key], seen)}`).join(",")}}`;
    seen.delete(value);
    return result;
  }
  throw new TypeError("Invalid confirmation binding");
}

function bindingHash(binding: unknown): string {
  return createHash("sha256").update(canonicalize(binding)).digest("hex");
}

async function cleanExpiredConfirmations(directory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isFile() && TOKEN_PATTERN.test(entry.name)).map(async ({ name }) => {
    const file = join(directory, name);
    try {
      const record: unknown = JSON.parse(await readFile(file, "utf8"));
      if (typeof record === "object" && record !== null && "hash" in record && "expiresAt" in record &&
          typeof record.hash === "string" && /^[a-f0-9]{64}$/.test(record.hash) &&
          typeof record.expiresAt === "string" && Date.parse(record.expiresAt) <= Date.now()) {
        await unlink(file).catch(() => {});
      }
    } catch {}
  }));
}

export async function createConfirmation(binding: unknown): Promise<{ confirmationToken: string; expiresAt: string }> {
  const hash = bindingHash(binding);
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
  const token = randomBytes(32).toString("hex");
  const directory = confirmationDirectory();
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await cleanExpiredConfirmations(directory);
  const file = join(directory, token);
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify({ hash, expiresAt }), "utf8");
  } catch (error) {
    await handle.close();
    await unlink(file).catch(() => {});
    throw error;
  }
  await handle.close();
  return { confirmationToken: token, expiresAt };
}

export async function consumeConfirmation(token: string, binding: unknown): Promise<boolean> {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return false;
  const dir = confirmationDirectory();
  const file = join(dir, token);
  const claimDir = join(dir, `.${token}.${randomBytes(16).toString("hex")}.claim`);
  let claimed = false;
  let claimFile: string | undefined;
  try {
    await mkdir(claimDir, { mode: 0o700 });
    claimed = true;
    claimFile = join(claimDir, token);
    await rename(file, claimFile);
    const stored: unknown = JSON.parse(await readFile(claimFile, "utf8"));
    if (typeof stored !== "object" || stored === null || !("hash" in stored) || !("expiresAt" in stored)) return false;
    const record = stored;
    if (typeof record.hash !== "string" || !/^[a-f0-9]{64}$/.test(record.hash) ||
        typeof record.expiresAt !== "string" || !Number.isFinite(Date.parse(record.expiresAt)) ||
        Date.parse(record.expiresAt) <= Date.now()) return false;
    if (record.hash !== bindingHash(binding)) {
      await link(claimFile, file).catch(() => {});
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    if (claimFile) await rm(claimFile, { force: true }).catch(() => {});
    if (claimed) await rmdir(claimDir).catch(() => {});
  }
}


