import { createReadStream, createWriteStream, openSync, type ReadStream, type WriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { isatty } from "node:tty";

export interface DangerousWriteConfirmation {
  connection: string;
  environment: string;
  sql: string;
}

export function isConfirmationAccepted(answer: string): boolean {
  return answer.trim() === "YES";
}

export async function confirmDangerousWrite({ connection, environment, sql }: DangerousWriteConfirmation): Promise<boolean> {
  const inputDevice = process.platform === "win32" ? "\\\\.\\CONIN$" : "/dev/tty";
  const outputDevice = process.platform === "win32" ? "\\\\.\\CONOUT$" : "/dev/tty";
  let input: ReadStream | undefined;
  let output: WriteStream | undefined;
  let terminal: ReturnType<typeof createInterface> | undefined;
  let streamFailed = false;
  try {
    input = createReadStream(inputDevice, { fd: openSync(inputDevice, "r") });
    output = createWriteStream(outputDevice, { fd: openSync(outputDevice, "w") });
    const onStreamError = () => {
      streamFailed = true;
      terminal?.close();
    };
    input.on("error", onStreamError);
    output.on("error", onStreamError);
    if (streamFailed || !isatty(input.fd!)) return false;

    output.write(`\nDANGEROUS MYSQL WRITE\nConnection: ${connection}\nEnvironment: ${environment}\nSQL:\n${sql}\nType YES to execute, or anything else to cancel: `);
    terminal = createInterface({ input, output, terminal: true });

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (accepted: boolean) => {
        if (settled) return;
        settled = true;
        resolve(accepted);
      };
      terminal!.once("SIGINT", () => finish(false));
      terminal!.once("close", () => finish(false));
      terminal!.question("", (answer) => finish(isConfirmationAccepted(answer)));
    });
  } catch {
    return false;
  } finally {
    terminal?.close();
    input?.destroy();
    output?.destroy();
  }
}
