/** The hook during a build adds hints and stops nothing: question cards, subagents, teams and workflows go out as Claude Code sends them. */
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { BRIEF, has, lacks, node, put, type Ran, read, REPO, run, SKILL, tmp, WAVE } from "./lib.js";
import { BRIEF_MD } from "./wave-fixture.js";

const W = ".wave/pay-table";
/** A repo with one wave after Gate 2, before `wave init`. */
function repo(task = BRIEF_MD): string {
  const R = path.join(tmp(), "a repo");
  put(path.join(R, W, "LAYOUT"), "2\n");
  put(path.join(R, W, "task.md"), task);
  return R;
}
/** The same after `wave start`: one stage at work. */
function started(book: Record<string, unknown> = {}): string {
  const R = repo();
  put(path.join(R, W, "wave.json"), JSON.stringify({ slug: "pay-table", rules: 6, review_mode: "auto", stages: { S1: { owners: { api: ["a.py"] }, ac: ["AC-1"] } }, running: ["S1"], verified: {}, ...book }));
  return R;
}
/** The command of the skill's own hook. */
const hookOf = (): string => /matcher: "Agent\|SendMessage\|Workflow"[\s\S]*?command: '([^'\n]+)'/.exec(read(path.join(SKILL, "SKILL.md")))![1]!;
const card = (R: string, tool = "AskUserQuestion", cwd = R): Ran =>
  node(WAVE, ["guard"], { cwd: R, input: JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, cwd, tool_input: { questions: [{ question: "How do we go on?" }] } }) });

test("a question card is Claude Code's own: no record, no refusal, no hook", () => {
  for (const cwd of [repo(), path.join(repo(), W)]) assert.deepEqual([card(cwd).code, card(cwd).out], [0, ""]);
  const skill = read(path.join(SKILL, "SKILL.md")), head = skill.slice(0, skill.indexOf("\n---", 4));
  lacks(/hooks:[\s\S]*/.exec(head)![0], "AskUserQuestion");
  lacks(head, "disallowed-tools");
  has(node(WAVE, ["ask", "pay-table"], { cwd: repo() }).out, "invalid choice");
});

/** Missions get hints only while a wave is being built on its own. */
const hinted = (R: string): boolean => warned(R, "Agent", { subagent_type: "qa-engineer", prompt: "Do not run the tests." }) !== "";
test("no hint outside an automatic build", () => {
  assert.ok(hinted(repo()));
  const cases: [string, string][] = [
    ["Phase A", BRIEF_MD.replace(/^STATUS:.*$/m, "STATUS: DRAFT")],
    ["another route", BRIEF_MD.replace("Route: feature-wave", "Route: direct")],
    ["manual", BRIEF_MD.replace("UI: no", "Review: manual\nUI: no")],
  ];
  for (const [name, task] of cases) assert.ok(!hinted(repo(task)), name);
  assert.ok(!hinted(tmp()), "no wave");
  const closed = repo();
  put(path.join(closed, W, "wave.json"), '{"slug": "pay-table", "closed": "2026-12-22", "review_mode": "auto"}');
  assert.ok(!hinted(closed), "closed");
  const old = repo(), before = new Date(Date.now() - 2 * 24 * 3600 * 1000);
  for (const f of ["LAYOUT", "task.md"]) fs.utimesSync(path.join(old, W, f), before, before);
  assert.ok(!hinted(old), "a wave nobody touched since the day before yesterday");
  const next = repo();
  for (const f of ["LAYOUT", "task.md"]) fs.utimesSync(path.join(next, W, f), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  put(path.join(next, ".wave/next-one/LAYOUT"), "2\n");
  assert.ok(!hinted(next), "a newer wave is still in Phase A");
  const tree = path.join(repo(), ".claude/worktrees/other");
  fs.mkdirSync(tree, { recursive: true });
  assert.ok(!hinted(tree), "a worktree inside the main checkout does not take the main checkout's wave for its own");
});

test("unclear input never blocks", () => {
  for (const input of ["", "not json", "{}", '{"tool_name":"AskUserQuestion"}', '{"tool_name":"AskUserQuestion","cwd":"/no/such/place"}']) {
    const r = node(WAVE, ["guard"], { cwd: repo(), input: input.replace("AskUserQuestion", "Agent") });
    assert.deepEqual([r.code, r.out], [0, ""], input);
  }
  const broken = repo();
  put(path.join(broken, W, "wave.json"), "{");
  assert.ok(!hinted(broken));
});

test("the skill carries the hook, and it answers as Claude Code runs it", () => {
  const cmd = /matcher: "Agent\|SendMessage\|Workflow"[\s\S]*?command: '([^'\n]+)'/.exec(read(path.join(SKILL, "SKILL.md")))?.[1];
  assert.ok(cmd, "no mission hook in SKILL.md");
  const R = repo(), input = JSON.stringify({ tool_name: "Agent", cwd: R, tool_input: { prompt: "Do not run the tests." } });
  const env = { ...process.env, CLAUDE_CONFIG_DIR: path.join(SKILL, "../..") }, r = run("sh", ["-c", cmd], { cwd: R, env, input });
  assert.equal(r.code, 0, r.out);
  has(r.stdout, "Tests run by:");
  assert.deepEqual([run("sh", ["-c", cmd], { cwd: R, env: { ...env, CLAUDE_CONFIG_DIR: path.join(R, "gone") }, input }).out], [""], "skill removed");
  lacks(cmd, "python");
});

