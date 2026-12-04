import { describe, expect, test } from "bun:test";
import { isConfirmationAccepted } from "../src/confirm";

describe("dangerous write confirmation", () => {
  test("requires the exact explicit YES response", () => {
    expect(isConfirmationAccepted("YES")).toBe(true);
    expect(isConfirmationAccepted(" yes ")).toBe(false);
    expect(isConfirmationAccepted("y")).toBe(false);
    expect(isConfirmationAccepted("")).toBe(false);
  });
  test("fails closed without an interactive terminal, isolated in a child process", async () => {
    const moduleUrl = new URL("../src/confirm.ts", import.meta.url).href;
    const child = Bun.spawn(
      [process.execPath, "-e", `const { confirmDangerousWrite } = await import(${JSON.stringify(moduleUrl)}); console.log(await confirmDangerousWrite({ connection: "local", environment: "test", sql: "DELETE FROM records" }));`],
      { stdin: "pipe", stdout: "pipe", stderr: "pipe", detached: true },
    );
    child.stdin.end();
    let timer: ReturnType<typeof setTimeout>;
    try {
      const status = await Promise.race([
        child.exited,
        new Promise<never>((_, reject) => {
          // A real deadline is needed to guarantee a broken terminal implementation cannot hang the test process.
          timer = setTimeout(() => reject(new Error("confirmation child did not exit")), 2000);
        }),
      ]);
      expect(status).toBe(0);
      expect(await new Response(child.stdout).text()).toBe("false\n");
    } catch (error) {
      child.kill();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  });
});
