# The `proof-first init` command

These are the criteria for the command that sets an existing project up to
use proof-first. Each `##` heading is one criterion: its ID, then what must
be true, then an example. Each test names the criterion it proves, like
`[INIT-1]`.

Words used below:

- **Project:** the git repository `init` is run in.
- **Settings file:** `proof-first.config.json` at the project's root, read
  as the `check` command reads it.
- **The workflow:** `.github/workflows/proof-first.yml`, the CI job that
  runs `check` as the gate.
- **The rules block:** the text between `<!-- proof-first:start -->` and
  `<!-- proof-first:end -->` in `CLAUDE.md`.
- **Refused:** `init` exits 2, says why, and the project's files are exactly
  as they were.

## INIT-1: `init` sets up the repository it's run in

Run anywhere inside a git repository, even a subfolder, `init` writes to the
repository's root and exits 0. It prints every file it wrote, merged or
left alone. Outside a git repository it's refused. An option it doesn't know,
like `--approvers`, is refused naming it. `proof-first --help` lists `init`.

## INIT-2: `init` leaves git alone

`init` doesn't commit, stage, switch branches or change git settings. After
it runs, the commit, the current branch, the index, the refs, the stash, the
repository's git settings and the list of worktrees are the same as before.
The files it wrote show up as new, uncommitted changes, for the developer to
read before committing.

## SET-1: The settings file is one `check` accepts

`init --test-command "node test/run.mjs" --approver key.pub --ref <sha>`
writes a settings file that `check` reads as: test command
`node test/run.mjs`, the key in `key.pub` as the only approver, protected
paths `.github/`, `.claude/`, `CLAUDE.md` and `AGENTS.md`, and every other
setting at its default. Protecting `.github/` covers the workflow, and the
agent files are protected so an agent can't rewrite its own rules.

## SET-2: The test command is required

Without `--test-command`, and with no default from SET-3, `init` is refused
naming `--test-command`. So is a command that is empty or only spaces.

## SET-3: Vitest projects get a test command that works on a bare copy

With no `--test-command`, a project whose `package.json` lists `vitest` in
`dependencies` or `devDependencies` and that has a `package-lock.json` gets
a default command. `check` runs it on a copy of a commit that has no
`node_modules`, so the command installs exactly the locked dependencies with
`npm ci`, then runs Vitest once (not in watch mode) with its JUnit reporter
writing to `$PROOF_FIRST_JUNIT`. A Vitest project without
`package-lock.json` is refused naming `--test-command`.

## KEY-1: The approver key comes from `--approver` or from git's signing key

`--approver key.pub` reads the SSH public key in that file, relative to the
folder `init` runs in. Without it, `init` uses git's signing key when git's
`gpg.format` is `ssh`: `user.signingkey` set to `key::<public key>`, to the
public key's file, or to the private key's file with its `.pub` beside it. A
path starting with `~/` is in the home folder. With neither, `init` is
refused naming `--approver`. The settings file holds the key as one line:
its type, its key data and its comment, if it has one.

## KEY-2: Only an SSH public key can be an approver

A file that doesn't hold an SSH public key, such as a private key or plain
text, or a file that doesn't exist, is refused naming the file. A signing key
set while `gpg.format` is `openpgp` or isn't set is not an SSH key, so with no
`--approver` it's refused naming `--approver`.

## KEY-3: A key that any process can use gets a warning

When the private key beside the approver's public key opens without a
passphrase, `init` still finishes but prints a warning containing
`without a passphrase`, because then an agent running as the developer can
sign approvals. A key with a passphrase, or a public key with no private key
beside it, gets no such warning.

## CI-1: The workflow runs `check` on every pull request

The workflow runs on every pull request, whatever it targets or changes,
with no branch or path filters. A job checks the project out at the
workspace root with its full history, then runs `proof-first check` with
the pull request's base commit as `--base` and its head commit as `--head`.
That command is the last line of its step, so its exit code is the step's.
Nothing can skip or excuse it: neither the step nor its job has an `if` or
`continue-on-error`, and nothing on its line, such as `|| true`, swallows the
exit code.

## CI-2: The workflow can't be used against the repository

It runs on `pull_request` and never on `pull_request_target` or
`workflow_run`. Its top-level `permissions` grant nothing, and a job may only
read contents. It uses no secrets. Every checkout drops its credentials
(`persist-credentials: false`). Every action is pinned to a full commit SHA.
No `run` script contains `${{ }}`; values reach scripts through `env`.

## CI-3: The workflow runs the proof-first that was pinned

`--ref` gives a full 40-character commit SHA of `bschulzke/proof-first`, in
lower case. The workflow checks that repository out at exactly that commit,
into its own folder beside the project, and runs `check` from it, so the gate
changes only when the project moves the pin. Without `--ref`, or with
anything else such as `main` or a short SHA, `init` is refused naming
`--ref`.

## AGENT-1: `CLAUDE.md` gets the rules block

The rules block tells agents that the protected files are listed in
`proof-first.config.json` and that approval commits, the ones with a
`Proof-Approved:` line, are the developer's alone. With no `CLAUDE.md`,
`init` writes one holding the block. An existing `CLAUDE.md` keeps every
byte of its own text, and the block is added after it. If the block is
already there, it's replaced where it stands, never added twice.

## KEEP-1: `init` never overwrites the project's files

A settings file or workflow the project already has is left exactly as it
is and printed as left alone, and `init` still writes the files that are
missing. With a settings file already there, `--test-command` and
`--approver` aren't needed. Running `init` a second time changes nothing.

## E2E-1: A project set up by `init` can prove a feature

After `init`'s files are committed, a change that adds a criterion, its
tests, a stub and enough caught cheats, then an approval commit signed with
the key `init` was given, then the implementation, gets no findings from
`check`. Signed with any other key, the same change has an `APPROVE-1`
finding. Changing the workflow after approval is an `APPROVE-3` finding
naming it.