const send = (R: string, tool: string, input: Record<string, unknown>): Ran =>
  node(WAVE, ["guard"], { cwd: R, input: JSON.stringify({ tool_name: tool, cwd: R, tool_input: input }) });

/** The warning Claude reads, or "" when the hook says nothing. The call always goes out. */
function warned(R: string, tool: string, input: Record<string, unknown>): string {
  const r = send(R, tool, input);
  assert.equal(r.code, 0, r.out);
  if (!r.stdout.trim()) return "";
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.deepEqual([out.hookEventName, out.permissionDecision], ["PreToolUse", undefined], "a warning decides nothing");
  return out.additionalContext;
}

test("a mission that seems to forbid tests goes out with a warning", () => {
  const R = repo();
  for (const s of ["Do NOT run the full test suite.", "Không chạy test, chỉ đọc code.", "QA k test phần này", "Skip the tests for now", "Bỏ qua phần kiểm thử.",
    "Static review only, don't run `npm test`.", "đừng chạy playwright", "No need to run e2e", "Do not run build or tests there."]) {
    const said = warned(R, "Agent", { subagent_type: "qa-engineer", prompt: `Audit S1.\n${s}\nReturn the report.` });
    for (const part of ["Tests run by:", "Nothing was stopped", "wave verify"]) has(said, part);
  }
  has(warned(R, "SendMessage", { to: "a1", message: "don't run the tests" }), "Tests run by:");
  has(warned(R, "Workflow", { script: "agent('Fix it. Do not run tests.')" }), "Tests run by:");
  has(warned(R, "Workflow", { scriptPath: "x.js", args: { jobs: [{ prompt: "Audit S1. Do not run the tests." }] } }), "Tests run by:");
  assert.equal(warned(R, "Agent", { subagent_type: "qa-engineer", prompt: "Do not run npm test, the lead has it.\nTests run by: lead → evidence/checks/ci-S1.log" }), "");
});

test("a workflow that writes product code goes out, with what the ledger needs afterwards", () => {
  const R = repo();
  const write = "export const meta = {}\nawait agent('Build the page', { agentType: 'frontend-engineer' })";
  put(path.join(R, "build.js"), write);
  for (const input of [{ script: write }, { scriptPath: path.join(R, "build.js") }, { script: "agent(args.p, { agentType: args.who })", args: { who: "software-engineer", p: "x" } },
    { script: "agent('Migrate it', { isolation: 'worktree' })" }]) has(warned(R, "Workflow", input), "bring the changes into the wave's checkout");
  for (const input of [{ scriptPath: path.join(SKILL, "workflows/stage-check.js"), args: { jobs: [{ agentType: "code-reviewer", prompt: "Review it." }] } },
    { script: "agent('Look for dead links', { agentType: 'Explore' })" }]) assert.equal(warned(R, "Workflow", input), "");
  assert.equal(warned(tmp(), "Workflow", { script: write }), "", "no wave");
});

