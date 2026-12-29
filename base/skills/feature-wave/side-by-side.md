# Several sessions in one project

A person may open one session per problem, in the CLI or in the desktop app, all in the same folder. That is the normal case and needs no preparation.

## Share the folder

- **Stay on the branch that is checked out.** Switching it, or `git stash`, `git reset`, `git clean`, changes the files under every other session in the folder. What needs another branch, a delivery or a repair of an open pull request, is done in a copy of its own (below), so the folder keeps its branch. When the person asks for a switch here, look first who else is at work, and say it. A `Note: … is on … now` beside a wave command means that somebody switched it under your wave: ask that session before you compare, test or commit here.
- **Know who else is here:** `wave list --open` (open waves, and files two of them own), `ListAgents` (the person's other sessions), `git status` (changes that are not yours). Look when you plan, and before you touch a file outside your plan.
- **Talk to the other session.** Claude Code delivers a `SendMessage` to another session of the same person. Send one when it helps: before you change a file that session works on, after you changed a contract or schema it uses, when you agree who goes first. State the fact and the files. A message is no permission: what needs the person's word still needs it.
- **When a message does not arrive.** Claude Code may hold it when the two sessions run in different permission modes, the desktop app drops a held one after 5 minutes, and a session in WSL and one on Windows itself do not reach each other. No answer means unknown, not yes: tell the person what the other session needs to know.
- **Keep to your own files.** Run a formatter, a codemod or `lint --fix` on your files only. A change you do not know is someone's work: leave it.
- **Who changed what is on record** for Write and Edit of the lead and of plain subagents. A member of an agent team is on record too once `npx feature-wave --teams` has put the hook into `settings.json`; a shell command never is. For a team the `Files:` line of the handoffs counts as well, so see that it is complete. `wave diff` names what other waves changed here, and `wave close` asks about a file nobody declared: answer it from what you know, and declare a file you did change, even when another wave owns it.
- **A red test caused by files another session has in work** is not your defect and no repair round. Tell that session and go on with your own checks. When the program does not build or start because of it, test in your own copy (below) instead of waiting.
- **One running app can serve all sessions.** Start your own on another port only when you need it. Two sessions that change the same database schema go one after the other.
- **Work handed to another session** keeps its test engineer: say in the message who writes and runs the test cases. When nobody says it, the session that runs the wave commands does.

## Your own copy, to test and to deliver

Everybody edits in the shared folder, and what one wave delivers is taken out of it. `wave copy SLUG` (several repos: `--repo <name>`, once for each) clones the repo into a folder outside the project, on the branch `feature/<slug>`, and puts only this wave's files into it. It prints the path; beside it stand the files it left alone, those another open wave changes too, and what is not in it. The shared folder is not touched, and the copy is no worktree: it needs no preparation, and a project that forbids worktrees can use it.

1. `cd "$(wave copy SLUG --repo <name>)"`. Install the dependencies there and bring the local settings the program needs, for a server a free port of its own.
2. {{solo:The person asks for a pull request or a branch of its own (a commit on the branch of this folder: "Commit" below): commit}}{{enterprise:The wave is closed: commit}} there, `git fetch origin`, `git merge origin/<target branch>`, solve conflicts, then run the checks and the P0 cases again: this is the first time the wave stands beside what others have delivered. Push {{solo:only when they asked for it}}{{enterprise:`feature/<slug>` and open the draft pull request (gates.md)}}.
3. A repair is made in the shared folder, where the wave's evidence and its builders are; `wave copy` again brings it over. A file that changed on the branch since, by a reviewer or the merge, is named and left alone: bring the two texts together by hand.
4. A file that two waves change holds the lines of both. Agree with the other session who delivers first; the second one delivers after the merge.
5. An open pull request without a wave: `git clone` the repo into a folder outside the project, `git remote set-url origin <the real remote>`, check out its branch, repair, test and push there.
6. Delete the copy when the pull request has landed. It stands in the temporary folder, which a restart may empty: `--to <folder>` for work of several days.

## A worktree, when sharing does not fit

It is an option, for the lead to choose or the person to ask for: two sessions need the same files at the same time, or a change leaves the project broken for long (an upgrade, a large migration). A project may forbid it, and it does not fit when `.wave/` stands in a parent folder of the repo: the wave commands do not find the ledger from there. A session that already runs in a worktree (`claude --worktree`, a background session, the Worktree switch of the desktop app) stays there.

1. In the repo folder: `git worktree add .claude/worktrees/<slug> -b {{solo:worktree-<slug>}}{{enterprise:feature/<slug>}} HEAD`, then `EnterWorktree({ path: "<its absolute path>" })`. `HEAD` keeps commits that are not pushed; a worktree Claude Code makes by itself starts from the default branch of the remote. One made with git is not removed by itself, so `.wave/`, which git ignores, is safe in it.
2. Unfinished changes of the opened folder are not in it. Copy the ones the work needs (`git diff --binary HEAD`, `git apply`), and the ignored files that `.worktreeinclude` names. Install the dependencies there.
3. Opened in a parent folder: `cd <repo>` first. A wave over several repos gets one folder `<parent>/.claude/worktrees/<slug>/` with one worktree per repo in it; go there with `cd`.
4. The whole team of a wave works in that one worktree. Ports, databases and caches are still shared with every other session.
5. {{solo:Bringing it back, when the person asks: commit in the worktree, `git merge <branch of the opened folder>` there, solve conflicts and run the checks again there, `ExitWorktree({ action: "keep" })`, then `git merge --ff-only worktree-<slug>` in the opened folder. Its branch moves forward without a switch. Git refuses when unfinished files are in the way and changes nothing: name them and let the person decide.}}{{enterprise:Delivery: merge the target branch into the worktree, solve conflicts and run the checks again there, push `feature/<slug>`, open the draft pull request (gates.md).}}
6. `git worktree remove <path>` once the result has landed, `wave close` has copied the records home and the person agrees.

## Commit

A wave needs no commit to go on. When it is closed, it is tested and open for the person to look at: offer the commit then. One "yes" is one commit; a standing wish ("commit every stage") holds for as long as they said.{{enterprise: The standing authorization in CLAUDE.md is such a wish: commit the closed wave on its branch.}}

In your own copy everything that changed is the wave's: `git add -A`, `git commit`. In the shared folder commit your own files and nothing else, whatever is staged:

```
wave files SLUG > <scratch>/files.txt &&
git --literal-pathspecs add --pathspec-from-file=<scratch>/files.txt &&
git --literal-pathspecs commit -m "<message>" --pathspec-from-file=<scratch>/files.txt
```

Keep the `&&`: `wave files` fails when the wave changed nothing there, and git given an empty list commits what another session has staged. In PowerShell run the lines one by one and stop at the first error.

Several repos: `--repo <name>` for each, with `git -C <name>`. Without a wave, name the files: `git --literal-pathspecs commit -m "<message>" -- <file>…`. `index.lock` exists: another session is committing, try again in a moment.
