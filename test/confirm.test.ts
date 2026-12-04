import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfirmation, consumeConfirmation } from "../src/confirm";

let home: string;
let priorHome: string | undefined;

beforeEach(async () => {
  priorHome = process.env.OH_MY_TOOL_HOME;
  home = await mkdtemp(join(tmpdir(), "omt-confirm-"));
  process.env.OH_MY_TOOL_HOME = home;
});

afterEach(async () => {
  if (priorHome === undefined) delete process.env.OH_MY_TOOL_HOME;
  else process.env.OH_MY_TOOL_HOME = priorHome;
  await rm(home, { recursive: true, force: true });
});

describe("confirmation tokens", () => {

  test("creates a private record and consumes only for its matching binding", async () => {
    const binding = { connection: "db-secret", sql: "DELETE FROM secret_table", params: ["password"] };
    const { confirmationToken, expiresAt } = await createConfirmation(binding);
    expect(confirmationToken).toMatch(/^[a-f0-9]{64}$/);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    const dir = join(home, "confirmations");
    const entries = await readdir(dir);
    expect(entries).toEqual([confirmationToken]);
    const path = join(dir, confirmationToken);
    const record = await readFile(path, "utf8");
    expect(Object.keys(JSON.parse(record)).sort()).toEqual(["expiresAt", "hash"]);
    expect(record).not.toContain("db-secret");
    expect(record).not.toContain("DELETE FROM secret_table");
    expect(record).not.toContain("password");
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await consumeConfirmation(confirmationToken, { ...binding, connection: "another-db" })).toBe(false);
    expect((await readdir(dir)).filter((name) => name.endsWith(".claim"))).toEqual([]);
    expect(await consumeConfirmation(confirmationToken, binding)).toBe(true);
    expect((await readdir(dir)).filter((name) => name.endsWith(".claim"))).toEqual([]);
  });

  test("consumes once and rejects replay and concurrent consumption", async () => {
    const binding = { connection: "db", sql: "UPDATE t SET x = ?" };
    const confirmation = await createConfirmation(binding);
    expect(await consumeConfirmation(confirmation.confirmationToken, binding)).toBe(true);
    expect((await readdir(join(home, "confirmations"))).filter((name) => name.endsWith(".claim"))).toEqual([]);
    expect(await consumeConfirmation(confirmation.confirmationToken, binding)).toBe(false);

    const concurrent = await createConfirmation(binding);
    const results = await Promise.all(Array.from({ length: 12 }, () => consumeConfirmation(concurrent.confirmationToken, binding)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await readdir(join(home, "confirmations"))).filter((name) => name.endsWith(".claim"))).toEqual([]);
  });

  test("rejects expired records and cleans only expired confirmation files", async () => {
    const stale = await createConfirmation({ sql: "old" });
    const live = await createConfirmation({ sql: "current" });
    const directory = join(home, "confirmations");
    const stalePath = join(directory, stale.confirmationToken);
    await writeFile(stalePath, JSON.stringify({ hash: "0".repeat(64), expiresAt: new Date(0).toISOString() }));
    await expect(consumeConfirmation(stale.confirmationToken, { sql: "old" })).resolves.toBe(false);
    expect((await readdir(directory)).filter((name) => name.endsWith(".claim"))).toEqual([]);
    await writeFile(stalePath, JSON.stringify({ hash: "0".repeat(64), expiresAt: new Date(0).toISOString() }));
    const foreignPath = join(directory, "not-a-confirmation");
    await writeFile(foreignPath, "preserve");
    await createConfirmation({ sql: "next" });
    const remaining = await readdir(directory);
    expect(remaining).toContain(live.confirmationToken);
    expect(remaining).toContain(foreignPath.split(/[\\/]/).at(-1));
    expect(remaining).not.toContain(stale.confirmationToken);
  });

  test("rejects malformed tokens without touching adjacent data", async () => {
    const adjacent = join(home, "sentinel");
    await writeFile(adjacent, "preserve");
    for (const token of ["../sentinel", "a".repeat(63), "A".repeat(64), ""]) {
      expect(await consumeConfirmation(token, {})).toBe(false);
    }
    expect(await readFile(adjacent, "utf8")).toBe("preserve");
  });

  test("a separate process can consume the persisted token", async () => {
    const binding = { connection: "cross-process", sql: "DROP TABLE transient" };
    const { confirmationToken } = await createConfirmation(binding);
    const moduleUrl = new URL("../src/confirm.ts", import.meta.url).href;
    const script = `const { consumeConfirmation } = await import(${JSON.stringify(moduleUrl)}); console.log(await consumeConfirmation(${JSON.stringify(confirmationToken)}, ${JSON.stringify(binding)}));`;
    const child = Bun.spawn([process.execPath, "-e", script], {
      env: { ...process.env, OH_MY_TOOL_HOME: home },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await child.exited).toBe(0);
    expect(await new Response(child.stdout).text()).toBe("true\n");
    expect(await readdir(join(home, "confirmations"))).toEqual([]);
  });

});