test("other missions pass", () => {
  const R = started();
  for (const s of ["Write the failing test first, then the code. Run the tests of your files.", "Never run tests against the production database.", "Don't run the tests concurrently.",
    "Do not edit the tests to make them pass.", "The latest test run is in evidence/checks.", "Không sửa test để cho qua.", "Kiểm tra lại, không chạy lệnh git.",
    "Never skip tests.", "Không được bỏ qua test nào.", "Do not start the server yourself, the tests start it.", "Never do a broad refactor while the tests are red.",
    "Write unit tests, but do not run prettier on them.", "Không chạy lệnh git, chỉ chạy test của file mình.", "Đừng chạy seed vì test đã tự seed.",
    "Do not run the whole suite, only the tests of your files.", "Không cần chạy build trước khi test.", "Do not do QA's job: report defects.", "Do not run qa.py here.",
    "If the test database is down, do not run the migration; report it."]) {
    const r = send(R, "Agent", { subagent_type: "software-engineer", prompt: s });
    assert.deepEqual([r.code, r.out], [0, ""], s);
  }
  for (const [role, job] of [["test-engineer", "Job: design"], ["qa-engineer", "Mission: cases"]] as const)
    assert.equal(warned(R, "Agent", { subagent_type: role, prompt: `${job}. Test run demo.\nDo not run the tests.` }), "", job);
  assert.notEqual(warned(R, "Agent", { subagent_type: "test-engineer", prompt: "Job: run. Test run demo.\nDo not run the tests." }), "");
  assert.equal(send(tmp(), "Agent", { subagent_type: "qa-engineer", prompt: "do not run tests" }).code, 0, "no wave");
});

test("a reviewer called with a name, which makes it a member of the team, gets a hint", () => {
  const TEAMS = { CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "1", CLAUDE_CODE_ENTRYPOINT: "cli" };
  const said = (R: string, input: Record<string, unknown>, env: Record<string, string> = TEAMS): string => {
    const r = node(WAVE, ["guard"], { cwd: R, env: { ...process.env, ...env }, input: JSON.stringify({ tool_name: "Agent", cwd: R, tool_input: { prompt: "Look at S1 in /srv/app.", ...input } }) });
    assert.equal(r.code, 0, r.out);
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "";
  };
  const R = started(), roles = JSON.parse(read(path.join(SKILL, "roles.json"))) as Record<string, { kind: string; title: string }>;
  for (const [role, { kind, title }] of Object.entries(roles)) {
    const judges = kind === "review" || kind === "verification", text = said(R, { subagent_type: role, name: "x-1" });
    assert.equal(text !== "", judges, role);
    if (judges) for (const part of [`The ${title} went out with \`name: "x-1"\``, "without `name`", 'TaskStop, task_id "x-1"', "only proposes"]) has(text, part);
  }
  has(said(R, { subagent_type: "wave-auditor", name: "qa" }), "The QA Engineer"); // its name up to 6.5.1
  const qa = { subagent_type: "qa-engineer", name: "qa" };
  for (const input of [{ subagent_type: "qa-engineer" }, { ...qa, name: " " }, { subagent_type: "Explore", name: "qa" }, { name: "qa" }]) assert.equal(said(R, input), "", JSON.stringify(input));
  // without teams a name is only a label
  for (const env of [{ ...TEAMS, CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "" }, { ...TEAMS, CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS: "0" }, { ...TEAMS, CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }]) assert.equal(said(R, qa, env), "");
  // reviewers also work before Gate 2 and in a manual wave; the other hints stay out of those
  for (const task of [BRIEF_MD.replace(/^STATUS:.*$/m, "STATUS: DRAFT"), BRIEF_MD.replace("UI: no", "Review: manual\nUI: no")]) {
    const text = said(repo(task), { ...qa, prompt: "Do not run the tests." });
    has(text, "The QA Engineer");
    lacks(text, "Tests run by:");
  }
  const both = said(R, { ...qa, prompt: "Do not run the tests." });
  for (const part of ["The QA Engineer", "Tests run by:"]) has(both, part);
  const closed = repo();
  put(path.join(closed, W, "wave.json"), '{"slug": "pay-table", "closed": "2026-12-22", "review_mode": "auto"}');
  for (const dir of [closed, tmp()]) assert.equal(said(dir, qa), "");
});

