# Verification

How every change to this project is proven to work. The owner reviews **proof, not code**: acceptance criteria in plain sentences, the tests that check them, and CI results.

The risk this addresses: an AI agent writes the code, and could also write, or weaken, the tests that judge it. So the owner approves the tests before the code exists, a separate session tries to cheat them, and CI flags any later change to them.

## The loop

Each feature is one pull request, built by separate sessions that never play more than one role.

1. **The owner writes the spec**: what the feature should do.
2. **A test-writer session** writes the acceptance criteria (C1, C2, … in the PR description) and one or more tests per criterion. With no implementation yet, the tests must fail on the missing behavior, not on a setup error.
3. **A fresh cheater session** tries throwaway wrong implementations against the tests and lists the ones that still pass. A test-writer closes the gaps that matter, once, and lists in the PR any it leaves open.
4. **The owner approves** the criteria and tests by adding the `verification-approved` label.
5. **An implementer session** makes the tests pass without touching any protected path. If it does touch one, the **Verification guard** revokes the approval.
6. **The owner merges** once CI is green.

Bug fixes follow the same loop: the test that reproduces the bug comes first, and it must fail on the old code.

## Which tests count

`proof.config.json` says which files are the approved tests (`tests.paths`). Tests check behavior through the interface the criterion is about (here: describe it, for example "the CLI and its output files", "the HTTP API and the database", or "the exported functions of each module"), never through internals the implementer will write.

When the tests need an interface to compile against, the test-writer writes that contract too (types and signatures, with stubs that only throw "not implemented"). Contract-only files go in `protectedPaths`; the implementer fills in the stubs without changing their signatures.

## Checks

| Check | What it proves |
| --- | --- |
| Verification guard | Any change to a protected path needs the owner's approval, and any later change to it revokes the approval. Runs from the base branch, so a PR can't edit it. |
| The project's own tests, types and lint | The implementation does what the tests say. |

Make each of these a required status check on the default branch, or a failing check won't block a merge.

## Mutation testing (optional)

Mutation testing plants small bugs in the code and runs the tests against each; the score is the share they catch. It shows the tests check what they run. To turn it on, run the project's mutation tool in CI so it writes a mutation-testing-elements JSON report, set `mutation` in `proof.config.json` (report path and threshold), and add the shared **Mutation score** action after it.

## Known limit

Agents act through the owner's GitHub account, so GitHub can't tell an agent's label from the owner's. The guard makes protected changes impossible to miss, not impossible to make. Running agents under a separate bot account, with CODEOWNERS and required review, would make it enforceable.
