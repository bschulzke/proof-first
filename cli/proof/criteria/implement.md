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
each exactly as written, in its task. No cheater session runs. Then the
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
the test paths, the protected paths and the test command from the settings,
and says to make the tests pass without changing the protected files, and
to say in its report when a test or criterion looks wrong instead of
changing it. The skill says the same. No test-writer or cheater session
runs after it.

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
when every test passes and no protected file was put back, and 1
otherwise. It makes no commit and stages nothing: the implementer's work
stays in the working tree for the developer.
