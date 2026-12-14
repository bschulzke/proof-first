# The loop

These are the criteria for the command that turns a spec into criteria and
failing tests for the developer to approve. What happens at approval, and
the implementer after it, is in `implement.md`. The loop works in the
developer's working tree and leaves branches and commits to them, apart
from the approval commit the developer asks for (SIGN-1). Each `##` heading is
one criterion: its ID, then what must be true. Each test names the
criterion it proves, like `[LOOP-1]`.

Words used below:

- **Spec:** what the developer wants built, from a file or from the editor.
- **Working tree:** the working tree of the repository the loop runs in. Its
  files are every file git doesn't ignore, committed or not.
- **Start:** the working tree's files when the loop starts, just before the
  first session.
- **Session:** one run of an agent in one role, `test-writer`, `cheater`
  or `implementer`, through an agent adapter. Tests use a fake adapter, so no
  model runs.
- **Report:** a file a session writes for the loop. Its path is outside the
  working tree and the session's folder.
- **Refused:** the loop exits 2, says why, and changes nothing.
- **Cancelled:** the loop exits 2, says it was cancelled, and changes
  nothing: no editor opens and no session runs.

## LOOP-1: `proof-first` with no command runs the loop

`proof-first [--spec <file>] [--permission-mode <mode>]`, or the same with
`loop` before the options, runs the loop anywhere in a git repository whose
working tree has a settings file. Outside a git repository it's refused.
Without a settings file it's refused naming `init`. With `--spec`, a spec
file that's missing or holds only whitespace is refused naming the file.
Without `--spec`, the spec comes from the editor in a terminal (EDIT-1),
and with no terminal it's refused, saying it needs `--spec`. Any option
other than `--spec` and `--permission-mode` (PERM-1) is refused naming it.
`proof-first --help` shows the usage, with running the loop as
`proof-first [--spec <file>]`, and exits 0.

## LOOP-2: The loop leaves git to the developer

After the loop, whether it reached approval or stopped, `HEAD`, the
current branch, every branch and tag, the index, the stash, the
repository's git settings and the list of worktrees are as they were. The
loop makes no commit and stages nothing, except the approval commit when
the developer picks `Approve` (SIGN-1). Only the working tree's files
change, through the sessions, and changes the developer had there at the
start stay as they were unless a session changed them.

## TREE-1: A working tree with changes gets a warning first

