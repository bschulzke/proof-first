# Proof-first project template

Shared checks and starter files for projects where AI agents write the code and the owner reviews **proof, not code**. The owner approves the tests before the code exists, a separate session tries to cheat them, and CI flags any later change to them.

Taken from the verification setup in [fractal_multiverse](https://github.com/bschulzke/fractal_multiverse), with everything specific to that stack left out.

## What's here

| Part | What it does |
| --- | --- |
| `actions/verification-guard` | Fails a pull request that changes a protected path until the owner adds `verification-approved`. Records exactly what was approved and revokes the approval if any of it changes. Runs on `pull_request_target`, so a PR can't edit it. |
| `actions/mutation-score` | Optional. Fails when the score in a mutation-testing-elements JSON report (StrykerJS, Stryker.NET and others) is below the project's threshold. The project runs its own mutation tool. |
| `template/` | What a project gets: the guard's workflow, `proof.config.json`, the rules for agents (`CLAUDE.md` block), the three role skills, `docs/verification.md` and a PR template. |
| `scripts/init.mjs` | Copies `template/` into a project, pinned to one commit of this repo. |

Every check reads its rules from the project's `proof.config.json` **at the pull request's base commit**, so a pull request can't loosen the rules that judge it. That file, `.github/`, `.claude/`, `CLAUDE.md` and `AGENTS.md` are always protected.

## Set a project up

From a checkout of this repo at the commit you want to pin:

```sh
node scripts/init.mjs ../my-project --repo bschulzke/proof-first --ref "$(git rev-parse HEAD)"
```

It never overwrites a file the project already has (it lists them for you to merge), except that it adds its rules block to an existing `CLAUDE.md`. Then:

1. Fill in `proof.config.json`: which files are the owner-approved tests, and anything else to protect, such as the project's test runner config or lint config.
2. In `docs/verification.md`, say what interface the tests use (an HTTP API, a CLI, exported functions).
3. Open the setup as a pull request. Merge it once its own checks pass. The guard starts running on the pull request after that one, because it runs from the base branch.
4. Make **Verification guard** a required status check on the default branch.

If this repo is private, other repos can only use its actions once you allow it: Settings, then Actions, then General, then Access.

## proof.config.json

| Setting | Meaning | Default |
| --- | --- | --- |
| `defaultBranch` | The branch pull requests target. | `main` |
| `protectedPaths` | Extra globs the owner must approve changes to. `*` stays in one folder, `**` crosses folders, a trailing `/` covers a whole folder. | `[]` |
| `tests.paths` | The owner-approved tests. Protected. | `["tests/"]` |
| `mutation` | `{ "report": "<path>", "threshold": 80 }` to turn on the mutation score check, or `null`. | `null` |
| `renovate` | `{ "autoBranchPrefix": "renovate/auto/" }` lets Renovate's automatic updates through the guard without approval, under strict conditions (see `guard.cjs`), or `null`. | `null` |

Unknown settings are rejected, so a typo can't quietly switch a rule off.

## Changing this repo

Every change here decides whether other projects' changes are trusted, so this repo runs its own guard on itself: every pull request needs the owner's approval. Projects pin a commit, so nothing changes for them until they move the pin.

```sh
node --test $(find actions scripts -name '*.test.*')   # the shared actions' tests
```

## The proof-first CLI

`cli/` holds the next version: a TypeScript command that runs the whole loop, from a spec to criteria and failing tests, your approval, the implementer, and the checks, locally and in CI. It's published to npm as `proof-first`.

### Install it in a project

```sh
npm i -D proof-first
npx proof-first init --test-command "npm test" --approver ~/.ssh/id_ed25519.pub
```

`init` sets the project up: the CI workflow, `proof-first.config.json` and the rules block in `CLAUDE.md`. The workflow pins the commit of bschulzke/proof-first the installed package was packed from, so CI runs the same checks as your local copy. After upgrading the package, `npx proof-first update` moves the pin and brings the project's setup up to date, showing the changes first.

Then `npx proof-first` turns a spec into criteria and failing tests and stops for your approval, and `npx proof-first --help` lists the other commands. Their criteria are in `cli/proof/criteria/`.

### Work on the CLI

```sh
cd cli && npm ci && npm test
```

To try a package before publishing it, pack it from a clean checkout and install the tarball in a project:

```sh
cd cli && npm pack                     # refuses if anything isn't committed
cd ../my-project && npm i -D ../proof-first/cli/proof-first-*.tgz
```

`npm pack` and `npm publish` build `dist/` and record the checked-out commit, which is what `init` and `update` pin when run from the installed package. They refuse a checkout with uncommitted changes, so that commit always holds the code the package ships.
