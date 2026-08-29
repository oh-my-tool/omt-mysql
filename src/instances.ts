import type { ToolContext, ToolResult } from "@oh-my-tool/sdk";

export interface MysqlInstancesInput {}

interface InstanceConfig {
  environment?: unknown;
  settings?: unknown;
  secretsConfigured?: unknown;
}

export async function instances(ctx: ToolContext, _input: MysqlInstancesInput): Promise<ToolResult> {
  const connections = ((ctx.config as { connections?: unknown }).connections ?? {}) as Record<string, InstanceConfig>;
  const listed = Object.entries(connections)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, config]) => ({
      name,
      ...(config.environment === undefined ? {} : { environment: String(config.environment) }),
      settings: config.settings && typeof config.settings === "object" && !Array.isArray(config.settings) ? config.settings : {},
      secretsConfigured: config.secretsConfigured && typeof config.secretsConfigured === "object" && !Array.isArray(config.secretsConfigured) ? config.secretsConfigured : {},
    }));
  return { data: { instances: listed, count: listed.length }, meta: { extension: "mysql" } };
}
