import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { executeReadOnly } from "./execute";

export interface MysqlSchemaInput {
  connection: string;
  table?: string;
}

export async function schema(ctx: ToolContext, input: MysqlSchemaInput): Promise<ToolResult> {
  const sql = input.table
    ? `SHOW COLUMNS FROM ${quoteIdent(input.table)}`
    : "SHOW TABLES";
  const { rows, columns } = await executeReadOnly(ctx, sql);
  return {
    data: { rows, columns },
    meta: { connection: input.connection, table: input.table },
  };
}

function quoteIdent(name: string): string {
  return name.includes("`") ? name : `\`${name}\``;
}
