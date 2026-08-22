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
  if (FORBIDDEN.test(cleaned)) {
    throw new ToolError("READ_ONLY_VIOLATION", "sql is not read-only");
  }
}

// src/client.ts
var factory = bunClientFactory;
function getClientFactory() {
  return factory;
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
    connectionTimeout: 5,
    tls: config.tls ? true : undefined
  });
  return {
    async query(sql, params) {
      const values = await db.unsafe(sql, ...params).values();
      return { rows: values, columns: [] };
    },
    async close() {
      await db.close();
    }
  };
}

// src/execute.ts
async function executeReadOnly(ctx, sql, params = []) {
  const conn = ctx.config;
  const secretName = String(conn.secret ?? "");
  const password = await ctx.secrets.get(secretName);
  if (!password) {
    throw new ToolError("SECRET_MISSING", `no secret found for '${secretName}'`);
  }
  const client = await getClientFactory()(conn, password);
  try {
    return await client.query(sql, params);
  } finally {
    await client.close();
  }
}

// src/query.ts
async function query(ctx, input) {
  assertReadOnly(input.sql);
  const { rows, columns } = await executeReadOnly(ctx, input.sql, input.params ?? []);
  return {
    data: { rows, columns },
    meta: { returnedRows: rows.length, connection: input.connection }
  };
}

// src/schema.ts
async function schema(ctx, input) {
  const sql = input.table ? `SHOW COLUMNS FROM ${quoteIdent(input.table)}` : "SHOW TABLES";
  const { rows, columns } = await executeReadOnly(ctx, sql);
  return {
    data: { rows, columns },
    meta: { connection: input.connection, table: input.table }
  };
}
function quoteIdent(name) {
  return name.includes("`") ? name : `\`${name}\``;
}

// src/explain.ts
async function explain(ctx, input) {
  assertReadOnly(input.sql);
  const { rows, columns } = await executeReadOnly(ctx, `EXPLAIN ${input.sql}`);
  return {
    data: { rows, columns },
    meta: { connection: input.connection }
  };
}

// src/index.ts
var src_default = defineExtension({
  handlers: {
    "mysql.query": query,
    "mysql.schema": schema,
    "mysql.explain": explain
  }
});
export {
  src_default as default
};
