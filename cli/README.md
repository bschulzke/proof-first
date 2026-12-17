# proof-first

Checks that agent-written code proves what it claims. You approve plain-language criteria and the tests that prove them before any code exists; an implementer agent then writes code it can't change the tests for, and fixed checks, such as the approved tests, a mutation score, type check and lint, decide whether it's done.

## Install

```sh
npm i -D proof-first
npx proof-first init --test-command "npm test" --approver ~/.ssh/id_ed25519.pub
```

`init` writes the CI workflow, `proof-first.config.json` and a rules block in `CLAUDE.md`. The workflow pins the commit of [bschulzke/proof-first](https://github.com/bschulzke/proof-first) this package was packed from, so CI runs the same checks as your local copy. After upgrading, `npx proof-first update` moves the pin and shows the changes first.

## Use

```sh
npx proof-first           # turns a spec into criteria and failing tests with Claude Code, then stops for your approval
npx proof-first --help    # every command
```

Needs Node 20 or later and git.
