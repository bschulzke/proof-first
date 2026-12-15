# The `proof-first update` command

These are the criteria for the command that brings a project set up by an
older proof-first up to what the running proof-first's `init` writes. The
flow is: install the newer proof-first, then run `proof-first update`. Each
`##` heading is one criterion: its ID, then what must be true. Each test
names the criterion it proves, like `[UPD-1]`.

The words **project**, **settings file**, **the workflow** and **the rules
block** mean what they mean in `init.md`. **Update's files** are the three
files `init` writes: the settings file, the workflow and `CLAUDE.md`.
**Refused** means `update` exits 2, says why, and the project's files are
exactly as they were.

## UPD-1: `update` updates the repository it's run in

Run anywhere inside a git repository, even a subfolder, `update` works on
the repository's root. Outside a git repository it's refused. In a
repository with no settings file it's refused, saying to run
`proof-first init`. It takes only `--ref` and `--yes`; anything else is
refused naming it. `--ref` works as in CI-1: it must be a full 40-character
lower-case commit SHA, and without it the workflow pins the commit of the
proof-first that's running, or `update` is refused naming `--ref` when there
is none. Each of update's files gets exactly one line once `update` has
written: `Wrote`, `Updated` or `Kept`, then the file's path from the root.
`proof-first --help` lists `update`.

## UPD-2: Every change `update` makes can be undone with git

`update` doesn't commit, stage, or change anything inside `.git`. What it
writes shows up as uncommitted changes. When a file it would change already
has changes git hasn't committed, staged or not, or is a file git doesn't
track, `update` is refused naming that file, so it never overwrites work
git can't bring back. A file it wouldn't change doesn't count, and neither
does any other file in the project. Like `init`, it never writes outside the
repository: a `CLAUDE.md` or `.github` that links outside it is refused
naming it.

## UPD-3: The workflow becomes the one `init` writes now

After `update`, the workflow is exactly what `init` writes today for the
commit UPD-1 pins, whatever the workflow held before, including the
developer's own edits. A missing workflow is written. A workflow that is
already exactly that is left alone and printed as `Kept`.

## UPD-4: `CLAUDE.md` gets the current rules block

The rules block in `CLAUDE.md` is replaced where it stands with the one in
AGENT-1. A `CLAUDE.md` with no block keeps every byte of its own text, with
the block added after it, and a missing `CLAUDE.md` is written holding the
block, both as AGENT-1 says. Every byte outside the block stays as it was.

## UPD-5: The settings file gains what's new and keeps the developer's settings

`update` only adds to the settings file:

- **Protected paths:** each path `init` protects (SET-1, SET-5) that
  `protectedPaths` lacks is added after the entries already there. Nothing
  is removed, reordered or listed twice. With no `protectedPaths` at all, it
  gets `init`'s list.
- **Exempt paths, gates and mutation testing:** when the file has no
  `exemptPaths`, no `gates` or no `mutation`, that setting gets the value
  `init` writes for this project now (SET-4, SET-6, SET-7). A setting that's
  there is left exactly as it is, even an empty list, `"mutation": null`, or
  a value unlike `init`'s, because the developer may have chosen it.

Every other setting, such as the test command, the approvers, the test paths,
the criteria folder and the stub marker, stays exactly as it is. Settings
keep their order, with added ones after them. A settings file with nothing to
add is left byte for byte as it is, and printed as `Kept`. The result is one
`check` accepts. A settings file that `check` doesn't accept is refused,
naming what `check` names, such as the unknown setting.

For example, a settings file from before gates and mutation testing, with
`protectedPaths` of `.github/`, `.claude/`, `CLAUDE.md` and `AGENTS.md`,
keeps those four first, then gets the test runner's and StrykerJS's settings
files after them, and gains `exemptPaths`, `gates` and `mutation`, while its
test command and approver stay as they were.

## UPD-6: `update` shows what it will change before it writes

Before writing anything, `update` prints each of its files that it would
change: a line naming the file, then the file's lines, each with one
character in front, `-` for a line it would remove, `+` for a line it would
add and a space for an unchanged line shown around them. A new file's lines
are all `+`. Files it wouldn't change aren't in the preview.

In a terminal it then asks `Update these files?` with `Update` and `Cancel`,
`Update` highlighted at first. `Update` writes the files and exits 0.
`Cancel`, or cancelling the question (TERM-1), writes nothing, says it was
cancelled and exits 2. With `--yes` it writes without asking. Without a
terminal and without `--yes`, it prints the preview, writes nothing and exits
2, saying to run it in a terminal or with `--yes`.

When nothing would change, `update` asks nothing, writes nothing, prints
`Kept` for each file and exits 0. So running `update` a second time changes
nothing.

## UPD-7: An updated project passes `check` once approved

In a project set up and approved under an older proof-first whose settings
already list `init`'s exempt paths, `update`'s changes committed on their
own, then an approval commit signed with the approver's key, get no findings
from `check` with the commit before them as base. Without the approval
commit, every finding is an `APPROVE-4` finding.
