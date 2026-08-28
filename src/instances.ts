import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";

export interface MysqlInstancesInput {}

interface InstanceConfig {
  environment?: unknown;
  host?: unknown;
  port?: unknown;
  database?: unknown;
  username?: unknown;
  tls?: unknown;
  secret?: unknown;
  secretConfigured?: unknown;
}

export async function instances(ctx: ToolContext, _input: MysqlInstancesInput): Promise<ToolResult> {
  const connections = ((ctx.config as { connections?: unknown }).connections ?? {}) as Record<string, InstanceConfig>;
  const listed = Object.entries(connections)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, config]) => ({
      name,
      environment: String(config.environment ?? ""),
      host: String(config.host ?? ""),
      port: toPort(config.port),
      database: String(config.database ?? ""),
      username: String(config.username ?? ""),
      ...(config.tls === undefined ? {} : { tls: Boolean(config.tls) }),
      secretConfigured: config.secretConfigured === undefined
        ? typeof config.secret === "string" && config.secret.length > 0
        : Boolean(config.secretConfigured),
    }));
  return { data: { instances: listed, count: listed.length }, meta: { extension: "mysql" } };
}

function toPort(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}
