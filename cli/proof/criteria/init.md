# The `proof-first init` command

These are the criteria for the command that sets an existing project up to
use proof-first. Each `##` heading is one criterion: its ID, then what must
be true. Each test names the criterion it proves, like `[INIT-1]`.

Words used below:

- **Project:** the git repository `init` is run in.
- **Settings file:** `proof-first.config.json` at the project's root, read
  as the `check` command reads it.
- **The workflow:** `.github/workflows/proof-first.yml`, the CI job that
  runs `check` as the gate.
- **The rules block:** the text from `<!-- proof-first:start -->` to
  `<!-- proof-first:end -->` in `CLAUDE.md`, both markers included.
- **Refused:** `init` exits 2, says why, and the project's files are exactly
  as they were.

## INIT-1: `init` sets up the repository it's run in

Run anywhere inside a git repository, even a subfolder or a worktree,
`init` writes to the repository's root and exits 0. Outside a git
repository it's refused. It takes only `--test-command`, `--approver` and
`--ref`; anything else is refused naming it. It prints one line per file:
`Wrote`, `Updated` or `Kept`, then the file's path from the root.
`proof-first --help` lists `init`.

## INIT-2: `init` leaves git alone

`init` doesn't commit, stage, or change anything inside `.git`, such as
branches, settings or hooks. The files it writes show up as uncommitted
changes, for the developer to read before committing.

## SET-1: The settings file is one `check` accepts

`init --test-command "node test/run.mjs" --approver key.pub --ref <sha>`
writes a settings file that `check` reads as: test command
`node test/run.mjs`, exactly as given; the key in `key.pub` as the only
approver; protected paths `.github/`, `.claude/`, `CLAUDE.md`,
`AGENTS.md` and the test runner paths from SET-5; the exempt paths from SET-4; the gates
from SET-6; mutation testing as SET-7 says; and every other setting at its default.

## SET-2: The test command is required

Without `--test-command`, and with no default from SET-3, `init` is refused
naming `--test-command`. So is a command that is empty or only whitespace.

## SET-3: Vitest projects get a default test command

With no `--test-command`, a project whose root `package.json` lists `vitest`
in `dependencies` or `devDependencies` and that has a `package-lock.json`
gets a default command. `check` runs it on a copy of a commit with no
`node_modules`, so it installs the locked dependencies with `npm ci`, stops
if that fails, then runs Vitest once with its JUnit reporter writing to
`$PROOF_FIRST_JUNIT`. Without `package-lock.json` it's refused naming
`--test-command`.

## SET-4: The settings file lists the paths that aren't app code

The settings file's `exemptPaths` is `docs/`, `**/*.md`,
`proof-first.config.json` and `.github/workflows/proof-first.yml`. Files
that can change how the app builds or runs, such as `package.json`, stay
app code.

## SET-5: The test runner's and mutation tool's settings are protected

The settings file's protected paths include `**/vitest.config.*`,
`**/vitest.workspace.*`, `**/vite.config.*`, `**/jest.config.*`,
`**/vitest.setup.*`, `**/jest.setup.*` and `**/setupTests.*`, whether or not
those files exist yet, because they decide which tests run and what
`expect` does. They also include StrykerJS's settings files,
`**/stryker.config.*`, `**/stryker.conf.*`, `**/.stryker.config.*` and
`**/.stryker.conf.*`, because they decide which files mutation testing
changes. So `vitest.config.ts`, `web/vite.config.mts`, `jest.config.cjs`,
`src/setupTests.ts`, `stryker.config.mjs` and `web/.stryker.conf.json` are
protected, and `src/add.js` and `package.json` are not.

## SET-6: init writes gates for secrets, and for types, lint and audit in npm projects

The settings file always has `gates` (GATE-1 in `check.md`). With a
`package-lock.json` at the root, it lists first, in this order:

- `typecheck`, `npm ci && npx tsc --noEmit`, when the root `package.json`
  lists `typescript` in `dependencies` or `devDependencies` and there's a
  `tsconfig.json` at the root;
- `lint`, `npm ci && npx eslint .`, when the root `package.json` lists
  `eslint` in `dependencies` or `devDependencies`;
- `audit`, `npm audit --audit-level=high`.

Every project, npm or not, then gets `secrets`,
`npx --yes secretlint@14 "**/*"`, last. The gates don't depend on
`--test-command`.

## SET-7: Vitest projects get mutation testing

