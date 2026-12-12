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
- **The rules block:** the text from `<!-- proof-first:start -->` to
  `<!-- proof-first:end -->` in `CLAUDE.md`, both markers included.
- **Refused:** `init` exits 2, says why, and the project's files are exactly
  as they were.
- **The base and head expressions:** `${{ github.event.pull_request.base.sha }}`
  and `${{ github.event.pull_request.head.sha }}`.

## INIT-1: `init` sets up the repository it's run in

Run anywhere inside a git repository, even a subfolder with its own
`README.md` or `package.json`, `init` works on the repository's root and
exits 0. Only the root's files count: a subfolder's `package.json` doesn't
make the project a Vitest project. Outside a git repository it's refused.

`init` takes only `--test-command`, `--approver` and `--ref`, each followed
by its value. Anything else, such as `--approvers`, `--force`, `-y` or a
stray word, is refused naming it, and so is a known option with no value
after it. `proof-first --help` lists `init`.

It prints one line for each of its three files, the path from the root
after a word that says what it did: `Wrote` for a file it made, `Updated`
for one it changed and `Kept` for one it left as it was. For example,
`Wrote .github/workflows/proof-first.yml`.

## INIT-2: `init` leaves git alone

`init` changes nothing inside `.git` and nothing in the home folder,
including git's global settings. So it doesn't commit, stage, switch
branches, change git settings, install hooks or edit the exclude list.
After it runs, the commit, the current branch, what's staged, the refs, the
stash and the list of worktrees are the same as before. The files it wrote
show up as new, uncommitted changes, for the developer to read before
committing.

## SET-1: The settings file is one `check` accepts

`init --test-command "node test/run.mjs" --approver key.pub --ref <sha>`
writes a settings file that `check` reads as: test command
`node test/run.mjs`, the key in `key.pub` as the only approver, protected
paths `.github/`, `.claude/`, `CLAUDE.md` and `AGENTS.md`, and every other
setting at its default. The test command is kept exactly as given, spaces,
tabs and quotes included. Protecting `.github/` covers the workflow, and the
agent files are protected so an agent can't rewrite its own rules.

## SET-2: The test command is required

Without `--test-command`, and with no default from SET-3, `init` is refused
naming `--test-command`. So is a command that is empty or only whitespace,
such as spaces, tabs or line breaks.

## SET-3: Vitest projects get a test command that works on a bare copy

With no `--test-command`, a project whose root `package.json` lists
`vitest` in `dependencies` or `devDependencies` and that has a
`package-lock.json` gets a default command. Vitest named anywhere else, such
as `peerDependencies`, `optionalDependencies`, a script or the description,
doesn't count. A Vitest project without `package-lock.json` is refused
naming `--test-command`.

`check` runs the command on a copy of a commit that has no `node_modules`.
So the command first installs every locked dependency with `npm ci`, skipping
none. Options that only quiet npm or skip install scripts, like
`--ignore-scripts`, `--no-audit` and `--no-fund`, are fine; anything that
leaves part of the install out, like `--omit`, `--dry-run` or `--prefix`, is
not. If the install fails, the command stops there and fails, without
running Vitest. Otherwise it runs Vitest once (not in watch mode) with its
JUnit reporter writing to `$PROOF_FIRST_JUNIT`, and fails if Vitest does.

## KEY-1: The approver key comes from `--approver` or from git's signing key

`--approver key.pub` reads the SSH public key in that file, relative to the
folder `init` runs in. Without it, `init` uses git's signing key when git's
`gpg.format` is `ssh`: `user.signingkey` set to `key::<public key>`, to the
public key's file, or to the private key's file with its `.pub` beside it. A
path starting with `~/` is in the home folder. With neither, `init` is
refused naming `--approver`. The settings file holds the key as one line:
its type, its key data and, if it has one, its comment exactly as written,
with single spaces between them. A key with no comment gets none.

## KEY-2: Only an SSH public key can be an approver

The approver must be an SSH public key whose key data is a real key of the
type it names. Anything else is refused naming the file: a file that
doesn't exist, a private key, plain text, key data that isn't base64, base64
that isn't a key, or key data of one type labelled as another. A signing key
set while `gpg.format` is `openpgp`, `x509` or isn't set is not an SSH key,
so with no `--approver` it's refused naming `--approver`.

