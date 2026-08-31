// @bun
// node_modules/@oh-my-tool/sdk/src/index.ts
function defineExtension(ext) {
  return ext;
}

class ToolError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// src/readonly.ts
var FORBIDDEN = /(?:^|[^a-z_])(insert|update|delete|drop|alter|create|truncate|rename|grant|revoke|replace|call|set|commit|rollback|load\s+data|lock\s+tables|unlock\s+tables|create\s+database|drop\s+database)(?:[^a-z_]|$)/i;
function stripLiteralsAndComments(sql) {
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      while (i < n && sql[i] !== `
`)
        i++;
      continue;
    }
    if (ch === "#") {
      while (i < n && sql[i] !== `
`)
        i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(sql[i] === "*" && sql[i + 1] === "/"))
        i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < n) {
        if (sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}
function countStatements(sql) {
  return stripLiteralsAndComments(sql).split(";").map((p) => p.trim()).filter((p) => p.length > 0).length;
}
function assertReadOnly(sql) {
  if (typeof sql !== "string" || sql.trim().length === 0) {
    throw new ToolError("READ_ONLY_VIOLATION", "sql must be a non-empty string");
  }
  if (countStatements(sql) > 1) {
    throw new ToolError("READ_ONLY_VIOLATION", "only a single read-only statement is allowed");
  }
  const cleaned = stripLiteralsAndComments(sql);
  if (!/^(select|with|show|explain|describe|desc)\b/i.test(cleaned.trim()) || FORBIDDEN.test(cleaned) || /\/\*[!+]/.test(sql) || /\bfor\s+update\b|\block\s+in\s+share\s+mode\b|\binto\s+(out|dump)file\b|\bload_file\s*\(/i.test(cleaned)) {
    throw new ToolError("READ_ONLY_VIOLATION", "sql is not read-only");
  }
}

// src/client.ts
var factory = bunClientFactory;
function getClientFactory() {
  return factory;
}
function toQueryResult(rawRows) {
  const first = rawRows[0];
  if (!isRecord(first)) {
    return { rows: rawRows.map((row) => Array.isArray(row) ? row : [row]), columns: [] };
  }
  const columns = Object.keys(first);
  const rows = rawRows.map((row) => {
    const record = isRecord(row) ? row : {};
    return columns.map((column) => record[column] ?? null);
  });
  return { rows, columns };
}
async function bunClientFactory(config, password) {
  const db = new Bun.SQL({
    adapter: "mysql",
    hostname: config.host,
    port: config.port,
    database: config.database,
    username: config.username,
    password,
    max: 2,
    connectionTimeout: Math.max(1, (config.timeoutMs ?? 5000) / 1000),
    tls: config.tls ? true : undefined
  });
  return {
    async query(sql, params, options = {}) {
      const boundedSql = buildBoundedSql(sql, options.maxRows);
      const rawRows = await db.unsafe(boundedSql, ...params);
      return toQueryResult(rawRows);
    },
    async close() {
      await db.close();
    }
  };
}
function buildBoundedSql(sql, maxRows) {
  if (maxRows === undefined || maxRows < 1)
    return sql;
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(trimmed) || /\blimit\b/i.test(trimmed))
    return sql;
  return `${trimmed} LIMIT ${Math.trunc(maxRows) + 1}`;
}
function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// src/execute.ts
async function executeReadOnly(ctx, sql, params = [], options = {}) {
  const config = ctx.config;
  const settings = config.settings ?? {};
  const secretName = config.secrets?.password ?? "";
  const password = secretName ? await ctx.secrets.get(secretName) : undefined;
  if (!password) {
    throw new ToolError("SECRET_MISSING", "configured MySQL secret is missing");
  }
  const client = await getClientFactory()({ ...settings, timeoutMs: options.timeoutMs ?? 5000 }, password);
  const timeoutMs = options.timeoutMs ?? 5000;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ToolError("TIMEOUT", `mysql query timeout after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    return await Promise.race([client.query(sql, params, options), timeout]);
  } finally {
    if (timer)
      clearTimeout(timer);
    await client.close();
  }
}

// src/query.ts
async function query(ctx, input) {
  assertReadOnly(input.sql);
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const { rows, columns } = await executeReadOnly(ctx, input.sql, input.params ?? [], { maxRows, timeoutMs });
  const truncated = rows.length > maxRows;
  return {
    data: { rows: rows.slice(0, maxRows), columns, truncated },
    meta: { returnedRows: Math.min(rows.length, maxRows), connection: input.connection, maxRows, timeoutMs }
  };
}

// src/schema.ts
async function schema(ctx, input) {
  const sql = input.table ? `SHOW COLUMNS FROM ${quoteIdent(input.table)}` : "SHOW TABLES";
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const result = await executeReadOnly(ctx, sql, [], { maxRows, timeoutMs });
  const rows = result.rows.slice(0, maxRows);
  return {
    data: { rows, columns: result.columns, truncated: result.rows.length > maxRows },
    meta: { connection: input.connection, table: input.table, returnedRows: rows.length, maxRows, timeoutMs }
  };
}
function quoteIdent(name) {
  if (name.trim().length === 0 || name.includes("\x00"))
    throw new ToolError("INVALID_INPUT", "table must be a non-empty identifier");
  return `\`${name.replace(/`/g, "``")}\``;
}

// src/explain.ts
async function explain(ctx, input) {
  assertReadOnly(input.sql);
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const result = await executeReadOnly(ctx, `EXPLAIN ${input.sql}`, [], { maxRows, timeoutMs });
  const rows = result.rows.slice(0, maxRows);
  return {
    data: { rows, columns: result.columns, truncated: result.rows.length > maxRows },
    meta: { connection: input.connection, returnedRows: rows.length, maxRows, timeoutMs }
  };
}

// src/instances.ts
async function instances(ctx, _input) {
  const connections = ctx.config.connections ?? {};
  const listed = Object.entries(connections).sort(([a], [b]) => a.localeCompare(b)).map(([name, config]) => ({
    name,
    ...config.environment === undefined ? {} : { environment: String(config.environment) },
    settings: config.settings && typeof config.settings === "object" && !Array.isArray(config.settings) ? config.settings : {},
    secretsConfigured: config.secretsConfigured && typeof config.secretsConfigured === "object" && !Array.isArray(config.secretsConfigured) ? config.secretsConfigured : {}
  }));
  return { data: { instances: listed, count: listed.length }, meta: { extension: "mysql" } };
}

// src/ping.ts
async function ping(ctx, input) {
  const timeoutMs = input.timeoutMs ?? 5000;
  await executeReadOnly(ctx, "SELECT 1", [], { maxRows: 1, timeoutMs });
  return { data: { pong: true }, meta: { connection: input.connection, timeoutMs } };
}

// src/index.ts
var src_default = defineExtension({
  handlers: {
    "mysql.query": query,
    "mysql.schema": schema,
    "mysql.explain": explain,
    "mysql.instances": instances,
    "mysql.ping": ping
  }
});
export {
  src_default as default
};