A project whose root `package.json` lists `vitest` in `dependencies` or
`devDependencies` and that has a `package-lock.json` gets `mutation` set
(MUT-1 in `check.md`), whether or not `--test-command` is given. Its
command installs the locked dependencies with `npm ci`, stops if that
fails, then runs StrykerJS with its Vitest runner and its JSON reporter.
Its report is `reports/mutation/mutation.json`, where that reporter
writes, and its threshold is 80. Any other project gets `mutation: null`.

## KEY-1: The approver key comes from `--approver` or from git's signing key

`--approver key.pub` reads the SSH public key in that file, relative to the
folder `init` runs in. Without it, `init` uses git's signing key when git's
`gpg.format` is `ssh`: `user.signingkey` set to `key::<public key>`, to the
public key's file, or to the private key's file with its `.pub` beside it.
A path starting with `~/` is in the home folder. A private key with a
passphrase works like any other, because `init` only reads the `.pub`. With
no key at all, `init` is refused naming `--approver`. The settings file holds
the key as one line: its type, its key data and its comment, if it has one.

## KEY-2: Only an SSH public key can be an approver

A file that `ssh-keygen` doesn't read as an SSH public key, such as a
private key, plain text or a missing file, is refused naming the file. A
signing key set while `gpg.format` isn't `ssh` is not an SSH key, so with
no `--approver` it's refused naming `--approver`.

## KEY-3: A key that any process can use gets a warning

When the approver's private key sits beside its public key and opens
without a passphrase, `init` still finishes but prints a warning containing
`without a passphrase`, because then an agent running as the developer can
sign approvals. That holds however the key was given, including git's
signing key set to the `.pub` file. A key with a passphrase, or a public key
with no private key beside it, gets no warning.

## CI-1: The workflow runs the pinned `check` on every pull request

The workflow runs on every pull request, with no branch or path filters. It
checks the project out with its full history, checks `bschulzke/proof-first`
out at the commit `--ref` gives into a folder of its own, builds it, and
runs its `check` with the pull request's base commit as `--base` and its
head commit as `--head`. Nothing skips or excuses that step, and its exit
code is the job's. The workflow grants only read access to contents, uses no
secrets, drops checkout credentials, pins every action to a full commit SHA
and keeps `${{ }}` out of `run` scripts. `--ref` must be a full
40-character lower-case commit SHA; with anything else, `init` is refused
naming `--ref`. Without it, the workflow pins the commit of the proof-first
that's running: the commit checked out in the git repository whose `cli`
folder holds the running package, or, for a package installed from npm, the
commit it was packed from (`package.md`). When neither is known, `init`
without `--ref` is refused naming `--ref`.

## AGENT-1: `CLAUDE.md` gets the rules block

The rules block is exactly this text:

```markdown
<!-- proof-first:start -->
## proof-first

This project is built with proof-first. The developer approves plain-language criteria and the tests that prove them, not the code.

- The protected files are listed in `proof-first.config.json`. Change one only when your task's role says you may.
- Approval commits, the ones with a `Proof-Approved:` line, are the developer's alone. Never write, sign or amend one.
- Never weaken a check to make it pass. If a check looks wrong, stop and say why.
<!-- proof-first:end -->
```

With no `CLAUDE.md`, `init` writes one holding the block. An existing
`CLAUDE.md` keeps every byte of its own text, with the block added after it.
If the block is already there, it's replaced where it stands, never added
twice.

## KEEP-1: `init` sets a project up once and never overwrites its files

In a project that already has a settings file, `init` is refused, saying to
run `proof-first update` (`update.md`). A workflow the project already has
is left exactly as it is and printed as `Kept`, and `init` still writes
what's missing. `init` never writes outside the repository: a `CLAUDE.md` or
`.github` that is a link to somewhere outside it is refused naming it.

## E2E-1: A project set up by `init` can prove a feature

After `init`'s files are committed, a change that adds a criterion, its
tests and a stub, then an approval commit signed with the key `init` was
given, then the implementation, gets no findings from
`check`. Signed with any other key, the same change has an `APPROVE-1`
finding. Changing the workflow after approval is an `APPROVE-3` finding
naming it.

## E2E-2: The change that sets a project up passes `check`

In a project with code but no criteria or tests, `init`'s files committed
on their own, then an approval commit signed with the key `init` was given,
get no findings from `check` with the commit before them as base, and the
test command doesn't run. Without the approval commit, there's an
`APPROVE-4` finding.
