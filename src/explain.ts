import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { assertReadOnly } from "./readonly";
import { executeReadOnly } from "./execute";

export interface MysqlExplainInput {
  connection: string;
  sql: string;
  maxRows?: number;
  timeoutMs?: number;
}

export async function explain(ctx: ToolContext, input: MysqlExplainInput): Promise<ToolResult> {
  assertReadOnly(input.sql);
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const result = await executeReadOnly(ctx, `EXPLAIN ${input.sql}`, [], { maxRows, timeoutMs });
  const rows = result.rows.slice(0, maxRows);
  return {
    data: { rows, columns: result.columns, truncated: result.rows.length > maxRows },
    meta: { connection: input.connection, returnedRows: rows.length, maxRows, timeoutMs },
  };
}
