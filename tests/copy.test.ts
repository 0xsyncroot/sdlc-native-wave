/** Several sessions edit one folder: nobody's branch is switched, and what one wave delivers is taken out into its own copy. */
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { has, lacks, node, put, type Ran, read as raw, run, tmp, WAVE } from "./lib.js";
import { BRIEF_MD } from "./wave-fixture.js";

const ID = ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false"];
const git = (cwd: string, ...args: string[]): string => { const r = run("git", [...ID, "-C", cwd, ...args]); assert.equal(r.code, 0, r.out); return r.stdout; };
/** Text without the line ends that git turns round in a checkout on Windows. */
const read = (p: string): string => raw(p).replaceAll("\r\n", "\n");
const NL = (n: number, change: Record<number, string> = {}): string => Array.from({ length: n }, (_, i) => `${change[i] ?? `line ${i}`}\n`).join("");

/** A project folder that is no repository itself, with the repo `be`, its remote, a ledger over it and another session's unfinished work. */
function project(): { root: string; be: string; remote: string; wave: (...args: string[]) => Ran; copy: string } {
  const top = tmp(), root = path.join(top, "my project"), be = path.join(root, "be"), remote = path.join(top, "remote.git");
  put(path.join(be, "api.txt"), NL(30));
  put(path.join(be, "old.txt"), "gone soon\n");
  put(path.join(be, "other.txt"), "other\n");
  put(path.join(be, ".gitignore"), "node_modules/\n");
  put(path.join(be, "run.sh"), "echo hi\n");
  run("git", ["init", "-q", "-b", "main", be]);
  git(be, "add", "-A"); git(be, "commit", "-qm", "start");
  run("git", ["init", "-q", "--bare", "-b", "main", remote]);
  git(be, "remote", "add", "origin", remote); git(be, "push", "-q", "origin", "main");
  put(path.join(root, ".wave/pay-table/LAYOUT"), "2\n");
  put(path.join(root, ".wave/pay-table/task.md"), BRIEF_MD);
  put(path.join(root, ".wave/pay-table/intent/raw.md"), "Preserve item order");
  const wave = (...args: string[]): Ran => node(WAVE, args, { cwd: root });
  for (const args of [["init", "pay-table"], ["plan", "pay-table", "S1", "--ac", "AC-1"], ["assign", "pay-table", "S1", "b-api", "be/api.txt", "be/old.txt", "be/new dir/new.txt", "be/run.sh"]]) assert.equal(wave(...args).code, 0, wave(...args).out);
  put(path.join(be, "api.txt"), NL(30, { 2: "of this wave" }));
  put(path.join(be, "new dir/new.txt"), "new\n");
  fs.unlinkSync(path.join(be, "old.txt"));
  put(path.join(be, "other.txt"), "half done, does not compile\n"); // another session's
  return { root, be, remote, wave, copy: path.join(top, "copies/be") };
}

