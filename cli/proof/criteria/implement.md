# Approval and the implementer

These are the criteria for what happens when the loop stops for approval
(STOP-1 in `loop.md`), and for the implementer that builds the code once
the developer approves. The words in `loop.md` and `check.md` mean the same
here. Each `##` heading is one criterion: its ID, then what must be true.
Each test names the criterion it proves, like `[PICK-1]`.

Words used below:

- **Start:** the working tree's files when the loop started, as in
  `loop.md`.
- **Session files:** the files outside the protected files that the
  sessions added, changed or removed since the start, the ones STOP-1
  lists as changed outside the criteria and tests. Stubs are usually here.
- **Approval command:** the `git commit -S --trailer "Proof-Approved: <hash>"`
  command STOP-1 prints.

## PICK-1: The loop asks what to do with the criteria and tests

After printing its summary (STOP-1), the loop asks `What next?` in the
terminal, with the same menu as every other question (TERM-1) and the
choices `Approve`, `Request a revision` and `Quit`, in that order, with
`Quit` highlighted at first. Cancelling the question is the same as
picking `Quit`. Without a terminal nothing is asked, and the loop ends as
if `Quit` were picked.

## SIGN-1: Approve makes the signed approval commit

Picking `Approve` makes one commit on top of `HEAD`, on the current branch,
with `git commit` and the developer's own git settings, so their signing
key, signing program and hooks are used as usual. The commit is signed
(`-S`). Its message is `Approve criteria and tests`, then an empty line,
then `Proof-Approved: <hash>`, with the same hash the approval command
shows. It holds the protected files exactly as they are in the working
tree, and the session files, so the stubs the tests fail on are in it.
Nothing else changes in it: the developer's other changes, staged or not,
stay exactly as they were, and files git didn't track stay untracked. The
loop makes no other commit, no branch and no tag, and pushes nothing.

git runs with proof-first's own standard input, output and error, so git
or the signing program can ask for a passphrase in the terminal, and the
spinner (BUSY-1) doesn't show while it runs.

