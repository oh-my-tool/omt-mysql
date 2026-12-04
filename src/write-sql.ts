import { ToolError } from "@oh-my-tool/sdk";

type Token = { value: string; kind: "word" | "identifier" | "literal" | "symbol" };

function reject(message: string): never {
  throw new ToolError("WRITE_SQL_UNSUPPORTED", message);
}

function tokenize(sql: string): Token[] {
  if (typeof sql !== "string" || !sql.trim()) reject("sql must be a non-empty string");
  const tokens: Token[] = [];
  let i = 0;
  let ended = false;
  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === ";") {
      if (tokens.length === 0 || ended) reject("only one SQL statement is allowed");
      ended = true;
      i++;
      continue;
    }
    if (ch === "#" || (ch === "-" && sql[i + 1] === "-" && /\s/.test(sql[i + 2] ?? " "))) {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") i++;
      continue;
    }
    if (ch === "/" && sql[i + 1] === "*") {
      if (sql[i + 2] === "!" || sql[i + 2] === "+") reject("executable SQL comments are not supported");
      const close = sql.indexOf("*/", i + 2);
      if (close < 0) reject("unterminated SQL comment");
      i = close + 2;
      continue;
    }
    if (ended) reject("only one SQL statement is allowed");
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      let value = "";
      i++;
      let closed = false;
      while (i < sql.length) {
        const current = sql[i++];
        if (current === "\\") reject("backslash escapes are not supported");
        else if (current === quote) {
          if (sql[i] === quote) { value += quote; i++; }
          else { closed = true; break; }
        } else value += current;
      }
      if (!closed) reject("unterminated quoted value");
      tokens.push({ value: quote === "`" ? value.toUpperCase() : "", kind: quote === "`" ? "identifier" : "literal" });
      continue;
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i++;
      while (i < sql.length && /[A-Za-z0-9_$]/.test(sql[i])) i++;
      tokens.push({ value: sql.slice(start, i).toUpperCase(), kind: "word" });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      i++;
      while (i < sql.length && /[A-Za-z0-9_.]/.test(sql[i])) i++;
      tokens.push({ value: "", kind: "literal" });
      continue;
    }
    tokens.push({ value: ch, kind: "symbol" });
    i++;
  }
  if (!tokens.length) reject("sql must contain one supported statement");
  return tokens;
}

function isName(token?: Token): boolean {
  return token?.kind === "word" || token?.kind === "identifier";
}

function balanced(tokens: Token[], start: number): number {
  if (tokens[start]?.value !== "(") reject("expected parenthesized SQL expression");
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i].value === "(") depth++;
    if (tokens[i].value === ")" && --depth === 0) return i;
  }
  reject("unbalanced SQL parentheses");
}

function safeInsert(tokens: Token[]): boolean {
  let i = 1;
  while (["LOW_PRIORITY", "DELAYED", "HIGH_PRIORITY"].includes(tokens[i]?.value)) i++;
  if (tokens[i]?.value === "IGNORE") return false;
  if (tokens[i]?.value === "INTO") i++;
  if (!isName(tokens[i])) reject("unsupported INSERT syntax");
  i++;
  if (tokens[i]?.value === ".") {
    if (!isName(tokens[i + 1])) reject("unsupported INSERT target");
    i += 2;
  }
  if (tokens[i]?.value === "(") i = balanced(tokens, i) + 1;
  if (!["VALUES", "VALUE"].includes(tokens[i]?.value)) reject("only INSERT ... VALUES is supported");
  i++;
  if (tokens[i]?.value !== "(") reject("unsupported INSERT values");
  while (i < tokens.length) {
    i = balanced(tokens, i) + 1;
    if (tokens[i]?.value !== ",") break;
    if (tokens[i + 1]?.value !== "(") reject("unsupported INSERT values");
    i++;
  }
  if (tokens[i]?.value === "ON" && tokens[i + 1]?.value === "DUPLICATE" && tokens[i + 2]?.value === "KEY" && tokens[i + 3]?.value === "UPDATE") return false;
  if (i !== tokens.length) reject("unsupported INSERT clause");
  return true;
}

const columnTypes = new Set(["INT", "INTEGER", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "VARCHAR", "CHAR", "TEXT", "TINYTEXT", "MEDIUMTEXT", "LONGTEXT", "BLOB", "TINYBLOB", "MEDIUMBLOB", "LONGBLOB", "DECIMAL", "NUMERIC", "FLOAT", "DOUBLE", "REAL", "DATE", "TIME", "DATETIME", "TIMESTAMP", "YEAR", "JSON", "BOOL", "BOOLEAN", "BINARY", "VARBINARY", "ENUM", "SET"]);

function simpleCreateTable(tokens: Token[]): boolean {
  let i = 2;
  if (tokens[i]?.value === "IF" && tokens[i + 1]?.value === "NOT" && tokens[i + 2]?.value === "EXISTS") i += 3;
  if (!isName(tokens[i])) reject("unsupported CREATE TABLE target");
  i++;
  if (tokens[i]?.value === ".") { if (!isName(tokens[i + 1])) reject("unsupported CREATE TABLE target"); i += 2; }
  if (tokens[i]?.value !== "(") reject("only CREATE TABLE with explicit columns is supported");
  const end = balanced(tokens, i);
  if (end !== tokens.length - 1 || end === i + 1) reject("unsupported CREATE TABLE clauses");
  let depth = 0;
  let start = i + 1;
  for (let j = i + 1; j <= end; j++) {
    if (j < end && tokens[j].value === "(") depth++;
    if (j < end && tokens[j].value === ")") depth--;
    if (j === end || (depth === 0 && tokens[j].value === ",")) {
      const column = tokens.slice(start, j);
      if (!isName(column[0]) || column[1]?.kind !== "word" || !columnTypes.has(column[1].value)) return false;
      start = j + 1;
    }
  }
  return true;
}

