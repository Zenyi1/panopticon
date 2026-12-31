/** Claude through the local `claude` CLI, so usage comes from the owner's existing plan instead of an API bill. */
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { z } from "zod";

export interface AskOptions<S extends z.ZodType> { system: string; prompt: string; schema: S; timeoutMs?: number; model?: string }
export type Ask = <S extends z.ZodType>(o: AskOptions<S>) => Promise<z.infer<S>>;

function run(args: string[], input: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(process.env.PAN_CLAUDE_BIN ?? "claude", args, { cwd: tmpdir(), stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill(); reject(new Error(`claude timed out after ${timeoutMs}ms`)); }, timeoutMs);
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => { clearTimeout(t); code === 0 ? resolve(out) : reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 500)}`)); });
    p.stdin.on("error", () => {}); p.stdin.end(input);
  });
}

/**
 * Structured question to Claude. It runs with no tools, so text from outside (comments, for example) cannot make it act.
 * The answer is validated; one retry includes the validation error.
 */
export const ask: Ask = async ({ system, prompt, schema, timeoutMs = 300_000, model = process.env.PAN_MODEL }) => {
  const args = ["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--setting-sources", "",
    "--system-prompt", `${system}\n\nReply with one JSON value matching this JSON Schema, and nothing else:\n${JSON.stringify(z.toJSONSchema(schema, { io: "input" }))}`];
  if (model) args.push("--model", model);
  let problem = "";
  for (let i = 0; i < 2; i++) {
    const res = JSON.parse(await run(args, prompt + problem, timeoutMs)) as { is_error?: boolean; result?: string };
    if (res.is_error || typeof res.result !== "string") throw new Error(`claude error: ${String(res.result).slice(0, 500)}`);
    const s = res.result, a = s.search(/[[{]/), b = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
    try { return schema.parse(JSON.parse(s.slice(a, b + 1))); }
    catch (e) { problem = `\n\nYour previous answer was rejected: ${String((e as Error).message).slice(0, 3000)}\nPrevious answer:\n${s.slice(0, 20000)}\nReturn a corrected JSON value.`; }
  }
  throw new Error(`claude did not return valid output.${problem.slice(0, 1500)}`);
};
