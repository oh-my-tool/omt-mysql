import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { ToolError } from "@oh-my-tool/sdk";
import { executeReadOnly } from "./execute";

export interface MysqlSchemaInput {
  connection: string;
  table?: string;
  maxRows?: number;
  timeoutMs?: number;
}

export async function schema(ctx: ToolContext, input: MysqlSchemaInput): Promise<ToolResult> {
  const sql = input.table
    ? `SHOW COLUMNS FROM ${quoteIdent(input.table)}`
    : "SHOW TABLES";
  const maxRows = input.maxRows ?? 100;
  const timeoutMs = input.timeoutMs ?? 5000;
  const result = await executeReadOnly(ctx, sql, [], { maxRows, timeoutMs });
  const rows = result.rows.slice(0, maxRows);
  return {
    data: { rows, columns: result.columns, truncated: result.rows.length > maxRows },
    meta: { connection: input.connection, table: input.table, returnedRows: rows.length, maxRows, timeoutMs },
  };
}

function quoteIdent(name: string): string {
  if (name.trim().length === 0 || name.includes("\0")) throw new ToolError("INVALID_INPUT", "table must be a non-empty identifier");
  return `\`${name.replace(/`/g, "``")}\``;
}
