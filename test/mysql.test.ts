import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { readFileSync } from "node:fs";
import type { ToolContext } from "@oh-my-tool/sdk";
import { ToolError } from "@oh-my-tool/sdk";
import { query } from "../src/query";
import { schema } from "../src/schema";
import { buildBoundedSql, setClientFactory, type SqlClient } from "../src/client";
import { assertReadOnly } from "../src/readonly";
import extension from "../src/index";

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
      settings: { host: "h", port: 3306, database: "iot", username: "u", tls: true },
      secrets: { password: "mysql:iot-test" },
    },
    secrets: secretStore,
  };
}

describe("assertReadOnly", () => {
  test("allows SELECT", () => expect(() => assertReadOnly("SELECT 1")).not.toThrow());
  test("rejects DELETE", () => expect(() => assertReadOnly("DELETE FROM t")).toThrow(ToolError));
  test("rejects multiple statements", () => expect(() => assertReadOnly("SELECT 1; DROP TABLE t")).toThrow(ToolError));
  test("rejects executable and optimizer comments", () => {
    expect(() => assertReadOnly("SELECT /*!50000 INTO OUTFILE '/tmp/x' */ 1")).toThrow(ToolError);
    expect(() => assertReadOnly("SELECT /*+ SET_VAR(max_execution_time=1) */ 1")).toThrow(ToolError);
  });
});

describe("query result conversion", () => {
  test("derives column names and row arrays from Bun object rows", async () => {
    const clientModule = await import("../src/client") as typeof import("../src/client") & {
      toQueryResult?: (rows: unknown[]) => { rows: unknown[][]; columns: string[] };
    };
    expect(typeof clientModule.toQueryResult).toBe("function");
    if (typeof clientModule.toQueryResult !== "function") return;

    expect(clientModule.toQueryResult([
      { id: 1, name: "Alice", age: 18 },
      { id: 2, name: "Bob", age: 20 },
    ])).toEqual({
      columns: ["id", "name", "age"],
      rows: [[1, "Alice", 18], [2, "Bob", 20]],
    });
  });
});

describe("query bounds", () => {
  test("adds a server-side probe row to an unbounded SELECT", () => {
    expect(buildBoundedSql("SELECT id FROM device", 100)).toBe("SELECT id FROM device LIMIT 101");
    expect(buildBoundedSql("SELECT id FROM device LIMIT 5", 100)).toBe("SELECT id FROM device LIMIT 5");
    expect(buildBoundedSql("SHOW TABLES", 100)).toBe("SHOW TABLES");
  });
});

describe("bundled client", () => {
  test("executes the bounded SQL helper through the bundled query path", async () => {
    const bundle = readFileSync(new URL("../dist/index.js", import.meta.url), "utf8");
    expect(bundle).toContain("function buildBoundedSql");
    expect(bundle).not.toContain("addSelectLimit");

    const originalSql = (Bun as any).SQL;
    let seenSql = "";
    let seenParams: unknown;
    class FakeSql {
      constructor(_options: unknown) {}

      async unsafe(sql: string, params: unknown) {
        seenSql = sql;
        seenParams = params;
        return [{ id: 1 }, { id: 2 }, { id: 3 }];
      }

      async close() {}
    }

    (Bun as any).SQL = FakeSql;
    try {
      const bundled = await import(`../dist/index.js?regression=${Date.now()}`) as any;
      const handler = bundled.default.handlers["mysql.query"];
      const result = await handler({
        toolName: "mysql.query",
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
        config: {
          settings: { host: "h", port: 3306, database: "db", username: "u", tls: false },
          secrets: { password: "mysql:test" },
        },
        secrets: { get: async () => "pw" },
      }, { connection: "test", sql: "SELECT id FROM device WHERE id = ?", params: [42], maxRows: 2 });

      expect(seenSql).toBe("SELECT id FROM device WHERE id = ? LIMIT 3");
      expect(seenParams).toEqual([42]);
      expect(result.data).toEqual({
        rows: [[1], [2]],
        columns: ["id"],
        truncated: true,
      });
    } finally {
      (Bun as any).SQL = originalSql;
    }
  });
});

