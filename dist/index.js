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
      const rawRows = await db.unsafe(boundedSql, params);
      return toQueryResult(rawRows);
    },
    async execute(sql, params) {
      const result = await db.unsafe(sql, params);
      return {
        affectedRows: result.affectedRows,
        lastInsertRowid: result.lastInsertRowid
      };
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

// src/write-sql.ts
function reject(message) {
  throw new ToolError("WRITE_SQL_UNSUPPORTED", message);
}
function tokenize(sql) {
  if (typeof sql !== "string" || !sql.trim())
    reject("sql must be a non-empty string");
  const tokens = [];
  let i = 0;
  let ended = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === ";") {
      if (tokens.length === 0 || ended)
        reject("only one SQL statement is allowed");
      ended = true;
      i++;
      continue;
    }
    if (ch === "#" || ch === "-" && sql[i + 1] === "-" && /\s/.test(sql[i + 2] ?? " ")) {
      while (i < sql.length && sql[i] !== `
` && sql[i] !== "\r")
        i++;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      if (sql[i + 2] === "!" || sql[i + 2] === "+")
        reject("executable SQL comments are not supported");
      const close = sql.indexOf("*/", i + 2);
      if (close < 0)
        reject("unterminated SQL comment");
      i = close + 2;
      continue;
    }
    if (ended)
      reject("only one SQL statement is allowed");
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      let value = "";
      i++;
      let closed = false;
      while (i < sql.length) {
        const current = sql[i++];
        if (current === "\\")
          reject("backslash escapes are not supported");
        else if (current === quote) {
          if (sql[i] === quote) {
            value += quote;
            i++;
          } else {
            closed = true;
            break;
          }
        } else
          value += current;
      }
      if (!closed)
        reject("unterminated quoted value");
      tokens.push({ value: quote === "`" ? value.toUpperCase() : "", kind: quote === "`" ? "identifier" : "literal" });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i++;
      while (i < sql.length && /[A-Za-z0-9_$]/.test(sql[i]))
        i++;
      tokens.push({ value: sql.slice(start, i).toUpperCase(), kind: "word" });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      i++;
      while (i < sql.length && /[A-Za-z0-9_.]/.test(sql[i]))
        i++;
      tokens.push({ value: "", kind: "literal" });
      continue;
    }
    tokens.push({ value: ch, kind: "symbol" });
    i++;
  }
  if (!tokens.length)
    reject("sql must contain one supported statement");
  return tokens;
}
function isName(token) {
  return token?.kind === "word" || token?.kind === "identifier";
}
function balanced(tokens, start) {
  if (tokens[start]?.value !== "(")
    reject("expected parenthesized SQL expression");
  let depth = 0;
  for (let i = start;i < tokens.length; i++) {
    if (tokens[i].value === "(")
      depth++;
    if (tokens[i].value === ")" && --depth === 0)
      return i;
  }
  reject("unbalanced SQL parentheses");
}
function safeInsert(tokens) {
  let i = 1;
  while (["LOW_PRIORITY", "DELAYED", "HIGH_PRIORITY"].includes(tokens[i]?.value))
    i++;
  if (tokens[i]?.value === "IGNORE")
    return false;
  if (tokens[i]?.value === "INTO")
    i++;
  if (!isName(tokens[i]))
    reject("unsupported INSERT syntax");
  i++;
  if (tokens[i]?.value === ".") {
    if (!isName(tokens[i + 1]))
      reject("unsupported INSERT target");
    i += 2;
  }
  if (tokens[i]?.value === "(")
    i = balanced(tokens, i) + 1;
  if (!["VALUES", "VALUE"].includes(tokens[i]?.value))
    reject("only INSERT ... VALUES is supported");
  i++;
  if (tokens[i]?.value !== "(")
    reject("unsupported INSERT values");
  while (i < tokens.length) {
    i = balanced(tokens, i) + 1;
    if (tokens[i]?.value !== ",")
      break;
    if (tokens[i + 1]?.value !== "(")
      reject("unsupported INSERT values");
    i++;
  }
  if (tokens[i]?.value === "ON" && tokens[i + 1]?.value === "DUPLICATE" && tokens[i + 2]?.value === "KEY" && tokens[i + 3]?.value === "UPDATE")
    return false;
  if (i !== tokens.length)
    reject("unsupported INSERT clause");
  return true;
}
var columnTypes = new Set(["INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "VARCHAR", "CHAR", "TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT", "BLOB", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB", "DECIMAL", "NUMERIC", "FLOAT", "DOUBLE", "REAL", "DATE", "TIME", "DATETIME", "TIMESTAMP", "YEAR", "JSON", "BOOL", "BOOLEAN", "BINARY", "VARBINARY", "ENUM", "SET"]);
function simpleCreateTable(tokens) {
  let i = 2;
  if (tokens[i]?.value === "IF" && tokens[i + 1]?.value === "NOT" && tokens[i + 2]?.value === "EXISTS")
    i += 3;
  if (!isName(tokens[i]))
    reject("unsupported CREATE TABLE target");
  i++;
  if (tokens[i]?.value === ".") {
    if (!isName(tokens[i + 1]))
      reject("unsupported CREATE TABLE target");
    i += 2;
  }
  if (tokens[i]?.value !== "(")
    reject("only CREATE TABLE with explicit columns is supported");
  const end = balanced(tokens, i);
  if (end !== tokens.length - 1 || end === i + 1)
    reject("unsupported CREATE TABLE clauses");
  let depth = 0;
  let start = i + 1;
  for (let j = i + 1;j <= end; j++) {
    if (j < end && tokens[j].value === "(")
      depth++;
    if (j < end && tokens[j].value === ")")
      depth--;
    if (j === end || depth === 0 && tokens[j].value === ",") {
      const column = tokens.slice(start, j);
      if (!isName(column[0]) || column[1]?.kind !== "word" || !columnTypes.has(column[1].value))
        return false;
      start = j + 1;
    }
  }
  return true;
}
function requireName(token, message = "unsupported SQL target") {
  if (!isName(token))
    reject(message);
}
function hasTopLevelComma(tokens, start) {
  let depth = 0;
  for (let i = start;i < tokens.length; i++) {
    if (tokens[i].value === "(")
      depth++;
    else if (tokens[i].value === ")")
      depth--;
    else if (tokens[i].value === "," && depth === 0)
      return true;
  }
  return false;
}
function validAddedColumnTail(tokens, start) {
  let i = start;
  if (tokens[i]?.value === "(")
    i = balanced(tokens, i) + 1;
  while (i < tokens.length) {
    const value = tokens[i].value;
    if (["UNSIGNED", "ZEROFILL", "AUTO_INCREMENT", "NULL", "BINARY"].includes(value)) {
      i++;
      continue;
    }
    if (value === "NOT" && tokens[i + 1]?.value === "NULL") {
      i += 2;
      continue;
    }
    if (value === "DEFAULT" || value === "COMMENT") {
      if (!["literal", "word"].includes(tokens[i + 1]?.kind ?? ""))
        return false;
      i += 2;
      if (tokens[i]?.value === "(")
        i = balanced(tokens, i) + 1;
      continue;
    }
    if (value === "CHARACTER" && tokens[i + 1]?.value === "SET" && isName(tokens[i + 2])) {
      i += 3;
      continue;
    }
    if (value === "COLLATE" && isName(tokens[i + 1])) {
      i += 2;
      continue;
    }
    if (value === "FIRST") {
      i++;
      continue;
    }
    if (value === "AFTER" && isName(tokens[i + 1])) {
      i += 2;
      continue;
    }
    return false;
  }
  return true;
}
function classifyWriteSql(sql) {
  const tokens = tokenize(sql);
  const head = tokens[0].value;
  if (head === "INSERT")
    return safeInsert(tokens) ? "safe" : "dangerous";
  if (head === "REPLACE") {
    let i = 1;
    while (["LOW_PRIORITY", "DELAYED"].includes(tokens[i]?.value))
      i++;
    if (tokens[i]?.value === "INTO")
      i++;
    if (!isName(tokens[i]))
      reject("unsupported REPLACE syntax");
    return "dangerous";
  }
  if (head === "UPDATE") {
    requireName(tokens[1], "unsupported UPDATE syntax");
    const setAt = tokens.findIndex((token, index) => index >= 2 && token.value === "SET");
    if (setAt < 0 || setAt + 1 >= tokens.length)
      reject("incomplete UPDATE statement");
    return "dangerous";
  }
  if (head === "DELETE") {
    if (tokens[1]?.value !== "FROM")
      reject("unsupported DELETE syntax");
    requireName(tokens[2], "unsupported DELETE target");
    return "dangerous";
  }
  if (head === "DROP") {
    let i = tokens[1]?.value === "TEMPORARY" ? 2 : 1;
    if (tokens[i]?.value !== "TABLE")
      reject("only DROP TABLE is supported");
    i++;
    if (tokens[i]?.value === "IF" && tokens[i + 1]?.value === "EXISTS")
      i += 2;
    requireName(tokens[i], "unsupported DROP TABLE target");
    return "dangerous";
  }
  if (head === "TRUNCATE") {
    const i = tokens[1]?.value === "TABLE" ? 2 : 1;
    requireName(tokens[i], "unsupported TRUNCATE target");
    return "dangerous";
  }
  if (head === "RENAME") {
    if (tokens[1]?.value !== "TABLE" || !isName(tokens[2]) || tokens[3]?.value !== "TO" || !isName(tokens[4]))
      reject("unsupported RENAME TABLE syntax");
    return "dangerous";
  }
  if (head === "CREATE") {
    if (tokens[1]?.value !== "TABLE")
      reject("only CREATE TABLE is supported");
    return simpleCreateTable(tokens) ? "safe" : "dangerous";
  }
  if (head === "ALTER") {
    if (tokens[1]?.value !== "TABLE" || !isName(tokens[2]))
      reject("unsupported ALTER TABLE syntax");
    let i = 3;
    if (tokens[i]?.value === ".")
      i += 2;
    if (tokens[i]?.value !== "ADD")
      return "dangerous";
    i++;
    if (tokens[i]?.value === "COLUMN")
      i++;
    if (tokens[i]?.kind === "word" && ["INDEX", "KEY", "UNIQUE", "CONSTRAINT", "FOREIGN", "PRIMARY", "FULLTEXT", "SPATIAL"].includes(tokens[i].value))
      return "dangerous";
    if (!isName(tokens[i]) || tokens[i + 1]?.kind !== "word" || !columnTypes.has(tokens[i + 1].value))
      reject("unsupported ALTER TABLE ADD syntax");
    if (hasTopLevelComma(tokens, i + 1))
      return "dangerous";
    if (!validAddedColumnTail(tokens, i + 2))
      reject("unsupported ALTER TABLE ADD column definition");
    return "safe";
  }
  reject("unsupported write SQL statement");
}