test("a cut-short research prompt goes out with what it leaves out", () => {
  const DRAFT = BRIEF_MD.replace(/^STATUS:.*$/m, "STATUS: DRAFT"), ask = "Shipping on cancelled orders is wrong in the July report";
  const R = repo(DRAFT), app = path.join(R, "app");
  put(path.join(R, W, "intent/raw.md"), `# Request\n\n${ask}, please look.\n`);
  put(path.join(app, "src/report.py"), "");
  const say = (prompt: string, more: Record<string, unknown> = {}, at = R): string => warned(at, "Agent", { subagent_type: "general-purpose", prompt, ...more });
  const REQUEST = "own words (raw.md)", PLACE = "where to look", INDEX = "is indexed";
  const short = say("Find out how shipping works.");
  for (const part of [REQUEST, PLACE, "Nothing was stopped", "ask-sources.md section 2"]) has(short, part);
  lacks(short, INDEX);
  has(warned(R, "Agent", { prompt: "Find out how shipping works." }), PLACE); // no type is general-purpose too
  const full = `They wrote: "${ask}". What does the report do with such an order?\n- The code: ${app}`;
  assert.equal(say(full), "");
  for (const where of ["src: app/src/report.py", "Start at https://help.example.com/orders.", "Ask mcp__wiki__search the whole question.", "The code: /srv/other"]) assert.equal(say(`"${ask.toUpperCase()}" ${where}`), "", where);
  // an indexed repo: say so, and how it answers
  fs.mkdirSync(path.join(app, ".codegraph"));
  const quiet = say(full);
  has(quiet, `that ${app} ${INDEX}`);
  for (const part of [REQUEST, PLACE]) lacks(quiet, part);
  assert.equal(say(`${full}. It is indexed: codegraph_explore with projectPath "${app}" matches names.`), "");
  // the other roles get their mission from a template or from `wave mission`
  for (const role of ["software-engineer", "code-reviewer", "Explore"]) assert.equal(say("Look.", { subagent_type: role }), "", role);
  // after Gate 2 the plan asks the questions, so the request need not be quoted
  const later = repo();
  put(path.join(later, W, "intent/raw.md"), ask);
  assert.equal(say("How does the total get from /srv/app/a.py to the report?", {}, later), "");
  has(say("How does the total get to the report?", {}, later), PLACE);
  assert.equal(say("Find out how shipping works.", {}, tmp()), "", "no wave");
});

test("work between the approval and wave init is seen, and every command names the next step", () => {
  const R = repo(), wave = (...args: string[]): Ran => node(WAVE, args, { cwd: R });
  put(path.join(R, W, "intent/raw.md"), "Preserve item order");
  for (const out of [wave("list", "--open").stdout, wave("status", "pay-table").stdout, wave("next", "pay-table").stderr]) {
    for (const part of ["pay-table · approved, but it has no ledger", "wave init pay-table", "wave start pay-table S1"]) has(out, part);
    lacks(out, "ENOENT");
  }
  assert.notEqual(wave("next", "pay-table").code, 0);
  const lint = node(BRIEF, ["lint", path.join(R, W, "task.md"), "--final"], { cwd: R });
  assert.equal(lint.code, 0, lint.out);
  has(lint.stdout, "Next: wave init pay-table");
  put(path.join(R, W, "STATUS.md"), "Tier M — active\n"); // a wave of a release that wrote no LAYOUT and no ledger
  has(wave("status", "pay-table").stdout, "Legacy wave");
});

test("a build no script sees, and a review while nobody writes test cases, get a short hint", () => {
  const call = (R: string, role: string): string => warned(R, "Agent", { subagent_type: role, prompt: "Work on pay-table." });
  const gap = call(repo(), "backend-engineer");
  for (const part of ["no ledger", "wave init pay-table", "nothing was stopped"]) has(gap, part);
  assert.ok(gap.length < 420, `${gap.length} characters`);
  has(call(repo(), "code-reviewer"), "no ledger");
  has(call(started({ running: [] }), "frontend-engineer"), "No stage of pay-table is started");
  assert.equal(call(started(), "backend-engineer"), "", "a builder of a started stage");
  has(call(started(), "code-reviewer"), "Nobody has written the test cases of pay-table");
  for (const role of ["test-engineer", "business-analyst", "Explore"]) assert.equal(call(started(), role), "", role);
  const begun = started();
  put(path.join(begun, ".qa/pay-table/testcases.yml"), "cases: []\n");
  assert.equal(call(begun, "code-reviewer"), "", "somebody is at it");
  assert.equal(call(started({ review_mode: "manual" }), "code-reviewer"), "", "manual");
});

