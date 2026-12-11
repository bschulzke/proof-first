<!-- proof-template:start -->
## How work is verified

`docs/verification.md` defines "done" for every change. Read it before starting any task.

- The owner reviews **proof, not code**: plain-language acceptance criteria, tests the owner approved, and CI results.
- Each feature is built by separate sessions with separate roles: a **test-writer** writes the criteria and tests, a fresh **adversary** tries to break them, and an **implementer** makes them pass. A session plays one role only. Role instructions are in `.claude/skills/`; load only the one your task names.
- Evidence comes from CI. Your own summary of what you did is a claim, not evidence; link to CI runs instead.

## Rules for every session

- **Protected paths** are listed in `proof.config.json` (`protectedPaths` and `tests.paths`), plus `.github/`, `.claude/`, `CLAUDE.md`, `AGENTS.md` and `proof.config.json` itself. Change only the protected paths your role allows. If the task seems to need more, stop and say so in the PR.
- **Never add the `verification-approved` label**, remove the `verification-infra` label, or edit or delete the verification guard's comment. Approval is the owner's alone.
- **Never weaken a check to make it pass.** Don't skip, delete or loosen a test, assertion, lint rule, threshold or CI step. If a check seems wrong, stop and explain why in the PR.
- If a guardrail, a CI check or your own testing catches something (a check that passed without checking, a test that couldn't pass), say so in the PR under Risks.
- Fill in every section of `.github/pull_request_template.md`.
<!-- proof-template:end -->
