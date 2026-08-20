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
  const { rows, columns } = await executeReadOnly(ctx, input.sql, input.params ?? []);
  return {
    data: { rows, columns },
    meta: { returnedRows: rows.length, connection: input.connection },
  };
}