## KEY-3: A key that any process can use gets a warning

When the private key beside the approver's public key opens without a
passphrase, `init` still finishes but prints a warning containing
`without a passphrase`, because then an agent running as the developer can
sign approvals. That holds for private keys in any format `ssh-keygen`
writes. A key with a passphrase, or a public key with no private key beside
it, gets no such warning. Only whether the key opens counts, not its name or
comment.

## CI-1: The workflow runs `check` on every pull request

The workflow runs on `pull_request` and nothing else, with no `branches`,
`paths` or `types` filters. It has one job, which nothing can skip or
excuse: no `if`, `continue-on-error`, `needs`, `strategy`, `container` or
`services`, and it runs on a GitHub-hosted Ubuntu runner (`ubuntu-...`). Its
steps are, in this order and with nothing else:

1. One checkout of the project at the workspace root with its full history:
   `fetch-depth: 0`, `persist-credentials: false` and, if given, `ref` set to
   the head expression. No other inputs.
2. The checkout of proof-first from CI-3.
3. At most one `actions/setup-node` step, with only a `node-version`.
4. The build steps from CI-3.
5. The gate: one step whose whole script is
   `node <folder>/cli/dist/bin.js check --base <base> --head <head>`, with
   the base and head expressions reaching it through `env`. It runs in the
   project, so it has no `working-directory`.

Every shell is the default, `bash` or `sh`, so each script stops at its
first failing command and the gate's exit code is the step's.

## CI-2: The workflow can't be used against the repository

Its top-level `permissions` grant nothing, and the job may only read
contents. It uses no secrets and no token. Every checkout drops its
credentials. The only actions are `actions/checkout` and
`actions/setup-node`, each pinned to a full commit SHA. The only `${{ }}`
expressions anywhere in the file are the base and head expressions, and
those appear only as `env` values or as the project checkout's `ref`. Every
`env` value is one of them, under a name of the workflow's own, so no
variable that tools read is set: not `PATH`, `HOME`, `BASH_ENV`, `ENV`,
`NODE_OPTIONS`, `NODE_PATH` or `LD_PRELOAD`, and no `GIT_`, `GITHUB_`,
`RUNNER_`, `NPM_CONFIG_` or `PROOF_FIRST_` one in any case. No `run` script
contains `${{ }}`. Beyond what CI-1 and CI-3 list, the file holds only
`name`s, step `id`s, `env`, `permissions`, a job's `timeout-minutes`, and
`defaults` that set nothing but a shell.

## CI-3: The workflow runs the proof-first that was pinned

`--ref` gives a full 40-character commit SHA of `bschulzke/proof-first`, in
lower case. The workflow checks that repository out at exactly that commit,
into its own folder inside the workspace but not at its root, with
`persist-credentials: false` and no other inputs. Then the build steps run
in that folder's `cli` folder, and their scripts hold only `npm ci` (with
the options SET-3 allows) followed by `npm run build`. The gate runs
`check` from that build, so the gate changes only when the project moves the
pin. Without `--ref`, or with anything else such as `main` or a short SHA,
`init` is refused naming `--ref`.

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

With no `CLAUDE.md`, `init` writes one holding just the block and a final
line break. An existing `CLAUDE.md` keeps every byte of its own text, and the
block is added after it, with only blank lines between them and a final
line break after the block. If the block is already there, it's replaced
where it stands, never added twice, with every byte around it kept and
nothing added. If the
file's lines end with CRLF, the block's do too. A `CLAUDE.md` with a start
marker and no end, an end before the start, or two blocks is refused naming
`CLAUDE.md`.

## KEEP-1: `init` never overwrites the project's files

A settings file or workflow the project already has, committed or not, is
left exactly as it is and printed as `Kept`, even one `check` would reject.
`init` still writes the files that are missing. With a settings file
already there, `--test-command` and `--approver` aren't needed. Running
`init` a second time, with the same options or different ones, changes
nothing and prints all three files as `Kept`.

## E2E-1: A project set up by `init` can prove a feature

After `init`'s files are committed, a change that adds a criterion, its
tests, a stub and enough caught cheats, then an approval commit signed with
the key `init` was given, then the implementation, gets no findings from
`check`. Signed with any other key, the same change has an `APPROVE-1`
finding. Changing the workflow after approval is an `APPROVE-3` finding
naming it.
