import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolContext } from "@oh-my-tool/sdk";
import { getClientFactory, setClientFactory } from "../src/client";
import { execute } from "../src/write";

const originalFactory = getClientFactory();
let previousHome: string | undefined;
let testHome: string;
beforeEach(() => {
  previousHome = process.env.OH_MY_TOOL_HOME;
  testHome = mkdtempSync(join(tmpdir(), "omt-mysql-write-"));
  process.env.OH_MY_TOOL_HOME = testHome;
});
afterEach(() => {
  setClientFactory(originalFactory);
  rmSync(testHome, { recursive: true, force: true });
  if (previousHome === undefined) delete process.env.OH_MY_TOOL_HOME;
  else process.env.OH_MY_TOOL_HOME = previousHome;
});

function context(settings: Record<string, unknown> = {}, environment = "test"): ToolContext {
  return {
    toolName: "mysql.execute",
    logger: { debug() {}, info() {}, warn() {}, error() {} },
    config: { environment, settings, secrets: { password: "mysql:test" } },
    secrets: { async get() { return "pw"; }, async set() {}, async delete() {} },
  };
}

describe("mysql.execute", () => {
  test("rejects writes by default and on production even when enabled", async () => {
    const input = { connection: "test", sql: "INSERT INTO items (id) VALUES (?)", params: [42] };
    await expect(execute(context(), input)).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
    await expect(execute(context({ allowWrites: true }, "prod"), input)).rejects.toMatchObject({ code: "POLICY_VIOLATION" });
  });

  test("passes SQL and parameters to the client and returns metadata", async () => {
    let seen: unknown;
    let closed = false;
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute(sql, params) { seen = [sql, params]; return { affectedRows: 1, lastInsertRowid: 42n }; },
      async close() { closed = true; },
    }));
    const input = { connection: "test", sql: "INSERT INTO items (id) VALUES (?)", params: [42] };
    const result = await execute(context({ allowWrites: true }), input);
    expect(seen).toEqual([input.sql, [42]]);
    expect(result.data).toEqual({ affectedRows: 1, lastInsertRowid: "42" });
    expect(closed).toBe(true);
  });

  test("requires confirmation before a dangerous write, then executes once with its token", async () => {
    const executions: unknown[][] = [];
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute(sql, params) { executions.push([sql, params]); return { affectedRows: 1 }; },
      async close() {},
    }));
    const input = { connection: "test", sql: "DELETE FROM items WHERE id = ?", params: [42], timeoutMs: 1234 };
    const first = await execute(context({ allowWrites: true }), input);
    expect(first.data).toMatchObject({
      status: "confirmation_required",
      connection: "test",
      environment: "test",
      sql: input.sql,
      params: [42],
      risk: "dangerous",
    });
    expect(first.data.confirmationToken).toEqual(expect.any(String));
    expect(Date.parse(first.data.expiresAt as string)).toBeGreaterThan(Date.now());
    expect(executions).toEqual([]);

    const result = await execute(context({ allowWrites: true }), { ...input, confirmationToken: first.data.confirmationToken as string });
    expect(result.data).toEqual({ affectedRows: 1 });
    expect(executions).toEqual([[input.sql, [42]]]);
  });

  test("rejects a changed request and a replayed token without executing", async () => {
    let called = false;
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute() { called = true; return { affectedRows: 1 }; },
      async close() {},
    }));
    const input = { connection: "test", sql: "DELETE FROM items WHERE id = ?", params: [42], timeoutMs: 1234 };
    const changedSecret = context({ allowWrites: true });
    changedSecret.config.secrets = { password: "mysql:other" };
    const mutations = [
      [context({ allowWrites: true }), { ...input, sql: "DELETE FROM items WHERE id = 43" }],
      [context({ allowWrites: true }), { ...input, params: [43] }],
      [context({ allowWrites: true }), { ...input, connection: "other" }],
      [context({ allowWrites: true, host: "other" }), input],
      [context({ allowWrites: true }, "local"), input],
      [changedSecret, input],
      [context({ allowWrites: true }), { ...input, timeoutMs: 1235 }],
    ] as const;
    for (const [changedContext, changedInput] of mutations) {
      const first = await execute(context({ allowWrites: true }), input);
      await expect(execute(changedContext, { ...changedInput, confirmationToken: first.data.confirmationToken as string })).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    }
    expect(called).toBe(false);

    const first = await execute(context({ allowWrites: true }), input);
    const token = first.data.confirmationToken as string;
    await execute(context({ allowWrites: true }), { ...input, confirmationToken: token });
    await expect(execute(context({ allowWrites: true }), { ...input, confirmationToken: token })).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
    expect(called).toBe(true);
  });

  test("allows an explicitly configured dangerous write without confirmation", async () => {
    let called = false;
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute() { called = true; return { affectedRows: 1 }; },
      async close() {},
    }));
    const result = await execute(context({ allowWrites: true, skipDangerousConfirmation: true }), { connection: "test", sql: "DELETE FROM items WHERE id = ?", params: [42] });
    expect(result.data).toEqual({ affectedRows: 1 });
    expect(called).toBe(true);
  });

  test("reports an uncertain outcome on execution failure", async () => {
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute() { throw new Error("connection reset"); },
      async close() {},
    }));
    await expect(execute(context({ allowWrites: true }), { connection: "test", sql: "INSERT INTO items (id) VALUES (?)", params: [42] })).rejects.toMatchObject({ code: "WRITE_OUTCOME_UNKNOWN" });
  });

  test("reports an uncertain outcome on timeout and closes the client", async () => {
    let closed = false;
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute() { return await Promise.withResolvers<never>().promise; },
      async close() { closed = true; },
    }));
    await expect(execute(context({ allowWrites: true }), { connection: "test", sql: "INSERT INTO items (id) VALUES (?)", params: [42], timeoutMs: 1 })).rejects.toMatchObject({ code: "WRITE_OUTCOME_UNKNOWN" });
    expect(closed).toBe(true);
  });
});