test("a copy holds this wave's files on its own branch, and the shared folder stays as it is", () => {
  const { be, remote, wave, copy } = project(), before = git(be, "status", "--porcelain", "-b");
  const made = wave("copy", "pay-table", "--repo", "be", "--to", copy);
  assert.equal(made.code, 0, made.out);
  assert.equal(made.stdout.trim(), copy); // the path alone, so that a command can go on with it
  assert.equal(git(copy, "branch", "--show-current").trim(), "feature/pay-table");
  assert.equal(git(copy, "remote", "get-url", "origin").trim(), remote);
  assert.equal(git(copy, "remote").trim(), "origin", "no way back into the shared folder");
  assert.equal(read(path.join(copy, "api.txt")), NL(30, { 2: "of this wave" }));
  assert.equal(read(path.join(copy, "new dir/new.txt")), "new\n");
  assert.ok(!fs.existsSync(path.join(copy, "old.txt")));
  assert.equal(read(path.join(copy, "other.txt")), "other\n", "without the unfinished work of the others");
  has(made.stderr, "3 file(s) put in");
  has(made.stderr, "Nothing is committed or pushed");
  has(made.stderr, "what git ignores");
  assert.equal(git(be, "status", "--porcelain", "-b"), before, "no branch switched, no file touched");

  // delivered from the copy: a colleague's line on the target stays
  const mate = path.join(path.dirname(copy), "mate");
  run("git", ["clone", "-q", remote, mate]);
  put(path.join(mate, "api.txt"), NL(30, { 20: "of a colleague" }));
  git(mate, "commit", "-qam", "colleague"); git(mate, "push", "-q", "origin", "main");
  git(copy, "add", "-A"); git(copy, "commit", "-qm", "wave"); git(copy, "fetch", "-q", "origin"); git(copy, "merge", "-q", "--no-edit", "origin/main");
  assert.equal(read(path.join(copy, "api.txt")), NL(30, { 2: "of this wave", 20: "of a colleague" }));
  git(copy, "push", "-q", "origin", "feature/pay-table");

  // a second round: what the wave changed since comes in; what changed on the branch meanwhile is named, never replaced
  put(path.join(be, "new dir/new.txt"), "new, repaired\n");
  put(path.join(be, "api.txt"), NL(30, { 2: "of this wave, repaired" }));
  const again = wave("copy", "pay-table", "--repo", "be", "--to", copy);
  assert.equal(again.code, 0, again.out);
  assert.equal(read(path.join(copy, "new dir/new.txt")), "new, repaired\n");
  has(read(path.join(copy, "api.txt")), "of a colleague");
  has(again.stderr, "Left alone, changed on the branch since: api.txt");
  assert.equal(git(copy, "status", "--porcelain").trim(), 'M "new dir/new.txt"');
});

test("what the wave undid in the shared folder is undone in the copy too", () => {
  const { be, wave, copy } = project(), refresh = (): Ran => wave("copy", "pay-table", "--repo", "be", "--to", copy);
  assert.equal(refresh().code, 0);
  put(path.join(be, "api.txt"), NL(30)); // back to what it was
  fs.unlinkSync(path.join(be, "new dir/new.txt")); // a new file that is not wanted after all
  const r = refresh();
  has(r.stderr, "2 put back as they were");
  assert.equal(git(copy, "status", "--porcelain").trim(), "D old.txt");
  put(path.join(be, "old.txt"), "gone soon\n"); // the last change too: nothing is left, and the copy still follows
  assert.equal(refresh().code, 0);
  assert.equal(git(copy, "status", "--porcelain").trim(), "");
  has(refresh().stderr, "Nothing to commit in be");
  // undone here, but somebody went on with it on the branch: named, not taken away
  put(path.join(be, "api.txt"), NL(30, { 2: "of this wave" }));
  assert.equal(refresh().code, 0);
  put(path.join(copy, "api.txt"), NL(30, { 2: "of this wave", 9: "of a reviewer" }));
  put(path.join(be, "api.txt"), NL(30));
  has(refresh().stderr, "Left alone, changed on the branch since: api.txt");
  has(read(path.join(copy, "api.txt")), "of a reviewer");
});

test("a link stays a link", { skip: process.platform === "win32" ? "links need a right of their own there" : false }, () => {
  const { be, wave, copy } = project(), at = path.join(copy, "run.sh"), refresh = (): Ran => wave("copy", "pay-table", "--repo", "be", "--to", copy);
  const link = (target: string): void => { fs.rmSync(path.join(be, "run.sh")); fs.symlinkSync(target, path.join(be, "run.sh")); };
  link("api.txt");
  assert.equal(refresh().code, 0, refresh().out);
  assert.equal(fs.readlinkSync(at), "api.txt");
  has(refresh().stderr, "0 file(s) put in, 4 the same already");
  link("new dir"); // to a folder
  assert.equal(refresh().code, 0);
  assert.equal(fs.readlinkSync(at), "new dir");
  fs.rmSync(path.join(be, "run.sh"));
  put(path.join(be, "run.sh"), "echo again\n"); // a file again: its text must not go where the link led
  assert.equal(refresh().code, 0);
  assert.ok(fs.lstatSync(at).isFile());
  assert.equal(read(at), "echo again\n");
  assert.equal(read(path.join(copy, "api.txt")), NL(30, { 2: "of this wave" }));
});

