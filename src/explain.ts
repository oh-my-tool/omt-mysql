import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { assertReadOnly } from "./readonly";
import { executeReadOnly } from "./execute";

export interface MysqlExplainInput {
  connection: string;
  sql: string;
}

export async function explain(ctx: ToolContext, input: MysqlExplainInput): Promise<ToolResult> {
  assertReadOnly(input.sql);
  const { rows, columns } = await executeReadOnly(ctx, `EXPLAIN ${input.sql}`);
  return {
    data: { rows, columns },
    meta: { connection: input.connection },
  };
}
