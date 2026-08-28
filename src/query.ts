import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { assertReadOnly } from "./readonly";
import { executeReadOnly } from "./execute";

export interface MysqlQueryInput {
  connection: string;
  sql: string;
  params?: unknown[];
  maxRows?: number;
  timeoutMs?: number;
}

export async function query(ctx: ToolContext, input: MysqlQueryInput): Promise<ToolResult> {
  assertReadOnly(input.sql);
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const { rows, columns } = await executeReadOnly(ctx, input.sql, input.params ?? [], { maxRows, timeoutMs });
  const truncated = rows.length > maxRows;
  return {
    data: { rows: rows.slice(0, maxRows), columns, truncated },
    meta: { returnedRows: Math.min(rows.length, maxRows), connection: input.connection, maxRows, timeoutMs },
  };
}
