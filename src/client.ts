export interface ConnectionLike {
  host: string;
  port: number;
  database: string;
  username: string;
  tls: boolean;
}

export interface QueryResult {
  rows: unknown[][];
  columns: string[];
}

export interface SqlClient {
  query(sql: string, params: unknown[]): Promise<QueryResult>;
  close(): Promise<void>;
}

export type ClientFactory = (config: ConnectionLike, password: string) => Promise<SqlClient>;

let factory: ClientFactory = bunClientFactory;

export function setClientFactory(f: ClientFactory): void {
  factory = f;
}

export function getClientFactory(): ClientFactory {
  return factory;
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
    connectionTimeout: 5,
    tls: config.tls ? true : undefined,
  });

  return {
    async query(sql: string, params: unknown[]) {
      const values = await db.unsafe(sql, ...params).values();
      // Column metadata is obtained via the schema tool; the query path
      // returns row values. Column extraction for arbitrary SQL requires a
      // real-DB integration test to confirm Bun.SQL metadata support.
      return { rows: values as unknown[][], columns: [] };
    },
    async close() {
      await db.close();
    },
  };
}
