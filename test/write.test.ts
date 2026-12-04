import { afterEach, describe, expect, test } from "bun:test";
import type { ToolContext } from "@oh-my-tool/sdk";
import { getClientFactory, setClientFactory } from "../src/client";
import { execute } from "../src/write";

const originalFactory = getClientFactory();
afterEach(() => setClientFactory(originalFactory));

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

  test("allows an explicitly configured dangerous write without a prompt", async () => {
    let called = false;
    setClientFactory(async () => ({
      async query() { return { rows: [], columns: [] }; },
      async execute() { called = true; return { affectedRows: 1 }; },
      async close() {},
    }));
    await execute(context({ allowWrites: true, skipDangerousConfirmation: true }), { connection: "test", sql: "DELETE FROM items WHERE id = ?", params: [42] });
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