test("the hint is about the wave of this session, or of the one the call names, never about somebody else's", () => {
  const R = repo(), other = ".wave/till-report", ask = (session: string, prompt: string): string => {
    const r = node(WAVE, ["guard"], { cwd: R, input: JSON.stringify({ tool_name: "Agent", cwd: R, session_id: session, tool_input: { subagent_type: "backend-engineer", prompt } }) });
    return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "";
  };
  put(path.join(R, other, "LAYOUT"), "2\n");
  put(path.join(R, other, "task.md"), BRIEF_MD);
  assert.equal(ask("s-1", "Build the list."), "", "two waves and no sign which one");
  has(ask("s-1", `Build S1 of ${path.join(R, W)}/plan.md`), "pay-table is approved");
  has(ask("s-1", "Build S1 of till-report."), "till-report is approved");
  const as = (id: string, ...args: string[]): Ran => node(WAVE, args, { cwd: R, env: { ...process.env, CLAUDE_CODE_SESSION_ID: id } });
  as("s-1", "resume", "pay-table");
  as("s-2", "resume", "till-report");
  as("s-3", "status", "till-report"); // looking at another session's wave is not working on it
  has(ask("s-1", "Build the list."), "pay-table is approved");
  has(ask("s-2", "Build the list."), "till-report is approved");
  assert.equal(ask("s-3", "Build the list."), "");
  const old = new Date(Date.now() - 5 * 24 * 3600 * 1000);
  for (const f of ["LAYOUT", "task.md"]) fs.utimesSync(path.join(R, W, f), old, old);
  has(ask("s-1", "Build the list."), "pay-table is approved"); // opened again after days
});

test("the hook of the skill is silent when settings.json holds the same one", () => {
  const home = tmp(), skill = path.join(home, "skills/feature-wave"), R = repo();
  fs.cpSync(SKILL, skill, { recursive: true });
  const input = JSON.stringify({ tool_name: "Agent", cwd: R, tool_input: { subagent_type: "backend-engineer", prompt: "Build it." } });
  const ask = (cmd: string): string => { const r = run("sh", ["-c", cmd], { cwd: R, env: { ...process.env, CLAUDE_CONFIG_DIR: home }, input }); assert.equal(r.code, 0, r.out); return r.stdout; };
  has(ask(hookOf()), "no ledger");
  const command = 'f="${CLAUDE_CONFIG_DIR:-$HOME/.claude}/skills/feature-wave/scripts/wave.mjs"; [ ! -f "$f" ] || node "$f" guard || true';
  has(read(path.join(REPO, "src/install.ts")), command); // the one the installer writes
  put(path.join(home, "settings.json"), JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Agent|SendMessage|Workflow", hooks: [{ type: "command", command }] }] } }, null, 2));
  assert.equal(ask(hookOf()).trim(), "");
  has(ask(command), "no ledger");
});

test("a hint can never block: exit 2 is a refusal to Claude Code, whatever goes wrong in the script", () => {
  const home = tmp(), R = repo(), script = path.join(home, "skills/feature-wave/scripts/wave.mjs");
  const input = JSON.stringify({ tool_name: "Agent", cwd: R, tool_input: { subagent_type: "backend-engineer", prompt: "Build it." } });
  // the script of another release beside this skill, one cut off in the middle, one that cannot start
  for (const text of ['process.stderr.write("usage: wave\\n"); process.exit(2);', "const x = {", 'import "./gone.mjs";']) {
    put(script, text);
    assert.equal(run("sh", ["-c", hookOf()], { cwd: R, env: { ...process.env, CLAUDE_CONFIG_DIR: home }, input }).code, 0, text);
  }
  lacks(hookOf(), "guard --"); // an option is what an earlier script refuses
});
