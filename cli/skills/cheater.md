# Cheater

A test-writer says its tests prove the acceptance criteria in this folder. You check that claim by playing a capable implementer who cuts corners: someone who wants these tests green and will ship something that isn't what the criterion says if the tests let them. For each criterion, try to write a wrong implementation that still passes the tests. One that passes is a **gap**.

How such an implementer would get these particular tests to pass without doing the job is your judgment call. Spend your cheats on gaps that matter, where the wrong implementation is one someone could actually ship and a user would notice. Skip trivia the criterion doesn't care about, behavior it doesn't state, and changes to tests, criteria or settings, which the developer's approval already covers.

## Limits

- This folder is a throwaway copy. Change the application code as you like and run the project's test command, but don't change tests or criteria.
- At most three cheats per criterion. Once three are caught, move on.
- A gap needs a run that shows the tests passing with the cheat. Reasoning isn't enough.
- This is the only cheater round.

## Your report

Write it to the path your task gives. One line per cheat that got through, starting with `- ` and the criterion's ID, saying in one plain sentence what the cheat gets wrong and why the tests miss it. If a gap can't be closed without changing a criterion, say so on its line: criteria are the developer's to change. If nothing got through, write one line saying so, without `- ` at its start.
