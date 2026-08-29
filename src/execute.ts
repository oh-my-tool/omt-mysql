import type { ToolContext } from "@oh-my-tool/sdk";
import { ToolError } from "@oh-my-tool/sdk";
import { getClientFactory, type QueryOptions, type QueryResult } from "./client";

export async function executeReadOnly(
  ctx: ToolContext,
  sql: string,
  params: unknown[] = [],
  options: QueryOptions = {},
): Promise<QueryResult> {
  const config = ctx.config as { settings?: Record<string, unknown>; secrets?: Record<string, string> };
  const settings = config.settings ?? {};
  const secretName = config.secrets?.password ?? "";
  const password = secretName ? await ctx.secrets.get(secretName) : undefined;
  if (!password) {
    throw new ToolError("SECRET_MISSING", "configured MySQL secret is missing");
  }
  const client = await getClientFactory()({ ...settings, timeoutMs: options.timeoutMs ?? 5000 } as any, password);
  const timeoutMs = options.timeoutMs ?? 5000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ToolError("TIMEOUT", `mysql query timeout after ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    return await Promise.race([client.query(sql, params, options), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    await client.close();
  }
}