test("a copy that is gone is made again as the first one was", () => {
  const { be, wave, copy } = project();
  assert.equal(wave("copy", "pay-table", "--repo", "be", "--to", copy).code, 0);
  fs.rmSync(copy, { recursive: true, force: true });
  put(path.join(be, "api.txt"), NL(30, { 2: "of this wave, later" }));
  const r = wave("copy", "pay-table", "--repo", "be", "--to", copy);
  has(r.stderr, "New copy on branch feature/pay-table: 3 file(s) put in");
  lacks(r.stderr, "Left alone");
  assert.equal(read(path.join(copy, "api.txt")), NL(30, { 2: "of this wave, later" }));
});

test("a new copy goes on from a branch that was pushed, and the refusals say what to do", () => {
  const { be, wave, copy, root } = project();
  assert.equal(wave("copy", "pay-table", "--repo", "be", "--to", copy).code, 0);
  git(copy, "add", "-A"); git(copy, "commit", "-qm", "round one"); git(copy, "push", "-q", "origin", "feature/pay-table");
  git(be, "fetch", "-q", "origin");
  put(path.join(be, "api.txt"), NL(30, { 2: "of this wave", 5: "review answered" }));
  const second = path.join(path.dirname(copy), "second"), r = wave("copy", "pay-table", "--repo", "be", "--to", second);
  assert.equal(r.code, 0, r.out);
  has(git(second, "log", "--oneline", "-1"), "round one");
  assert.equal(git(second, "diff", "--numstat").trim(), "1\t1\tapi.txt");
  has(wave("copy", "pay-table").stderr, "--repo be");
  has(wave("copy", "pay-table", "--repo", "be", "--to", path.join(root, "copy")).stderr, "outside the project folder");
  const taken = path.join(path.dirname(copy), "taken");
  put(path.join(taken, "mine.txt"), "x");
  has(wave("copy", "pay-table", "--repo", "be", "--to", taken).stderr, "no git repository");
  const own = tmp(), plain = node(WAVE, ["copy", "pay-table", "--repo", "be"], { cwd: root, env: { ...process.env, TMPDIR: own, TEMP: own, TMP: own } }), at = plain.stdout.trim();
  assert.equal(plain.code, 0, plain.out);
  has(at.split(path.sep).join("/"), "wave-copies/my project-pay-table/be");
});

test("a file that another open wave changes too is named when the copy is made", () => {
  const { root, wave, copy } = project();
  for (const [f, text] of [["LAYOUT", "2\n"], ["task.md", BRIEF_MD], ["intent/raw.md", "Preserve item order"]] as const) put(path.join(root, ".wave/till-report", f), text);
  for (const args of [["init", "till-report"], ["plan", "till-report", "S1", "--ac", "AC-1"], ["assign", "till-report", "S1", "b-api", "be/api.txt"]]) assert.equal(wave(...args).code, 0);
  has(wave("copy", "pay-table", "--repo", "be", "--to", copy).stderr, "Another open wave changes these too, so the copy may hold its lines: api.txt (till-report)");
});

test("a branch that somebody switched under the wave is told in one line, beside the output a script reads", () => {
  const { be, wave } = project();
  lacks(wave("status", "pay-table").stderr, "was on main");
  git(be, "stash", "-q", "-u"); git(be, "switch", "-qc", "feature/till-report"); git(be, "stash", "pop", "-q");
  for (const args of [["status", "pay-table"], ["files", "pay-table", "--repo", "be"], ["start", "pay-table", "S1"]]) {
    const r = wave(...args);
    has(r.stderr, "be is on feature/till-report now and was on main when the wave began", args.join(" "));
    lacks(r.stdout, "was on main");
  }
  git(be, "switch", "-qc", "feature/pay-table"); // the wave's own
  lacks(wave("status", "pay-table").stderr, "was on main");
});
