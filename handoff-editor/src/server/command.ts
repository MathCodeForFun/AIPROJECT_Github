import { spawn } from "node:child_process";

export const COMMAND_TIMEOUT_MS = 180_000;
const MAX_OUTPUT = 30_000;

export function runCommand(command: string, cwd: string, signal: AbortSignal, timeoutMs = COMMAND_TIMEOUT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    const windows = process.platform === "win32";
    // Your AI credentials aren't passed on, so a command can't print them back to the AI.
    const { ANTHROPIC_API_KEY: _key, ANTHROPIC_AUTH_TOKEN: _token, OPENROUTER_API_KEY: _openRouter, ...env } = process.env;
    const child = spawn(command, { cwd, env, shell: true, windowsHide: true, detached: !windows, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let dropped = 0;
    let timedOut = false;
    const collect = (chunk: string) => {
      output += chunk;
      if (output.length > MAX_OUTPUT) {
        dropped += output.length - MAX_OUTPUT;
        output = output.slice(-MAX_OUTPUT); // Failures are usually at the end.
      }
    };
    // Also stop anything the command started.
    const stop = () => {
      if (child.pid === undefined) return;
      if (windows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
      else {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal.addEventListener("abort", stop, { once: true });
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);
    child.on("error", (error) => {
      cleanup();
      reject(error);
    });
    child.on("close", (code) => {
      cleanup();
      if (signal.aborted) return reject(signal.reason);
      const ending = timedOut ? `[Stopped after ${timeoutMs / 1000} seconds]` : `[Exit code ${code}]`;
      resolve(`${dropped ? `[First ${dropped} characters left out]\n` : ""}${output.trimEnd()}\n${ending}`.trimStart());
    });
  });
}
