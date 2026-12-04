import { describe, expect, test } from "bun:test";
import { ToolError } from "@oh-my-tool/sdk";
import { classifyWriteSql } from "../src/write-sql";

describe("classifyWriteSql", () => {
  test("classifies ordinary inserts as safe and overwrite inserts as dangerous", () => {
    for (const sql of [
      "INSERT INTO users (name) VALUES ('replace; update')",
      "INSERT users VALUES (1), (2)",
      "INSERT INTO `insert` (`delete`) VALUES (1)",
    ]) expect(classifyWriteSql(sql)).toBe("safe");
    for (const sql of [
      "INSERT IGNORE INTO users VALUES (1)",
      "INSERT INTO users VALUES (1) ON DUPLICATE KEY UPDATE name = VALUES(name)",
      "REPLACE INTO users VALUES (1)",
      "REPLACE users VALUES (1)",
    ]) expect(classifyWriteSql(sql)).toBe("dangerous");
  });

  test("requires confirmation for data mutation and destructive DDL", () => {
    for (const sql of [
      "UPDATE users SET active = 0 WHERE id = 1",
      "DELETE FROM users WHERE id = 1",
      "DROP TABLE users",
      "ALTER TABLE users DROP COLUMN name",
      "ALTER TABLE users CHANGE old_name new_name VARCHAR(20)",
    ]) expect(classifyWriteSql(sql)).toBe("dangerous");
  });

  test("allows only simple create table and single added column DDL", () => {
    expect(classifyWriteSql("CREATE TABLE IF NOT EXISTS users (id BIGINT PRIMARY KEY, name VARCHAR(80) NOT NULL) ")).toBe("safe");
    expect(classifyWriteSql("ALTER TABLE users ADD COLUMN active TINYINT NOT NULL DEFAULT 1")).toBe("safe");
    expect(classifyWriteSql("ALTER TABLE users ADD COLUMN age DECIMAL(5, 2)")).toBe("safe");
    expect(classifyWriteSql("ALTER TABLE users ADD COLUMN age INT, DROP COLUMN name")).toBe("dangerous");
  });

  test("rejects comments, quoting, and separators that make classification uncertain", () => {
    for (const sql of [
      "INSERT INTO users VALUES (1); DELETE FROM users",
      "INSERT INTO users VALUES (1); /* trailing */ DELETE FROM users",
      "INSERT /*! IGNORE */ INTO users VALUES (1)",
      "INSERT INTO users VALUES ('unterminated)",
      "/* unterminated INSERT INTO users VALUES (1)",
      "SELECT 'UPDATE users SET x = 1'",
      "INSERT INTO users SELECT id FROM staging",
      "CREATE TABLE users LIKE archived_users",
      String.raw`INSERT INTO users VALUES ('x\'; DELETE FROM users)`,
      "UPDATE",
      "DELETE",
    ]) expect(() => classifyWriteSql(sql)).toThrow(ToolError);
    expect(classifyWriteSql("ALTER TABLE users ADD INDEX ix_users_name (name)")).toBe("dangerous");
  });

  test("ignores ordinary comments and quoted SQL-looking contents", () => {
    expect(classifyWriteSql("/* UPDATE users SET x=1 */ INSERT INTO users VALUES ('DROP TABLE users') -- comment ; DELETE FROM users\n")).toBe("safe");
    expect(classifyWriteSql("INSERT INTO users VALUES (1); /* trailing comment */")).toBe("safe");
    expect(classifyWriteSql("UPDATE users SET note = '/* comment */' WHERE id = 1")).toBe("dangerous");
  });
});
