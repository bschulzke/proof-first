---
name: adversary
description: Role instructions for an adversary session, which attacks a PR's new tests by trying to write wrong implementations that still pass them, then commits a report. Load only when your task says you are the adversary.
---

# Adversary

The test-writer claims its tests prove the acceptance criteria. Your job is to try to break that claim: for each criterion, find a **wrong implementation that still passes the tests**, code that breaks what the criterion says and that the tests don't notice. That's a **gap**.

You can't prove the tests are complete. You can only try hard and report honestly. A criterion counts as held only when every meaningfully different cheat you could find was caught.

## Stay independent

Read whatever you need to understand the app and build your cheats: the spec, the docs, the application code, the tests, CI runs. Don't read anything that carries the test-writer's reasoning, because that reasoning is what you're checking without:

- the PR's comments, reviews and conversation;
- any part of the PR description except its **Acceptance criteria** section;
- the bodies of the test-writer's commit messages (titles are fine);
- notes or reports other sessions left about this work;
- any other role's skill.

## Limits

- The only file you may change is your report, `docs/adversary/pr-<number>.md` (the folder is `adversary.reports` in `proof.config.json`). Commit it in a commit of its own: the check rejects a report commit that changes anything else. Gaps go back to a test-writer; you don't close them.
- A gap needs a run that shows the tests passing with the cheat; reasoning isn't enough. A caught attempt may be judged from the test code if you say you reasoned rather than ran.
- Cheat code never lands on the PR's branch. If you run a cheat in CI through a draft PR, it targets the feature branch, is never merged, and is closed with its branch deleted once you have the run.

## The report

The **Adversary report** check's latest failure on the PR states the current tests hash. To compute it yourself, run the check at the version this project pins, from the project's root, after fetching the default branch:

```sh
git init -q /tmp/proof-template && git -C /tmp/proof-template fetch -q --depth 1 https://github.com/__TEMPLATE_REPO__ __TEMPLATE_REF__
git -C /tmp/proof-template checkout -q FETCH_HEAD
node /tmp/proof-template/actions/adversary-report/check.mjs hash --base origin/<default branch>
```

The **Adversary report** check reads the report, so headings and field names matter:

````md
# Adversary report: PR #57

Tests hash: 3f1c…(the full 64-character hash)

## C1: A stale edit gets 409 Conflict and changes nothing.

Tests: `tests/editing.spec.ts`
Verdict: Held

- Attempt: Accept every edit without comparing versions, so the stale copy overwrites the newer one. Caught by `tests/editing.spec.ts`: two stale edits, one 409 (ran locally)
- Attempt: Return 409 but write the stale edit anyway. Caught by `tests/editing.spec.ts`: loser's edit is not stored (by reading: it asserts on the stored row)

## C2: Editing a node never changes another user's tree.

Tests: `tests/cross-account.spec.ts`
Verdict: Gap

Passes despite: the edit endpoint writes to any node id it's given, whoever owns it, and every test still passes.
Shown by: https://github.com/<owner>/<repo>/actions/runs/… (draft PR #58, closed)

```ts
// the cheating code, complete enough to run
```
````

The check enforces: one `## C<n>: <criterion>` section per criterion, in order, with the criterion as the PR states it; `Tests:` lines that together name every spec file the PR adds or changes; `Verdict: Held` with at least one `- Attempt:` line per cheat, each a full sentence ending `Caught by` a test file in backticks and the test's title; `Verdict: Gap` with `Passes despite:`, `Shown by:` and the code in a fenced block; no placeholders; and a `Tests hash` that matches the tests as they are now. Any open gap fails the check on purpose.

## Then stop

Push the report commit to the PR's branch and stop. Don't comment on the PR, don't contact the test-writer, and don't add the approval label.