// src/confirm.ts
import { createHash, randomBytes } from "crypto";
import { link, mkdir, open, readFile, readdir, rename, rmdir, rm, unlink } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
var TOKEN_PATTERN = /^[a-f0-9]{64}$/;
var CONFIRMATION_TTL_MS = 5 * 60 * 1000;
function confirmationDirectory() {
  return join(process.env.OH_MY_TOOL_HOME || join(homedir(), ".oh-my-tool"), "confirmations");
}
function canonicalize(value, seen = new Set) {
  if (value === null)
    return "null";
  if (typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "boolean")
    return value ? "true" : "false";
  if (typeof value === "number" && Number.isFinite(value))
    return String(value);
  if (Array.isArray(value)) {
    if (seen.has(value))
      throw new TypeError("Invalid confirmation binding");
    seen.add(value);
    const result = `[${value.map((item) => canonicalize(item, seen)).join(",")}]`;
    seen.delete(value);
    return result;
  }
  if (typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype) {
    if (seen.has(value))
      throw new TypeError("Invalid confirmation binding");
    seen.add(value);
    const result = `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalize(value[key], seen)}`).join(",")}}`;
    seen.delete(value);
    return result;
  }
  throw new TypeError("Invalid confirmation binding");
}
function bindingHash(binding) {
  return createHash("sha256").update(canonicalize(binding)).digest("hex");
}
async function cleanExpiredConfirmations(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  await Promise.all(entries.filter((entry) => entry.isFile() && TOKEN_PATTERN.test(entry.name)).map(async ({ name }) => {
    const file = join(directory, name);
    try {
      const record = JSON.parse(await readFile(file, "utf8"));
      if (typeof record === "object" && record !== null && "hash" in record && "expiresAt" in record && typeof record.hash === "string" && /^[a-f0-9]{64}$/.test(record.hash) && typeof record.expiresAt === "string" && Date.parse(record.expiresAt) <= Date.now()) {
        await unlink(file).catch(() => {});
      }
    } catch {}
  }));
}
async function createConfirmation(binding) {
  const hash = bindingHash(binding);
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS).toISOString();
  const token = randomBytes(32).toString("hex");
  const directory = confirmationDirectory();
  await mkdir(directory, { recursive: true, mode: 448 });
  await cleanExpiredConfirmations(directory);
  const file = join(directory, token);
  const handle = await open(file, "wx", 384);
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
async function consumeConfirmation(token, binding) {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token))
    return false;
  const dir = confirmationDirectory();
  const file = join(dir, token);
  const claimDir = join(dir, `.${token}.${randomBytes(16).toString("hex")}.claim`);
  let claimed = false;
  let claimFile;
  try {
    await mkdir(claimDir, { mode: 448 });
    claimed = true;
    claimFile = join(claimDir, token);
    await rename(file, claimFile);
    const stored = JSON.parse(await readFile(claimFile, "utf8"));
    if (typeof stored !== "object" || stored === null || !("hash" in stored) || !("expiresAt" in stored))
      return false;
    const record = stored;
    if (typeof record.hash !== "string" || !/^[a-f0-9]{64}$/.test(record.hash) || typeof record.expiresAt !== "string" || !Number.isFinite(Date.parse(record.expiresAt)) || Date.parse(record.expiresAt) <= Date.now())
      return false;
    if (record.hash !== bindingHash(binding)) {
      await link(claimFile, file).catch(() => {});
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    if (claimFile)
      await rm(claimFile, { force: true }).catch(() => {});
    if (claimed)
      await rmdir(claimDir).catch(() => {});
  }
}

// src/write.ts
async function execute(ctx, input) {
  const config = ctx.config;
  const settings = config.settings ?? {};
  if (settings.allowWrites !== true)
    throw new ToolError("POLICY_VIOLATION", "writes are not enabled for this connection");
  if (config.environment !== "local" && config.environment !== "test") {
    throw new ToolError("POLICY_VIOLATION", "direct writes require a local or test connection; production changes must use the approved process");
  }
  const risk = classifyWriteSql(input.sql);
  if (risk === "dangerous" && settings.skipDangerousConfirmation !== true) {
    const binding = {
      connection: input.connection,
      environment: config.environment,
      settings,
      secretReference: config.secrets?.password ?? "",
      sql: input.sql,
      params: input.params ?? [],
      timeoutMs: input.timeoutMs ?? 5000
    };
    if (input.confirmationToken === undefined) {
      const confirmation = await createConfirmation(binding);
      return {
        data: {
          status: "confirmation_required",
          ...confirmation,
          connection: input.connection,
          environment: config.environment,
          sql: input.sql,
          params: input.params ?? [],
          risk,
          message: "No SQL was executed. Ask the user to confirm, then repeat this exact request with confirmationToken."
        }
      };
    }
    if (!await consumeConfirmation(input.confirmationToken, binding)) {
      throw new ToolError("CONFIRMATION_INVALID", "confirmation is invalid, expired, already used, or does not match the request; no SQL was executed");
    }
  }
  const secretName = config.secrets?.password ?? "";
  const password = secretName ? await ctx.secrets.get(secretName) : undefined;
  if (!password)
    throw new ToolError("SECRET_MISSING", "configured MySQL secret is missing");
  const timeoutMs = input.timeoutMs ?? 5000;
  const client = await getClientFactory()({ ...settings, timeoutMs }, password);
  let timer;
  try {
    const { promise: timeout, reject: reject2 } = Promise.withResolvers();
    timer = setTimeout(() => reject2(new ToolError("WRITE_OUTCOME_UNKNOWN", "write timed out; the database may have applied it, verify before retrying")), timeoutMs);
    let result;
    try {
      result = await Promise.race([client.execute(input.sql, input.params ?? []), timeout]);
    } catch (error) {
      if (error instanceof ToolError && error.code === "WRITE_OUTCOME_UNKNOWN")
        throw error;
      throw new ToolError("WRITE_OUTCOME_UNKNOWN", "write failed or the connection was lost; verify database state before retrying");
    }
    return {
      data: {
        affectedRows: typeof result.affectedRows === "bigint" ? result.affectedRows.toString() : result.affectedRows,
        lastInsertRowid: typeof result.lastInsertRowid === "bigint" ? result.lastInsertRowid.toString() : result.lastInsertRowid
      },
      meta: { connection: input.connection, risk }
    };
  } finally {
    clearTimeout(timer);
    await client.close();
  }
}

// src/index.ts
var src_default = defineExtension({
  handlers: {
    "mysql.query": query,
    "mysql.execute": execute,
    "mysql.schema": schema,
    "mysql.explain": explain,
    "mysql.instances": instances,
    "mysql.ping": ping
  }
});
export {
  src_default as default
};
