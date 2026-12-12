# The `proof-first loop` command, first slice

These are the criteria for the command that turns a spec into criteria and
failing tests for the developer to approve. This slice stops at approval:
implementation and review come later. Each `##` heading is one criterion:
its ID, then what must be true. Each test names the criterion it proves,
like `[LOOP-1]`.

Words used below:

- **Spec:** a file the developer writes, saying what they want built.
- **Start commit:** the commit `HEAD` points to when the loop starts.
- **The branch:** the branch the loop makes for this spec.
- **Session:** one run of an agent in one role, `test-writer` or
  `cheater`, through an agent adapter. Tests use a fake adapter, so no
  model runs.
- **Report:** a file a session writes for the loop. Its path is outside the
  session's folder.
- **Refused:** the loop exits 2, says why, and makes no branch.

## LOOP-1: `proof-first loop --spec <file>` starts a branch for the spec

Run anywhere in a repository whose start commit has a settings file, the
loop makes the branch `proof-first/<name>` from the start commit, where
`<name>` is the spec file's name without its extension, so `specs/add.md`
gives `proof-first/add`. Without a settings file at the start commit it's
refused naming `init`. A spec file that's missing or holds only whitespace
is refused naming the file, and so is a branch that already exists, naming
the branch. Any option other than `--spec` and `--permission-mode` (PERM-1)
is refused naming it.
`proof-first --help` lists `loop`.

## LOOP-2: The loop leaves the developer's checkout alone

After the loop, whether it reached approval or stopped on an error, the
working tree, the index, the current branch, the stash, the other branches
and the list of worktrees are as they were. Changes that aren't committed
never reach a session.

## ROLE-1: Each role's instructions ship with proof-first

Each session gets its role's skill: the text of `skills/<role>.md` in the
proof-first package, unchanged. The loop never writes a skill into the
project or the branch.

## ROLE-2: Each session works in a folder of its own

Every session's folder is outside the developer's working tree, and none
is left behind when the loop ends. The loop's own commits are never
signed, even when git is set to sign commits, because a signature is the
developer's approval.

## TW-1: The test-writer works from the spec

The first session is the test-writer's, in a checkout of the branch. Its
task holds the spec's text exactly as written, the criteria folder and the
test paths from the settings at the start commit, and the stub marker.

## TW-2: The test-writer's work becomes a commit on the branch

When a test-writer session ends, everything it added, changed or removed in
its folder is committed on the branch, whether or not it committed itself.
If after the first test-writer session the branch has no change from the
start commit, the loop stops with exit 2, naming the test-writer.

## CHEATER-1: One cheater session tries to cheat the tests

After the first test-writer session, exactly one cheater session runs,
whatever it reports. Its folder holds the files of the branch's commit and
nothing else: no git history, so no commit messages, and no test-writer
report or spec. Its task doesn't hold the spec either. Nothing it writes
reaches the branch.

## CHEATER-2: The cheater reports its gaps in its report

Each line of the cheater's report that starts with `- ` is one gap. A
report with no such line means nothing got through. With no report at all,
the loop stops with exit 2, naming the cheater, and the branch keeps the
test-writer's commit.

## FIX-1: Gaps go back to the test-writer once

When the cheater reports gaps, a second test-writer session runs on the
branch with every gap line, as the cheater wrote it, in its task. When it
reports none, there's no second session. There's never a third
test-writer session.

## STOP-1: The loop stops for approval with a summary

When the sessions are done, the loop runs the tests on the branch's last
commit the way `check` runs them on an approved commit, and prints:

- each criterion the branch added or changed, as `ID: title`, and no
  criterion it left alone;
- `Criteria: <before> → <after>` and `Tests: <before> → <after>`, counted
  after the first test-writer session and at the end;
- each gap the cheater reported, and the last test-writer report, if there
  is one;
- each file the branch changed outside the criteria folder and the test
  paths;
- each finding of the RED, TRACE and JUNIT criteria at the last commit;
- the branch's name and the line `Proof-Approved: <hash>`, with the
  approval hash of the last commit under the settings at the start commit.

It exits 0 with no findings and 1 with findings. It never makes the
approval commit.

## ADAPT-1: The `loop` command runs sessions with Claude Code

Each session runs `claude` from `PATH` non-interactively, with `-p`, in the
session's folder, with the role's skill, the task and the report's path in
its prompt, and `PROOF_FIRST_ROLE` and `PROOF_FIRST_REPORT` set to the role
and the report's path. The loop waits for it to exit. If `claude` can't be
started or exits with a code other than 0, the loop stops with exit 2,
naming the role.

## PERM-1: Sessions run with a permission mode the developer can choose

`proof-first loop` takes an optional `--permission-mode <mode>`, where the
mode is one of Claude Code's: `acceptEdits`, `auto`, `bypassPermissions`,
`manual`, `dontAsk` or `plan`. Without it, sessions run with `acceptEdits`.
Every session runs `claude` with `--permission-mode` set to that mode, and
with the project's test command, from the settings at the start commit,
allowed through `--allowedTools`, so by default a session can edit files
and run the tests but nothing else. Any other mode is refused with exit 2,
naming it, before a branch is made or a session starts. The help lists the
option.
