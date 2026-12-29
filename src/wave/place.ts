/**
 * Where work stands that has no ledger yet, and which wave a session is working on. Between the approval and `wave init` the brief is
 * all there is: without this the scripts said nothing there, or took it for a wave of an old release, and the build went on unseen.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { toLedger } from "../lib/next.js";
import { escape } from "../lib/py.js";
import { P, ROOT } from "./base.js";
import { sessionWaves } from "./touch.js";
import { children, exists, isDir, isFile, loads, nameOf, read, truthy } from "./values.js";

const DAY = 24 * 3600 * 1000;
/** The last change in a wave folder, two levels deep. */
export function touched(w: string): number {
  let last = 0;
  for (const dir of [w, ...fs.readdirSync(w, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(w, e.name))]) {
    for (const e of fs.readdirSync(dir)) {
      try { last = Math.max(last, fs.statSync(path.join(dir, e)).mtimeMs); } catch { /* a link to nowhere */ }
    }
  }
  return last;
}
/** Days without a change after which a brief nobody went on with is no longer shown as open work. */
export const FRESH = 3 * DAY;

export interface Place { state: "prepared" | "approved" | "light" | "handed over"; say: string }
/** The state of a wave folder without wave.json, or null when its brief cannot say it (a release before 5.0, no brief). */
export function place(w: string): Place | null {
  const task = P(w, "task"), slug = nameOf(w), status = path.join(w, "STATUS.md");
  if (exists(path.join(w, "wave.json")) || !isFile(task)) return null;
  if (isFile(status) && /^Tier [SML]\b(?!\/)/m.test(read(status))) return null;
  const text = read(task), is = (re: RegExp): boolean => re.test(text);
  if (is(/^Route:\s*direct\b/m) && is(/^Changed so far:/m)) {
    return is(/^Done:/m) ? { state: "handed over", say: "light work, handed over" } : { state: "light", say: `light work, not handed over · go on from ${task}` };
  }
  if (!is(/^STATUS:\s*APPROVED\b/m)) return { state: "prepared", say: `being prepared, not approved yet · go on from ${task}` };
  if (!is(/^Route:\s*feature-wave\b/m)) return null;
  return { state: "approved", say: `approved, but it has no ledger: no script sees the build, and nobody is called to test it · next: ${toLedger(slug)}` };
}

const closed = (w: string): boolean => {
  const book = path.join(w, "wave.json");
  try { return exists(book) && truthy(loads(read(book)).get("closed")); } catch { return true; } // unreadable: no hint can rest on it
};
/** Does a text name this wave: its folder, `wave <slug>`, or a slug that is no everyday word? */
const names = (text: string, slug: string): boolean =>
  new RegExp(`(?:\\.(?:wave|qa)[\\\\/]+|\\bwave\\s+(?:[a-z-]+\\s+)?["'\`]?${slug.includes("-") ? `|(?<![\\w-])` : ""})${escape(slug)}(?![\\w-])`, "i").test(text);

/**
 * The open wave a call belongs to: the one it names, else the one this session wrote into last, else the only one at work today.
 * Several open waves and no sign which one it is: null, since a hint about somebody else's wave is worse than none.
 */
export function waveOf(text: string, session: string): string | null {
  const open = children(path.join(ROOT, ".wave")).filter((w) => isDir(w) && !closed(w)), named = open.filter((w) => names(text, nameOf(w)));
  if (named.length === 1) return named[0]!;
  const mine = session ? sessionWaves(session).map((s) => (named.length ? named : open).find((w) => nameOf(w) === s)).filter((w) => w !== undefined) : [];
  if (mine.length) return mine.at(-1)!;
  const now = open.filter((w) => Date.now() - touched(w) <= DAY);
  return now.length === 1 ? now[0]! : null;
}
