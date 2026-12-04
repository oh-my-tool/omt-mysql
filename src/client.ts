export interface ConnectionLike {
  host: string;
  port: number;
  database: string;
  username: string;
  tls: boolean;
  timeoutMs?: number;
}

export interface QueryResult {
  rows: unknown[][];
  columns: string[];
}
export interface WriteResult {
  affectedRows?: number | bigint;
  lastInsertRowid?: number | bigint;
}


export interface SqlClient {
  query(sql: string, params: unknown[], options?: QueryOptions): Promise<QueryResult>;
  execute(sql: string, params: unknown[]): Promise<WriteResult>;
  close(): Promise<void>;
}

export interface QueryOptions {
  maxRows?: number;
  timeoutMs?: number;
}

export type ClientFactory = (config: ConnectionLike, password: string) => Promise<SqlClient>;

let factory: ClientFactory = bunClientFactory;

export function setClientFactory(f: ClientFactory): void {
  factory = f;
}

export function getClientFactory(): ClientFactory {
  return factory;
}

export function toQueryResult(rawRows: unknown[]): QueryResult {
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

async function bunClientFactory(config: ConnectionLike, password: string): Promise<SqlClient> {
  const db = new Bun.SQL({
    adapter: "mysql",
    hostname: config.host,
    port: config.port,
    database: config.database,
    username: config.username,
    password,
    max: 2,
    connectionTimeout: Math.max(1, (config.timeoutMs ?? 5000) / 1000),
    tls: config.tls ? true : undefined,
  });

  return {
    async query(sql: string, params: unknown[], options: QueryOptions = {}) {
      const boundedSql = buildBoundedSql(sql, options.maxRows);
      const rawRows = await db.unsafe(boundedSql, params);
      return toQueryResult(rawRows as unknown[]);
    },
    async execute(sql: string, params: unknown[]) {
      const result = await db.unsafe(sql, params);
      return {
        affectedRows: result.affectedRows,
        lastInsertRowid: result.lastInsertRowid,
      };
    },
    async close() {
      await db.close();
    },
  };
}

export function buildBoundedSql(sql: string, maxRows: number | undefined): string {
  if (maxRows === undefined || maxRows < 1) return sql;
  const trimmed = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(trimmed) || /\blimit\b/i.test(trimmed)) return sql;
  return `${trimmed} LIMIT ${Math.trunc(maxRows) + 1}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