function requireName(token?: Token, message = "unsupported SQL target"): void {
  if (!isName(token)) reject(message);
}

function hasTopLevelComma(tokens: Token[], start: number): boolean {
  let depth = 0;
  for (let i = start; i < tokens.length; i++) {
    if (tokens[i].value === "(") depth++;
    else if (tokens[i].value === ")") depth--;
    else if (tokens[i].value === "," && depth === 0) return true;
  }
  return false;
}

function validAddedColumnTail(tokens: Token[], start: number): boolean {
  let i = start;
  if (tokens[i]?.value === "(") i = balanced(tokens, i) + 1;
  while (i < tokens.length) {
    const value = tokens[i].value;
    if (["UNSIGNED", "ZEROFILL", "AUTO_INCREMENT", "NULL", "BINARY"].includes(value)) { i++; continue; }
    if (value === "NOT" && tokens[i + 1]?.value === "NULL") { i += 2; continue; }
    if (value === "DEFAULT" || value === "COMMENT") {
      if (!["literal", "word"].includes(tokens[i + 1]?.kind ?? "")) return false;
      i += 2;
      if (tokens[i]?.value === "(") i = balanced(tokens, i) + 1;
      continue;
    }
    if (value === "CHARACTER" && tokens[i + 1]?.value === "SET" && isName(tokens[i + 2])) { i += 3; continue; }
    if (value === "COLLATE" && isName(tokens[i + 1])) { i += 2; continue; }
    if (value === "FIRST") { i++; continue; }
    if (value === "AFTER" && isName(tokens[i + 1])) { i += 2; continue; }
    return false;
  }
  return true;
}

export function classifyWriteSql(sql: string): "safe" | "dangerous" {
  const tokens = tokenize(sql);
  const head = tokens[0].value;
  if (head === "INSERT") return safeInsert(tokens) ? "safe" : "dangerous";
  if (head === "REPLACE") {
    let i = 1;
    while (["LOW_PRIORITY", "DELAYED"].includes(tokens[i]?.value)) i++;
    if (tokens[i]?.value === "INTO") i++;
    if (!isName(tokens[i])) reject("unsupported REPLACE syntax");
    return "dangerous";
  }
  if (head === "UPDATE") {
    requireName(tokens[1], "unsupported UPDATE syntax");
    const setAt = tokens.findIndex((token, index) => index >= 2 && token.value === "SET");
    if (setAt < 0 || setAt + 1 >= tokens.length) reject("incomplete UPDATE statement");
    return "dangerous";
  }
  if (head === "DELETE") {
    if (tokens[1]?.value !== "FROM") reject("unsupported DELETE syntax");
    requireName(tokens[2], "unsupported DELETE target");
    return "dangerous";
  }
  if (head === "DROP") {
    let i = tokens[1]?.value === "TEMPORARY" ? 2 : 1;
    if (tokens[i]?.value !== "TABLE") reject("only DROP TABLE is supported");
    i++;
    if (tokens[i]?.value === "IF" && tokens[i + 1]?.value === "EXISTS") i += 2;
    requireName(tokens[i], "unsupported DROP TABLE target");
    return "dangerous";
  }
  if (head === "TRUNCATE") {
    const i = tokens[1]?.value === "TABLE" ? 2 : 1;
    requireName(tokens[i], "unsupported TRUNCATE target");
    return "dangerous";
  }
  if (head === "RENAME") {
    if (tokens[1]?.value !== "TABLE" || !isName(tokens[2]) || tokens[3]?.value !== "TO" || !isName(tokens[4])) reject("unsupported RENAME TABLE syntax");
    return "dangerous";
  }
  if (head === "CREATE") {
    if (tokens[1]?.value !== "TABLE") reject("only CREATE TABLE is supported");
    return simpleCreateTable(tokens) ? "safe" : "dangerous";
  }
  if (head === "ALTER") {
    if (tokens[1]?.value !== "TABLE" || !isName(tokens[2])) reject("unsupported ALTER TABLE syntax");
    let i = 3;
    if (tokens[i]?.value === ".") i += 2;
    if (tokens[i]?.value !== "ADD") return "dangerous";
    i++;
    if (tokens[i]?.value === "COLUMN") i++;
    if (tokens[i]?.kind === "word" && ["INDEX", "KEY", "UNIQUE", "CONSTRAINT", "FOREIGN", "PRIMARY", "FULLTEXT", "SPATIAL"].includes(tokens[i].value)) return "dangerous";
    if (!isName(tokens[i]) || tokens[i + 1]?.kind !== "word" || !columnTypes.has(tokens[i + 1].value)) reject("unsupported ALTER TABLE ADD syntax");
    if (hasTopLevelComma(tokens, i + 1)) return "dangerous";
    if (!validAddedColumnTail(tokens, i + 2)) reject("unsupported ALTER TABLE ADD column definition");
    return "safe";
  }
  reject("unsupported write SQL statement");
}
