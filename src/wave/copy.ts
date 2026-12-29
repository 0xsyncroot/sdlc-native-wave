/**
 * `wave copy`: a clone of a repo, outside the project, that holds only this wave's files on its own branch. Several sessions
 * edit one folder, so that folder never shows one wave alone: it holds the unfinished files of the others, and its branch
 * belongs to everybody. What is delivered is built, tested and committed in the copy; the folder stays as it is.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { eprint, print, splitlines, strip } from "../lib/py.js";
import { check, mkdirs, ROOT, run } from "./base.js";
import { baseOf, ownIn, repoOf, sharedFiles, unowned } from "./scope.js";
import { Dict, exists, isChildError, isInside, nameOf, parent } from "./values.js";

/** Settings of the repo itself that change what git writes or who signs; a clone does not take them along. */
const LOCAL = ["user.name", "user.email", "core.autocrlf", "core.eol", "core.longpaths", "core.hooksPath"];
const orNull = (...cmd: string[]): string | null => { try { return strip(run("git", ...cmd)) || null; } catch (e) { if (isChildError(e)) return null; throw e; } };
/** What stands at a path itself; a link is a link, whatever it leads to. */
const kind = (p: string): "file" | "link" | "other" | null => { const s = fs.lstatSync(p, { throwIfNoEntry: false }); return !s ? null : s.isSymbolicLink() ? "link" : s.isFile() ? "file" : "other"; };
/** What git would store for these files of a checkout, so line ends that a checkout turns round make no difference. For a link that is its target. */
function blobs(dir: string, files: string[], commit: string): Map<string, string> {
  const here = files.filter((f) => kind(path.join(dir, f)) === "file"), out = new Map<string, string>();
  for (let i = 0; i < here.length; i += 100) {
    const some = here.slice(i, i + 100), ids = splitlines(run("git", "-C", dir, "hash-object", "--", ...some));
    some.forEach((f, k) => out.set(f, ids[k]!));
  }
  for (const f of files.filter((x) => kind(path.join(dir, x)) === "link")) {
    const target = Buffer.from(process.platform === "win32" ? fs.readlinkSync(path.join(dir, f)).replaceAll("\\", "/") : fs.readlinkSync(path.join(dir, f)));
    out.set(f, createHash(commit.length === 64 ? "sha256" : "sha1").update(`blob ${target.length}\0`).update(target).digest("hex")); // git's own name for it
  }
  return out;
}
/** The same for the commit the wave began at. */
function blobsAt(dir: string, commit: string, files: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < files.length; i += 100) {
    for (const row of run("git", "-C", dir, "ls-tree", "-z", commit, "--", ...files.slice(i, i + 100)).split("\0")) {
      const [head, name] = row.split("\t") as [string, string | undefined];
      if (name !== undefined) out.set(name, head.split(" ")[2]!);
    }
  }
  return out;
}
const runs = (p: string): number => fs.statSync(p).mode & 0o111;
const some = (xs: string[]): string => xs.slice(0, 12).join(", ") + (xs.length > 12 ? ` (+${xs.length - 12})` : "");

