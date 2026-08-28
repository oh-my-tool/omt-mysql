import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";
import { executeReadOnly } from "./execute";

export interface MysqlPingInput {
  connection: string;
  timeoutMs?: number;
}

export async function ping(ctx: ToolContext, input: MysqlPingInput): Promise<ToolResult> {
  const timeoutMs = input.timeoutMs ?? 5000;
  await executeReadOnly(ctx, "SELECT 1", [], { maxRows: 1, timeoutMs });
  return { data: { pong: true }, meta: { connection: input.connection, timeoutMs } };
}