describe("mysql.query", () => {
  let closed = false;
  let seen: { sql: string; params: unknown[]; password: string; options?: unknown } | undefined;

  beforeEach(() => {
    closed = false;
    seen = undefined;
    setClientFactory(async (config, password): Promise<SqlClient> => {
      seen = { sql: "", params: [], password };
      return {
        async query(sql: string, params: unknown[], options?: unknown) {
          seen!.sql = sql;
          seen!.params = params;
          seen!.options = options;
          return { rows: [[1, "online"]], columns: ["id", "status"] };
        },
        async execute() {
          return {};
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
    expect(res.data).toEqual({ rows: [[1, "online"]], columns: ["id", "status"], truncated: false });
    expect(res.meta).toMatchObject({ returnedRows: 1, connection: "iot-test" });
  });

  test("passes params and the secret-derived password to the client", async () => {
    await query(ctx(), { connection: "iot-test", sql: "SELECT id FROM device WHERE id = ?", params: [5] });
    expect(seen!.params).toEqual([5]);
    expect(seen!.password).toBe("pw123");
  });

  test("passes and enforces query row limits", async () => {
    const clientRows = [[1], [2], [3]];
    seen = { sql: "", params: [], password: "" };
    setClientFactory(async () => ({
      async query(_sql: string, _params: unknown[], options?: unknown) {
        seen!.options = options;
        return { rows: clientRows, columns: ["id"] };
      },
      async close() { closed = true; },
    }));
    const res = await query(ctx(), { connection: "iot-test", sql: "SELECT id FROM device", maxRows: 2, timeoutMs: 1234 });
    expect(res.data).toEqual({ rows: [[1], [2]], columns: ["id"], truncated: true });
    expect(seen!.options).toEqual({ maxRows: 2, timeoutMs: 1234 });
  });

  test("closes the client and returns TIMEOUT when a query exceeds its deadline", async () => {
    setClientFactory(async () => ({
      async query() { return await new Promise<never>(() => {}); },
      async close() { closed = true; },
    }));
    await expect(query(ctx(), { connection: "iot-test", sql: "SELECT 1", timeoutMs: 5 })).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(closed).toBe(true);
  });

  test("escapes backticks in schema table identifiers", async () => {
    await schema(ctx(), { connection: "iot-test", table: "users` WHERE 1=1" });
    expect(seen!.sql).toBe("SHOW COLUMNS FROM `users`` WHERE 1=1`");
  });

  test("closes the client", async () => {
    await query(ctx(), { connection: "iot-test", sql: "SELECT 1" });
    expect(closed).toBe(true);
  });

  test("rejects non read-only SQL", async () => {
    await expect(query(ctx(), { connection: "iot-test", sql: "DROP TABLE device" })).rejects.toThrow(ToolError);
    expect(closed).toBe(false);
  });

  test("rejects unsafe statement heads", async () => {
    for (const sql of ["USE app", "ANALYZE TABLE device", "SELECT * FROM device FOR UPDATE", "SELECT * INTO OUTFILE '/tmp/x' FROM device", "WITH x AS (SELECT 1) DELETE FROM device"]) {
      await expect(query(ctx(), { connection: "iot-test", sql })).rejects.toThrow(ToolError);
    }
  });

  test("throws SECRET_MISSING when no secret is configured", async () => {
    const c = ctx();
    c.config = { ...(c.config as any), secrets: { password: "mysql:nope" } };
    await expect(query(c, { connection: "iot-test", sql: "SELECT 1" })).rejects.toMatchObject({ code: "SECRET_MISSING", message: "configured MySQL secret is missing" });
    await expect(query(c, { connection: "iot-test", sql: "SELECT 1" })).rejects.not.toThrow("mysql:nope");
  });

  test("does not return the password in the result", async () => {
    const res = await query(ctx(), { connection: "iot-test", sql: "SELECT 1" });
    expect(JSON.stringify(res)).not.toContain("pw123");
  });

  test("rejects non-query read statements", async () => {
    for (const sql of ["USE app", "ANALYZE TABLE device", "WITH x AS (SELECT 1) DELETE FROM device"]) {
      await expect(query(ctx(), { connection: "iot-test", sql })).rejects.toThrow(ToolError);
    }
  });
});

describe("mysql.instances", () => {
  test("lists configured instances without exposing secret names", async () => {
    const handler = extension.handlers["mysql.instances"];
    expect(typeof handler).toBe("function");
    if (typeof handler !== "function") return;

    const res = await handler({
      toolName: "mysql.instances",
      logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      config: {
        connections: {
          prod: { environment: "prod", settings: { host: "mysql.prod", port: 3306, database: "app", username: "app", tls: true }, secretsConfigured: { password: true } },
          dev: { environment: "dev", settings: { host: "mysql.dev", port: 3306, database: "app_dev", username: "root", tls: false }, secretsConfigured: {} },
        },
      },
      secrets: secretStore,
    }, {});

    expect(res.data).toEqual({
      instances: [
        { name: "dev", environment: "dev", settings: { host: "mysql.dev", port: 3306, database: "app_dev", username: "root", tls: false }, secretsConfigured: {} },
        { name: "prod", environment: "prod", settings: { host: "mysql.prod", port: 3306, database: "app", username: "app", tls: true }, secretsConfigured: { password: true } },
      ],
      count: 2,
    });
    expect(JSON.stringify(res)).not.toContain("mysql:prod");
  });
});
