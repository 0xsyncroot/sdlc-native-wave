/** Which wave a session works on, for a lead that never uses Write in the wave folder: a line in .wave/touched.log (wave/touch.ts reads it). */
import * as fs from "node:fs";
import * as path from "node:path";

/** Claude Code names the session to every Bash command; without a name nothing is noted. */
export function noteSession(root: string, slug: string): void {
  const session = (process.env.CLAUDE_CODE_SESSION_ID ?? "").replace(/[^\w-]/g, "");
  if (!session) return;
  const log = path.join(root, ".wave", "touched.log"), line = `\t${session}\t.wave/`;
  try {
    const last = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((l) => l.includes(line)).at(-1) : undefined;
    if (!last?.includes(`${line}${slug}/`)) fs.appendFileSync(log, `${Math.floor(Date.now() / 1000)}${line}${slug}/wave.json\n`);
  } catch { /* a record, never a reason to stop */ }
}
