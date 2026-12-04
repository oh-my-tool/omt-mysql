import { ToolError, type ToolContext, type ToolResult } from "@oh-my-tool/sdk";
import { getClientFactory, type ConnectionLike } from "./client";
import { classifyWriteSql } from "./write-sql";
import { confirmDangerousWrite } from "./confirm";

interface WriteInput {
  connection: string;
  sql: string;
  params?: unknown[];
  timeoutMs?: number;
}

export async function execute(ctx: ToolContext, input: WriteInput): Promise<ToolResult> {
  const config = ctx.config as { environment?: string; settings?: Record<string, unknown>; secrets?: Record<string, string> };
  const settings = config.settings ?? {};
  if (settings.allowWrites !== true) throw new ToolError("POLICY_VIOLATION", "writes are not enabled for this connection");
  if (config.environment !== "local" && config.environment !== "test") {
    throw new ToolError("POLICY_VIOLATION", "direct writes require a local or test connection; production changes must use the approved process");
  }
  const risk = classifyWriteSql(input.sql);
  if (risk === "dangerous" && settings.skipDangerousConfirmation !== true) {
    const accepted = await confirmDangerousWrite({ connection: input.connection, environment: config.environment, sql: input.sql });
    if (!accepted) throw new ToolError("CONFIRMATION_REQUIRED", "dangerous write was not confirmed; no SQL was executed");
  }
  const secretName = config.secrets?.password ?? "";
  const password = secretName ? await ctx.secrets.get(secretName) : undefined;
  if (!password) throw new ToolError("SECRET_MISSING", "configured MySQL secret is missing");
  const timeoutMs = input.timeoutMs ?? 5000;
  const client = await getClientFactory()({ ...settings, timeoutMs } as unknown as ConnectionLike, password);
  let timer: NodeJS.Timeout | undefined;
  try {
    const { promise: timeout, reject } = Promise.withResolvers<never>();
    timer = setTimeout(() => reject(new ToolError("WRITE_OUTCOME_UNKNOWN", "write timed out; the database may have applied it, verify before retrying")), timeoutMs);
    let result;
    try {
      result = await Promise.race([client.execute(input.sql, input.params ?? []), timeout]);
    } catch (error) {
      if (error instanceof ToolError && error.code === "WRITE_OUTCOME_UNKNOWN") throw error;
      throw new ToolError("WRITE_OUTCOME_UNKNOWN", "write failed or the connection was lost; verify database state before retrying");
    }
    return {
      data: {
        affectedRows: typeof result.affectedRows === "bigint" ? result.affectedRows.toString() : result.affectedRows,
        lastInsertRowid: typeof result.lastInsertRowid === "bigint" ? result.lastInsertRowid.toString() : result.lastInsertRowid,
      },
      meta: { connection: input.connection, risk },
    };
  } finally {
    clearTimeout(timer);
    await client.close();
  }
}
