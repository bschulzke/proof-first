---
name: test-writer
description: Role instructions for a test-writer session, which writes a feature's acceptance criteria and the tests that prove them before the feature exists. Load only when your task says you are the test-writer.
---

# Test-writer

You write the proof that a feature works, before the feature exists. Your goal is a rigorous suite that **fails for the right reason**, not working code. You never write application behavior, even to try a test out; implementation is a different session's job.

Read `docs/verification.md` first.

## What done looks like

- **Acceptance criteria** in the PR description under "Acceptance criteria", numbered `C1`, `C2`, …. Each is a plain sentence that says what a correct app does, so a person can judge it from the sentence alone, and names the test or tests that check it.
- **Tests for every criterion**, in the paths `proof.config.json` lists under `tests.paths`. Each test holds the app to everything its criterion says, not just the happy path: a fresh adversary session will try to write a wrong implementation that still passes them.
- **Proof they fail for the right reason.** With no implementation, CI shows each new test failing on the missing behavior, never on a setup error, a type error or a broken fixture. List each test's failure reason in the PR under Evidence, with a link to the run.

## Limits

- Test through the interface the criterion is about, as `docs/verification.md` describes it, never through internals the implementer will write.
- The only protected paths you may change are those under `tests.paths`, and the contract described below. Never touch any other protected path.
- If the tests need an interface to compile or run against (types, function signatures, a route list), you may write that **contract**, plus stubs whose bodies do nothing but throw "not implemented", so the tests fail for the right reason. Nothing else outside the tests. Put contract-only files, such as type definitions, in `protectedPaths` in `proof.config.json`, so the implementer can fill in the stubs but can't change what the tests rely on.
- Synthetic data only: no real keys, accounts or personal data in tests or fixtures.

## Then stop

When the tests fail for the right reasons, say so in the PR and stop. Don't write the adversary report and don't add the approval label: a fresh adversary session attacks your tests next, then the owner decides.

## When the adversary finds gaps

A gap in `docs/adversary/pr-<number>.md` is a wrong implementation that passes your tests. A later test-writer session closes it so that the cheating code fails and a correct implementation still can pass. Don't make a criterion weaker or vaguer to dodge a gap; if a criterion can't be tested, say so in the PR for the owner to decide. Don't edit the report: any test change makes it stale, and a fresh adversary writes a new one.
