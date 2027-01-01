/**
 * npm run password: sets the one password of a hosted copy and ends every session.
 * Asks twice without showing it. In a script: printf '%s' "$PASSWORD" | npm run --silent password
 */
import { MIN_LENGTH, setPassword } from "./auth.ts";

/** Reads one line from the terminal and shows nothing of it. */
function ask(question: string): Promise<string> {
  const { stdin, stdout } = process;
  stdout.write(question);
  return new Promise((resolve, reject) => {
    let text: string[] = [];
    const end = () => { stdin.off("data", read); stdin.setRawMode(false); stdin.pause(); stdout.write("\n"); };
    const read = (chunk: string) => {
      // Arrow keys and the marks around pasted text are not part of a password.
      for (const ch of chunk.replace(/\x1b\[[0-9;]*[A-Za-z~]/g, "")) {
        if (ch === "\x03") { end(); return reject(new Error("Stopped. Nothing was changed.")); }
        if (ch === "\r" || ch === "\n" || ch === "\x04") { end(); return resolve(text.join("")); }
        if (ch === "\x7f" || ch === "\b") text.pop(); else if (ch === "\x15") text = []; else if (ch >= " ") text.push(ch);
      }
    };
    stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.resume(); stdin.on("data", read);
  });
}

try {
  let text: string;
  if (process.stdin.isTTY) {
    text = await ask(`New password for the dashboard, at least ${MIN_LENGTH} characters: `);
    if ([...text].length < MIN_LENGTH) throw new Error(`Use at least ${MIN_LENGTH} characters. Nothing was changed.`);
    if (text !== await ask("The same again: ")) throw new Error("The two are not the same. Nothing was changed.");
  } else {
    process.stdin.setEncoding("utf8"); text = "";
    for await (const part of process.stdin) text += part;
    text = text.replace(/\r?\n$/, "");
  }
  await setPassword(text);
  console.log("Password saved. Every browser that was logged in has to log in again.");
} catch (e) { console.error((e as Error).message); process.exitCode = 1; }
