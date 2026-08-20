import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import type { ToolContext } from "@oh-my-tool/sdk";
import { ToolError } from "@oh-my-tool/sdk";
import { query } from "../src/query";
import { setClientFactory, type SqlClient } from "../src/client";
import { assertReadOnly } from "../src/readonly";

const secretStore = {
  get: async (n: string) => (n === "mysql:iot-test" ? "pw123" : undefined),
  set: async () => {},
  delete: async () => {},
};

function ctx(): ToolContext {
  return {
    toolName: "mysql.query",
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    config: {
      environment: "test",
      host: "h",
      port: 3306,
      database: "iot",
      username: "u",
      secret: "mysql:iot-test",
      tls: true,
    },
    secrets: secretStore,
  };
}

describe("assertReadOnly", () => {
  test("allows SELECT", () => expect(() => assertReadOnly("SELECT 1")).not.toThrow());
  test("rejects DELETE", () => expect(() => assertReadOnly("DELETE FROM t")).toThrow(ToolError));
  test("rejects multiple statements", () => expect(() => assertReadOnly("SELECT 1; DROP TABLE t")).toThrow(ToolError));
});

describe("mysql.query", () => {
  let closed = false;
  let seen: { sql: string; params: unknown[]; password: string } | undefined;

  beforeEach(() => {
    closed = false;
    seen = undefined;
    setClientFactory(async (config, password): Promise<SqlClient> => {
      seen = { sql: "", params: [], password };
      return {
        async query(sql: string, params: unknown[]) {
          seen!.sql = sql;
          seen!.params = params;
          return { rows: [[1, "online"]], columns: ["id", "status"] };
        },
        async close() {
          closed = true;
        },
      };
    });
  });

  afterEach(() => {
    setClientFactory(undefined as never);
  });

  test("returns structured rows and columns", async () => {
    const res = await query(ctx(), { connection: "iot-test", sql: "SELECT id FROM device", params: [1] });
    expect(res.data).toEqual({ rows: [[1, "online"]], columns: ["id", "status"] });
    expect(res.meta).toMatchObject({ returnedRows: 1, connection: "iot-test" });
  });

  test("passes params and the secret-derived password to the client", async () => {
    await query(ctx(), { connection: "iot-test", sql: "SELECT id FROM device WHERE id = ?", params: [5] });
    expect(seen!.params).toEqual([5]);
    expect(seen!.password).toBe("pw123");
  });

  test("closes the client", async () => {
    await query(ctx(), { connection: "iot-test", sql: "SELECT 1" });
    expect(closed).toBe(true);
  });

  test("rejects non read-only SQL", async () => {
    await expect(query(ctx(), { connection: "iot-test", sql: "DROP TABLE device" })).rejects.toThrow(ToolError);
    expect(closed).toBe(false);
  });

  test("throws SECRET_MISSING when no secret is configured", async () => {
    const c = ctx();
    c.config = { ...(c.config as any), secret: "mysql:nope" };
    await expect(query(c, { connection: "iot-test", sql: "SELECT 1" })).rejects.toMatchObject({ code: "SECRET_MISSING" });
  });

  test("does not return the password in the result", async () => {
    const res = await query(ctx(), { connection: "iot-test", sql: "SELECT 1" });
    expect(JSON.stringify(res)).not.toContain("pw123");
  });
});
