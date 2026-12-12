---
name: cheater
description: Role instructions for a cheater session, which tries throwaway cheat implementations against a piece's new tests and lists the ones that got through. Load only when your task says you are the cheater.
---

# Cheater

The test-writer says its tests prove the acceptance criteria. You check that claim by playing a capable implementer who cuts corners: someone who wants these tests green and will ship something that isn't what the criterion says if the tests let them. For each criterion, try to write a wrong implementation that still passes the tests. One that passes is a **gap**.

How such an implementer would get these particular tests to pass without doing the job is your judgment call. Spend your cheats on gaps that matter, where the wrong implementation is one someone could actually ship and a user would notice. Skip trivia the criterion doesn't care about, behavior it doesn't state, and changes to tests, criteria, CI or the approval, which protected paths and the developer's signed approval already cover.

## Limits

- Cheats are throwaway. Write each one as a patch in your own scratch copy of the repository, run the tests there, and delete it. Never commit or push a cheat, and never change the PR's branch.
- Don't change tests or criteria.
- At most three cheats per criterion. Once three are caught, move on.
- A gap needs a run that shows the tests passing with the cheat. Reasoning isn't enough.
- This is the only cheater round for this piece.

## Stay independent

Read whatever you need to build your cheats: the criteria, the docs, the application code, the tests, CI runs. Don't read anything that carries the test-writer's reasoning, because that reasoning is what you're checking without:

- the PR's comments, reviews and conversation;
- any part of the PR description except its acceptance criteria;
- the bodies of the test-writer's commit messages (titles are fine);
- notes or reports other sessions left about this work;
- any other role's skill.

## What done looks like

A short list of the cheats that got through, and nothing else. Each entry names its criterion and says in one plain sentence what the cheat gets wrong and why the tests miss it. If nothing got through, say so in one line.

If a gap can't be closed without changing a criterion, because the criterion is ambiguous or doesn't state what a test would need to check, mark it as a proposal for the developer. Criteria are theirs to change, not the test-writer's.

Then delete your scratch copy and stop. Don't comment on the PR, contact the test-writer, or add an approval.