export function copyOut(d: Dict, repo: string | null, to: string | null, branch: string | null): void {
  const slug: string = d.at("slug"), list = ownIn(d, repo, true), name = repo ?? ".", src = repoOf(name), base = baseOf(d, name);
  check(base, "No git base was recorded at init: make the copy by hand (git clone, then this wave's files)");
  const top = orNull("-C", src, "rev-parse", "--show-toplevel") ?? src, sub = orNull("-C", src, "rev-parse", "--show-prefix") ?? "";
  const dir = path.resolve(to ?? path.join(os.tmpdir(), "wave-copies", `${nameOf(ROOT)}-${slug}`, nameOf(top)));
  check(dir !== ROOT && !isInside(dir, ROOT), "The copy must be outside the project folder: there it would count as a repo of the project");
  const told: Dict = d.init("copies", new Dict()).init(name, new Dict()), mine: Dict = exists(dir) ? told.init(dir, new Dict()) : new Dict(), fresh = !exists(dir), put: string[] = [], theirs: string[] = [], skipped: string[] = [];
  // brought over before and no change of the wave any more: undone in the shared folder, so undone here too
  const undone = ([...mine.keys()] as string[]).filter((f) => !list.includes(f));
  if (!list.length && !undone.length) ownIn(d, repo); // says that there is nothing to take out
  if (fresh) {
    const url = orNull("-C", src, "remote", "get-url", "origin"), on = branch ?? `feature/${slug}`;
    mkdirs(parent(dir));
    run("git", "clone", "-q", "--no-checkout", "-o", "folder", top, dir);
    for (const k of LOCAL) { const v = orNull("-C", src, "config", "--local", "--get", k); if (v) run("git", "-C", dir, "config", k, v); }
    // a branch that was pushed before goes on from there; the remote itself is asked by whoever delivers (git fetch)
    const from = orNull("-C", src, "rev-parse", "--verify", "-q", `refs/remotes/origin/${on}`) ?? orNull("-C", src, "rev-parse", "--verify", "-q", `refs/heads/${on}`) ?? base;
    if (from !== base) run("git", "-C", dir, "fetch", "-q", top, from);
    run("git", "-C", dir, "checkout", "-q", "-B", on, from);
    run("git", "-C", dir, "remote", "remove", "folder"); // nothing is ever pushed back into the shared folder
    if (url) run("git", "-C", dir, "remote", "add", "origin", url);
  }
  check(exists(path.join(dir, ".git")), `${dir} exists and is no git repository: name another folder with --to`);
  const inCopy = path.join(dir, sub), files = list.filter((f) => kind(path.join(src, f)) !== "other");
  skipped.push(...list.filter((f) => !files.includes(f)));
  const want = blobs(src, files, base), now = blobs(inCopy, [...files, ...undone], base), began = blobsAt(src, base, [...files, ...undone]);
  for (const f of files) {
    const from = path.join(src, f), goal = path.join(inCopy, f), text = want.get(f) ?? null;
    if (text !== (now.get(f) ?? null)) {
      // changed on the branch since this wave last put it there, by a reviewer or a merge: two texts to bring together, not one to replace.
      // A new copy goes on from the commit the wave began at, or from a branch that holds what an earlier copy brought.
      const there = now.get(f) ?? null, known = mine.has(f) ? [mine.at(f)] : [began.get(f) ?? null, ...[...told.values()].map((c: Dict) => c.get(f))];
      if (!known.includes(there)) { theirs.push(f); continue; }
      fs.rmSync(goal, { force: true }); // first, or a link that stood here would take the text to the place it leads to
      if (text !== null) mkdirs(parent(goal));
      if (kind(from) === "link") fs.symlinkSync(fs.readlinkSync(from), goal);
      else if (text !== null) fs.copyFileSync(from, goal);
      put.push(f);
    } else if (kind(from) === "file" && kind(goal) === "file" && runs(from) !== runs(goal)) { fs.chmodSync(goal, fs.statSync(from).mode); put.push(f); }
    mine.set(f, text);
  }
  for (const f of undone) {
    const there = now.get(f) ?? null, first = began.get(f) ?? null;
    if (there !== first && there !== mine.at(f)) { theirs.push(f); continue; }
    if (there !== first) fs.rmSync(path.join(inCopy, f), { force: true });
    if (there !== first && first !== null) run("git", "--literal-pathspecs", "-C", inCopy, "restore", `--source=${base}`, "--worktree", "--", f);
    mine.delete(f);
  }
  told.set(dir, mine);
  print(dir);
  eprint(`${fresh ? "New copy" : "Copy brought up to date"} on branch ${orNull("-C", dir, "branch", "--show-current") ?? "(none)"}: ${put.length} file(s) put in, ${files.length - put.length - theirs.filter((f) => files.includes(f)).length} the same already${undone.length ? `, ${undone.filter((f) => !theirs.includes(f)).length} put back as they were` : ""}. Nothing is committed or pushed.`);
  if (theirs.length) eprint(`Left alone, changed on the branch since: ${some(theirs)}. Bring them together by hand: the wave's text is in ${src}`);
  const both = [...sharedFiles(d)].map(([f, s]): [string, string] => [name === "." ? f : f.slice(name.length + 1), s]).filter(([f]) => list.includes(f));
  if (both.length) eprint(`Another open wave changes these too, so the copy may hold its lines: ${some(both.map(([f, s]) => `${f} (${s})`))}`);
  const loose = unowned(d).own.filter((f) => name === "." || f.startsWith(name + "/"));
  if (loose.length) eprint(`Changed, no stage owns it, so not in the copy: ${some(loose)}`);
  if (skipped.length) eprint(`A folder or submodule, not copied: ${some(skipped)}`);
  if (fresh) eprint("Not in it either: what git ignores (dependencies, build output, local settings). Install and set up there what the program needs.");
}