When the working tree at the start has changes git would show (changed,
staged, deleted or new files it doesn't ignore), apart from the spec file,
the loop names those files, warns that the sessions will change the working
tree alongside them, and asks whether to go on, with the choices `Go on`
and `Cancel` and `Cancel` highlighted at first. `Go on` goes on. `Cancel`,
or cancelling the question (TERM-1), cancels the loop. Without a terminal it's refused, saying the working tree has changes
that aren't committed. A working tree with no changes asks nothing. The
question comes after the refusals in LOOP-1 and PERM-1 and before the
editor opens.

## EDIT-1: The developer writes the spec in git's editor

Without `--spec`, in a terminal, the loop opens the editor `git commit`
would use, as `git var GIT_EDITOR` names it (`GIT_EDITOR`, then
`core.editor`, then `VISUAL`, then `EDITOR`), run the way git runs it, so
an editor command with arguments such as `code --wait` works. The editor
gets proof-first's own standard input, output and error, so a terminal
editor like `vim` works. It opens a new file whose name ends in `.md`,
outside the working tree. The file starts with an empty line, then these
two notes:

```
<!-- proof-first: write the spec anywhere in this file, then save and quit. -->
<!-- proof-first: these two notes are left out. An empty spec cancels. -->
```

The spec is everything else in the file, as written, so Markdown headings
stay in it and text typed above, between or under the notes all counts.
Only lines that are exactly one of the notes are left out. A spec that's
empty or holds only whitespace cancels the loop. If the editor exits with a
code other than 0, the loop stops with exit 2, naming the editor, and
changes nothing. When the loop ends the file is removed, except when the
loop stops with exit 2 after the spec was written: then the file is kept
and the loop prints its path, so the spec isn't lost.

## TERM-1: The terminal is the one proof-first runs in

proof-first runs in a terminal when both its standard input and its
standard error are terminals. A question shows its choices as a menu on
standard error, with the highlighted choice marked. Up and down (or left,
right, `k`, `j` and Tab) move the highlight round the choices, and Enter
picks the highlighted one. A number picks that choice, `y` the first and `n`
the last. Esc or Ctrl+D cancels the question, and so does input ending.
Ctrl+C stops proof-first, as it does at any other time. Once picked, the
menu shrinks to the question and the choice. proof-first never reads past
the key that picked, and once a question is answered nothing is left
reading standard input, on any platform, so the editor gets every key typed
in it.

## ROLE-1: Each role's instructions ship with proof-first

Each session gets its role's skill: the text of `skills/<role>.md` in the
proof-first package, unchanged. The loop never writes a skill into the
working tree.

## ROLE-2: The cheater works in a folder of its own

The test-writer works in the working tree, at its top folder. The cheater
works in a folder outside the working tree, and it's gone when the loop
ends, however it ends.

## TW-1: The test-writer works from the spec

The first session is the test-writer's. Its task holds the spec exactly as
written, the criteria folder and the test paths from the settings at the
start, and the stub marker. It also says that the criteria and tests
already in the working tree are what was asked for before, that the spec
may add to them or change them, that a changed criterion keeps its ID, and
that a criterion is removed only when the spec drops it. The test-writer's
skill says the same.

## TW-2: The test-writer's work stays in the working tree

What a test-writer session adds, changes or removes stays in the working
tree, not committed or staged. If after the first test-writer session the
working tree's files are as they were at the start, the loop stops with
exit 2, naming the test-writer and saying why as far as it can tell: the
session's report if it wrote one, its last message, and each tool use
Claude Code refused it. With none of these, it says the session left
nothing to say why.

## CHEATER-1: One cheater session tries to cheat the tests

After the first test-writer session, exactly one cheater session runs,
whatever it reports. Its folder holds the working tree's files as the
first test-writer session left them and nothing else: no git history, no
spec file and no test-writer report. Its task doesn't hold the spec either.
Nothing it writes reaches the working tree. Each session's report is in a
folder of that session's own, so the folder around the cheater's report
holds nothing from another session, and no session's report folder is
inside another's.

## CHEATER-2: The cheater reports its gaps in its report

Each line of the cheater's report that starts with `- ` is one gap. A
report with no such line means nothing got through. With no report at all,
the loop stops with exit 2, naming the cheater and giving its last message
and the tool uses Claude Code refused it, and the working tree keeps the
test-writer's work.

## FIX-1: Gaps go back to the test-writer once

When the cheater reports gaps, a second test-writer session runs in the
working tree with every gap line, as the cheater wrote it, in its task.
When it reports none, there's no second session. There's never a third
test-writer session.

## STOP-1: The loop stops for approval with a summary

When the sessions are done, the loop runs the tests on a copy of the
working tree's files the way `check` runs them on an approved commit, and
prints:

- each criterion added or changed since the start, as `ID: title`, and no
  criterion left as it was at the start;
- under `Criteria removed:`, each criterion there at the start that is gone
  at the end, as `ID: title`; with none removed, no such heading;
- `Criteria: <before> → <after>` and `Tests: <before> → <after>`, counted
  after the first test-writer session and at the end;
- each gap the cheater reported, and the last test-writer report, if there
  is one;
- each file changed since the start outside the criteria folder and the
  test paths;
- each finding of the RED, TRACE and JUNIT criteria for the working tree's
  files;
- what the tests check, as VIEW-1 says;
- the command that approves them, on a line of its own:
  `git commit -S --trailer "Proof-Approved: <hash>"`, with the approval
  hash of the protected files as they are in the working tree, judged by
  the settings at the start: the hash a commit of those files has. Under
  it, a note that the commit must hold the protected files exactly as they
  are in the working tree, and that `--trailer` needs git 2.32 or newer.

Then it asks what to do next (PICK-1). When the developer quits, it exits
0 with no findings and 1 with findings.

## ADAPT-1: The loop runs sessions with Claude Code

Each session runs Claude Code through the Claude Agent SDK, in the
session's folder, with the role's skill, the task and the report's path in
its prompt, and `PROOF_FIRST_ROLE` and `PROOF_FIRST_REPORT` set to the role
and the report's path. The report's folder is added to the session's
directories, so a session that may edit files may write its report. The
loop waits for the session to end. If Claude Code can't be started, stops
with an error, ends without a result, or its result says the session ended
in an error, the loop stops with exit 2, naming the role and giving Claude
Code's message. Otherwise the session's last message and the tool uses
Claude Code refused it are kept for the loop.

## LIVE-1: The developer sees each session as it works

While a session runs, what it says, its thinking where Claude Code gives a
summary of it, and each tool it uses, with the command, file or pattern,
are written to standard error as they happen, each line starting with the
role in brackets, such as `[test-writer]`. Work done by a session's own
subagents isn't shown.

## ASK-1: Claude Code's permission requests go to the developer

When Claude Code asks permission for a tool use the session's mode doesn't
allow, proof-first shows the request on standard error, starting with the
role in brackets, and asks `Allow?` in the terminal, with the choices
`Allow`, `Always allow <what> for the rest of this run` when Claude Code
suggests a rule or folder that would stop it asking again, and `Deny`, with
`Deny` highlighted at first. `<what>` names each rule exactly as Claude Code
writes it, such as `Bash(npm test:*)`, and each folder as `access to
<folder>`. `Allow` allows this one use. `Always allow` allows it and every
later use the rules and folders cover, in this session and every later
session of the run, and never writes them to a settings file. `Deny`, or
cancelling the question (TERM-1), refuses it, and the session is told the
developer said no. Suggestions to deny, or to change the mode, are not
offered. Requests from sessions running at
the same time are asked one at a time. With no terminal, every request is
refused without asking, and the session is told no one is at the terminal.

## PERM-1: Sessions run with a permission mode the developer can choose

The loop takes an optional `--permission-mode <mode>`, where the mode is
one of Claude Code's: `acceptEdits`, `auto`, `bypassPermissions`,
`manual`, `dontAsk` or `plan`. Without it, sessions run with
`acceptEdits`. Every session runs with that permission mode (`manual` is
Claude Code's `default`), and with the project's test command, from the
settings at the start, allowed, so by default a session can edit files and
run the tests, and asks the developer for anything else (ASK-1). Any other mode is refused with
exit 2, naming it, before anything is asked or a session starts. The help
lists the option.

## BUSY-1: A spinner shows while proof-first works quietly

In a terminal (TERM-1), from when the loop has the spec until it ends,
whenever nothing has been written for a moment, at most a second, a
spinner shows on standard error, on the line below the last output: one of
`⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏` at the start of the line, the next one in that order at
least every quarter of a second. It never garbles other output: before
anything is written to standard output or standard error, the spinner's
line is erased and the cursor put back at its start, so no spinner
character is left on screen and the text starts at the start of a line.
While the last output doesn't end its line, the spinner waits until a
write does. The spinner doesn't hide the cursor, so a stopped proof-first
never leaves it hidden.
It doesn't show while a question is open, nor before or while the editor
runs, and it's erased when the loop ends, however it ends. Without a
terminal there's no spinner.
