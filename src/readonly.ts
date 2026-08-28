import { ToolError } from "@oh-my-tool/sdk";

const FORBIDDEN = /(?:^|[^a-z_])(insert|update|delete|drop|alter|create|truncate|rename|grant|revoke|replace|call|set|commit|rollback|load\s+data|lock\s+tables|unlock\s+tables|create\s+database|drop\s+database)(?:[^a-z_]|$)/i;

function stripLiteralsAndComments(sql: string): string {
  let out = "";
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      while (i < n && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "#") {
      while (i < n && sql[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(sql[i] === "*" && sql[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      i++;
      while (i < n) {
        if (sql[i] === "\\") {
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function countStatements(sql: string): number {
  return stripLiteralsAndComments(sql)
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p.length > 0).length;
}

export function assertReadOnly(sql: string): void {
  if (typeof sql !== "string" || sql.trim().length === 0) {
    throw new ToolError("READ_ONLY_VIOLATION", "sql must be a non-empty string");
  }
  if (countStatements(sql) > 1) {
    throw new ToolError("READ_ONLY_VIOLATION", "only a single read-only statement is allowed");
  }
  const cleaned = stripLiteralsAndComments(sql);
  if (
    !/^(select|with|show|explain|describe|desc)\b/i.test(cleaned.trim()) ||
    FORBIDDEN.test(cleaned) ||
    /\/\*[!+]/.test(sql) ||
    /\bfor\s+update\b|\block\s+in\s+share\s+mode\b|\binto\s+(out|dump)file\b|\bload_file\s*\(/i.test(cleaned)
  ) {
    throw new ToolError("READ_ONLY_VIOLATION", "sql is not read-only");
  }
}
