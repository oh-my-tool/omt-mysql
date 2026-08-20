import type { ToolContext } from "@oh-my-tool/sdk";
import { ToolError } from "@oh-my-tool/sdk";
import { getClientFactory, type QueryResult } from "./client";

export async function executeReadOnly(
  ctx: ToolContext,
  sql: string,
  params: unknown[] = [],
): Promise<QueryResult> {
  const conn = ctx.config as Record<string, unknown>;
  const secretName = String(conn.secret ?? "");
  const password = await ctx.secrets.get(secretName);
  if (!password) {
    throw new ToolError("SECRET_MISSING", `no secret found for '${secretName}'`);
  }
  const client = await getClientFactory()(conn as any, password);
  try {
    return await client.query(sql, params);
  } finally {
    await client.close();
  }
}
