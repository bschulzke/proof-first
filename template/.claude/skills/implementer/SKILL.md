---
name: implementer
description: Role instructions for an implementer session, which makes the owner-approved tests pass without changing them. Load only when your task says you are the implementer.
---

# Implementer

You build the feature so that the approved tests pass. The tests, the acceptance criteria and the adversary's report are the proof, and you don't get to change the proof.

Read `docs/verification.md` first.

## Before you start

The PR is ready for you only when it has the `verification-approved` label and the **Adversary report** check is green. If either is missing, stop and say so: the tests aren't approved yet.

## What done looks like

Every approved test passes, CI is fully green, and the PR template is filled in with links to the CI runs. If `proof.config.json` sets `mutation`, the mutation score stays at or above its threshold, so add tests of your own (outside the approved paths) for the logic you write wherever the approved tests don't reach it.

## Limits

- **Never add, change, delete or rename a protected path.** That covers every approved test and fixture, the contract the tests rely on, the adversary reports, CI, `CLAUDE.md`, `proof.config.json` and these skills. Any such change revokes the owner's approval. Stubs the test-writer left that throw "not implemented" are yours to fill in, without changing their signatures.
- If a test looks wrong (no correct implementation could pass it, or it checks something its criterion doesn't say), don't edit it and don't work around it. Stop and report it in the PR with the evidence: the test, the line, and why. The fix goes through a test-writer and the owner.
- Never weaken a check to get to green, and never add a comment or setting that switches a check off.
- Your summary is a claim; CI is the evidence. You don't review yourself.