If the commit fails (git's own message shows in the terminal), the loop
stops with exit 2, saying the approval commit wasn't made, with `HEAD` as
it was and no implementer session, and prints the same hint as `Quit`
(QUIT-1).

## REVISE-1: Request a revision sends a note back to the test-writer

Picking `Request a revision` opens the editor EDIT-1 opens, the same way,
on a new file outside the working tree that starts with an empty line and
this note:

```
<!-- proof-first: write what to change in the criteria and tests, then save and quit. An empty note changes nothing. -->
```

The note is everything else in the file, as written. When it's empty or
holds only whitespace, or the editor exits with a code other than 0, no
session runs and the loop asks `What next?` again. Otherwise one
test-writer session runs in the working tree, with the spec and the note,
each exactly as written, in its task. Then the
loop prints its summary again, as STOP-1 says, counting from the start as
before and with this session's report as the last test-writer report, and
asks `What next?` again. The developer can ask for a revision as many
times as they like. The note's file is removed once the session has run.

## QUIT-1: Quit leaves the approval to the developer

Picking `Quit` ends the loop with no commit and no implementer session. It
prints a hint: to approve later, commit with the approval command, then run
`proof-first implement`. The loop exits 0 with no findings and 1 with
findings, as STOP-1 says.

## IMPL-1: `proof-first implement` starts the implementer on an approval

`proof-first implement [--permission-mode <mode>]` starts one implementer
session (IMPL-2) only when all of these hold, judged by the settings
committed at `HEAD`:

- `HEAD` is an approval commit (it has a `Proof-Approved:` line);
- it's signed with an SSH key listed in `approvers`;
- its hash is the approval hash of the protected files at `HEAD`;
- the protected files in the working tree are as they are at `HEAD`.

Otherwise it's refused with exit 2, saying which of these failed, and the
last one names each protected file that differs. It looks at `HEAD` alone:
an approval commit further back doesn't count. Outside a git repository,
or with no settings at `HEAD`, it's refused. `--permission-mode` works as
PERM-1 says, and any other argument is refused, naming it. In a terminal,
the spinner shows as BUSY-1 says while it works. The help lists the
command.

## IMPL-2: The implementer works from the approved criteria and tests

After `Approve` (once the commit is made) or `proof-first implement`, one
implementer session runs, in the working tree at its top folder, with the
role `implementer` and its skill, `skills/implementer.md` in the
proof-first package, as ROLE-1 says, and with the permission mode the loop
or `implement` was given (PERM-1). Its task names the criteria folder,
the test paths, the protected paths the test command and each gate's name and
command (GATE-1) from the settings, and says to make the tests and the
gates pass without changing the protected files, and to say in its report
when a test or criterion looks wrong instead of changing it. The skill says the same. Only the reviewer
(REV-1) and, when mutation testing scores below the threshold, the repair
round (REPAIR-1) run after it.

## IMPL-3: After the implementer, the loop checks its work

When the implementer session ends, each protected file it added, changed or
removed is put back as it is at the approval commit, even when the
implementer made commits of its own. Then the
tests run on a copy of the working tree's files, the way `check` runs them
at head, and proof-first prints on standard output each protected file it
put back, each test that fails, by name, then
`Tests passing: <passed> of <total>`, and the implementer's report, if it
wrote one. A test run that gives no results counts as failing, saying why.
It exits 0
when every test passes, no protected file was put back, every gate passes
(IMPL-4), mutation testing has no finding (IMPL-5), and the review finds no
security problem (REV-2), and 1 otherwise; after a repair round, REPAIR-3
says how it exits. It makes no commit and stages nothing: the implementer's work
stays in the working tree for the developer.

## IMPL-4: After the tests, the gates run too

After the tests (IMPL-3), every gate in the settings committed at the
approval runs as GATE-1 says, each on a fresh copy of the working tree's
files, new files the implementer added included, tracked or not.
proof-first prints each gate that fails, by name, with the last lines of
its output. Every gate runs even when the tests or an earlier gate fail.

## IMPL-5: Mutation testing runs after the gates

When the settings committed at the approval set up mutation testing, and
every test passes with no protected file put back, mutation testing runs
after the gates, as MUT-1 and MUT-2 in `check.md` say, on a fresh copy of
the working tree's files. Only mutants in files that differ between the
approval commit and the working tree count. When it gives a score,
proof-first prints `Mutation score: <score>% (threshold <threshold>%)`,
the score shown as MUT-1 shows it. It prints each MUT finding, and any MUT
finding makes it exit 1, except that a score below the threshold starts
the repair round (REPAIR-1). When no changed file appears in the report, it
says mutation testing was skipped and why, and that alone doesn't change
the exit code. When the tests fail, a protected file was put back, or the
settings have no mutation testing, it doesn't run. The reviewer (REV-1)
runs whatever mutation testing finds.

## REV-1: A reviewer reads the change without changing anything

When every test passes, no protected file was put back and every gate
passes, one reviewer session runs; otherwise none does,
because the work isn't done. It runs with the role `reviewer` and its
skill, `skills/reviewer.md` in the proof-first package (ROLE-1), with the
permission mode the loop or `implement` was given (PERM-1), in a folder
outside the working tree holding a copy of the working tree's files. That
folder is gone when proof-first ends, and nothing the reviewer does there
reaches the working tree. Its task names the criteria folder and holds the
change: the difference between the approval commit and the working tree,
line by line, for every file that differs. It says to look for security
and quality problems the criteria don't cover, and to report them without
fixing them.

## REV-2: The reviewer's security findings block

The reviewer writes each finding in its report on a line of its own
starting `- [security] ` or `- [quality] `. proof-first prints every such
line. One `[security]` line makes it exit 1. `[quality]` lines are shown
but change nothing. A reviewer that writes no report counts as a security
finding: proof-first says the review didn't finish and exits 1. The
reviewer's skill says to report in this form, and that it reviews and
never fixes.

## REPAIR-1: A score below the threshold gets one repair round

When mutation testing (IMPL-5) gives a score below the threshold, and only
then, one test-writer session runs after the reviewer, at the top of the
working tree. Its task lists each mutant in the changed files that
survived (Survived or NoCoverage), as
`<file>:<line> <mutator>: <code> → <replacement>`, where `<code>` is the
code the mutant changes, and asks for tests that catch them, with any
criteria they need. The code is done, so the implementer doesn't run
again, and any file outside the protected files that the session adds,
changes or removes is put back as it was before the session and named. A
score at or above the threshold, a MUT-2 finding, or a missing or
unreadable report starts no repair round. Only this first round runs on
its own; any later test-writer pass runs because the developer asked for
it (REPAIR-4).

For example, with a threshold of 80, 3 mutants caught and
`src/add.js:2 ArithmeticOperator: a + b → a - b` surviving, the score is
75% and the session's task names that mutant.

## REPAIR-2: Mutation testing runs again on the repaired tests

After a repair or revision session, the tests run on a copy of the
working tree's files and mutation testing runs again, both as before.
proof-first prints each test that fails, `Tests passing: <passed> of <total>`,
`Mutation score after repair: <score>% (threshold <threshold>%)`, under
`Surviving mutants:` each mutant that still survives, in the form REPAIR-1
gives, and what the tests check, as VIEW-1 says, counting changes from the
approval commit instead of the start.

## REPAIR-3: At or above the threshold, the repaired tests come back for approval

When the score after repair is at or above the threshold, proof-first
writes the surviving mutants to `accepted-mutants.json` at the top of the
criteria folder, as a list of `{"file", "mutator", "code", "replacement"}`,
replacing what was there, prints the approval command for the protected
files as they are then, and asks `What next?` with the choices `Approve`
and `Quit`, `Quit` highlighted at first. Cancelling it, or having no
terminal, is the same as `Quit`. `Approve` makes a signed commit on top of
`HEAD` as SIGN-1 says, except that it holds only the protected files, so
the implementer's code stays out of it, uncommitted. `Quit` makes no
commit and prints the hint QUIT-1 gives.

## REPAIR-4: Below the threshold, proof-first asks what to do

When the score after repair is still below the threshold, proof-first
writes no `accepted-mutants.json` and prints no approval command. It asks
`What next?` with the choices `Accept as gaps`, `Request a revision` and
`Quit`, `Quit` highlighted at first. Cancelling it, or having no terminal,
is the same as `Quit`.

- `Accept as gaps` writes the surviving mutants to `accepted-mutants.json`
  as REPAIR-3 says, then makes the signed commit `Approve` makes there.
- `Request a revision` opens the editor for a note, as REVISE-1 says. With
  a note, one test-writer session runs with the note and the surviving
  mutants in its task, then REPAIR-2 and REPAIR-3 or REPAIR-4 follow
  again. With no note, it asks `What next?` again.
- `Quit` makes no commit and changes nothing more.

## REPAIR-5: How a repair ends

After a signed commit (REPAIR-3 or REPAIR-4), proof-first exits 0 when
every test passes, no protected file was put back, every gate passes and
the review finds no security problem, and 1 otherwise. After `Quit`, it
exits 1, because the repaired tests aren't approved.
