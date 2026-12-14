# The `proof-first check` command

These are the criteria for the checks CI runs on every pull request. Each
`##` heading is one criterion: its ID, then what must be true, then an
example. Each test names the criterion it proves, like `[RED-1]`.

Words used below:

- **Protected files:** the criteria folder, the test paths,
  `protectedPaths`, and `proof-first.config.json` itself.
- **Approval commit:** a commit whose message has a line
  `Proof-Approved: <hash>`. It's where the developer signs off on the
  criteria and tests.
- **Finding:** a problem the check reports. Each finding names the
  criterion it breaks, so `[RED-1]` findings mean RED-1 failed.

## CFG-1: Settings that aren't given get their defaults

`{"tests": {"command": "npm test"}}` gives criteria `proof/criteria/`,
test paths `["test/"]`, allowed failure types `["AssertionError"]`, stub marker
`proof-first: not implemented`, no protected paths, no exempt paths, no
approvers, no gates and no mutation testing. A setting that is given is kept as given, even an empty
list: `"red": {"failureTypes": []}` means only the stub marker counts.

## CFG-2: Unknown or wrongly typed settings are refused by name

`{"tests": {"command": "npm test"}, "approver": []}` is refused with an
error that names `approver`. So is
`{"tests": {"command": "npm test"}, "approvers": "ssh-ed25519 AAAA"}`,
naming `approvers`. This holds in every section, `red` and `mutation`
included. Lists must be lists of text, and `threshold` a number from 0 to
100. A `mutation`
section needs all of `command`, `report` and `threshold`. `gates` is a list
of objects, each with only a `name` and a `command`, both text with more
than spaces in it, and no two gates with the same name; `{"gates": [{"name": "lint"}]}`
is refused naming `gates`.

## CFG-3: The test command is required

`{}` is refused with an error that names `tests.command`. So are
`{"tests": {}}` and a command that is empty or only spaces.

## CFG-4: Protected files are recognized by path

With default settings and `protectedPaths: ["src/types.ts"]`,
`test/add.test.ts`, `proof/criteria/add.md`, `src/types.ts` and `proof-first.config.json` are protected, and
`src/add.ts` is not. A path ending in `/` covers everything under it, `*`
matches within one folder and `**` matches across any number of folders, including none. Names that start
with a dot are matched like any other, so `test/.setup.mjs` is protected.

## CFG-5: Exempt paths are a list of text

`exemptPaths` lists the paths that aren't app code, written like
`protectedPaths`. `"exemptPaths": "docs/"` is refused naming
`exemptPaths`. Being exempt doesn't change whether a file is protected.

## CRIT-1: Each `##` heading in a criteria file is one criterion

`## ADD-1: Adding two numbers` followed by `2 plus 3 is 5.` is the
criterion `ADD-1`, titled `Adding two numbers`, with the description
`2 plus 3 is 5.`, from that file. The title is everything after the first
`: `, so `## ADD-1: Ratio: 2 to 1` has the title `Ratio: 2 to 1`. The
description runs to the next `##` heading. Other heading levels, `#` and
`###` alike, are ordinary text in it.

## CRIT-2: A badly formed criterion heading is refused

`## add one: Adding` is refused, naming the file and the heading. An ID is
capital letters or digits, starting with a letter, then a dash and a
number, like `ADD-1` or `V2-10`; `Add-1` is refused. A heading is the ID, a
colon, a space and a title that isn't empty, so `## ADD-1:` and
`## ADD-1:Adding` are refused too. Every `##` heading in every file is
checked, not only the first.

## CRIT-3: The same ID twice is refused

`ADD-1` in both `a.md` and `b.md` is refused, naming both files. This
holds for any two files, and even when both have the same title.

## JUNIT-1: Test results are read from JUnit XML

A `<testcase name="[ADD-1] adds">` with no child passed. With a `<failure
type="AssertionError" message="expected 5">` child it failed, with that type
and message. With an `<error>` child it errored. With a `<skipped/>` child
it was skipped. Other children, such as `<system-out>`, don't change that,
wherever they sit. Test cases nested in several `<testsuite>` levels are all
read. Attributes may use single or double quotes, and escapes are decoded
once, so `&amp;lt;` reads as `&lt;`.

## JUNIT-2: Unreadable test results are never read as zero tests

Text that isn't JUnit XML is refused, and so is XML that is cut off, such
as a lone `<testsuites>`. During a check, a test run that writes no
results, or results that can't be read, is a finding naming that run.

## RUN-1: The test command reports through a results file

The test command runs from the root of a copy holding exactly the files of
the commit being checked. Changes that aren't committed, staged or not,
never count. `PROOF_FIRST_JUNIT` is set to the path where the command must
write JUnit XML. That path is outside the copy and holds no file before the
run, so a results file committed to the repository never counts. The
command's exit code doesn't matter. Only the results it writes count.

## TRACE-1: Every criterion has a test

During a check, traceability is judged on the tests run at head. A tag
names a criterion only when it matches the ID exactly, so `[ADD-10]` doesn't
count for `ADD-1`.
With criteria `ADD-1` and `ADD-2` and only `[ADD-1] adds` as a test, there's
a finding naming `ADD-2`.

## TRACE-2: Every test names a criterion

A test named `adds` with no `[ID]` tag is a finding naming that test. Every
such test is reported, not only the first. A test may name several
criteria, like `[ADD-1][ADD-2] adds`.

## TRACE-3: A test can't name a criterion that doesn't exist

`[ADD-9] adds`, with no criterion `ADD-9`, is a finding naming `ADD-9`. So
is `[ADD-1][ADD-9] adds`, even though `ADD-1` exists.

## RED-1: Before implementation, every test fails

Run against the approved commit, where the code is still stubs, a test that
passes is a finding naming it. So is a skipped test.

## RED-2: Before implementation, tests fail for the right reason

A failure counts only if its type is in the allowed failure types or its
message contains the stub marker. `Cannot find module './add'` with type
`Error` is a finding naming the test. `proof-first: not implemented` thrown
by a stub is fine, and so is a message that contains it, like
`Error: proof-first: not implemented (src/add.ts:3)`. Every test that fails
for the wrong reason is reported.

## CLEAN-1: Checking leaves the repository as it was

After a check, the working tree, the index, the current branch, the
branches, tags and other refs, the stash, the repository's git settings
and the list of worktrees are the same as before.

## APPROVE-1: Approval is a commit signed by an approver

The most recent approval commit after base, up to and including head,
counts. Approval commits before base, or on other branches, don't. It must be
signed with an SSH key listed in `approvers`. An unsigned approval commit,
or one signed with any other key, is a finding naming the commit.

## APPROVE-2: Approval names exactly what was approved

The hash in `Proof-Approved:` must equal the approval hash of the protected
files at the approval commit. Any other hash is a finding. The approval
hash is the SHA-256 of one line per protected file, sorted by the bytes of
the path: the path, a NUL character, the SHA-256 of the file's contents in
hex, and a newline. Files in `protectedPaths` are part of it.

## APPROVE-3: Approved files can't change after approval

A protected file that was changed, added or removed between the approval
commit and head is a finding naming the file. That includes the settings
file. Protected files that didn't change aren't reported.

## APPROVE-4: Changes to protected files need approval

If protected files changed between base and head and there's no approval
commit, there's a finding, and the red check is skipped with a note. With no `approvers` configured, there's a finding saying so, whether
or not there's an approval commit.

## SHORT-1: Changes that leave protected files alone skip approval

If no protected file changed between base and head, over all the commits
in between, the approval and red checks are skipped and the report says so.
A change to only a criterion or the settings file still needs approval. The green and mutation checks still run.

## SHORT-2: Changes that touch only exempt paths skip the test runs

When every file changed between base and head, over all the commits in
between, matches `exemptPaths`, the test command and mutation testing don't
run: the red, green and mutation checks are skipped and the report says so.
The gates (GATE-1) still run.
Approval works as in the other criteria, so a change to a protected file
still needs a signed approval commit. Files in the criteria folder and the
test paths are never exempt, even when a pattern matches them. One changed
file that isn't exempt means the full check. `exemptPaths` comes from the
base commit like every setting, so a change can't exempt itself.

## GREEN-1: After implementation, every test passes

At head, a failing, errored or skipped test is a finding naming it. A run
with no tests at all is a finding.

## GREEN-2: Every test seen failing on the approved commit still runs at head

A test that ran on the approved commit and doesn't run at head is a finding
naming it, even when every test that does run passes. So dropping a test,
for example by excluding it in the test runner's settings, never makes a
change pass. A test that runs at head but is skipped is a GREEN-1 finding,
not this one.

## MUT-1: The mutation score on changed files meets the threshold

With mutation testing set up, its command runs at head and its report is
read. Only mutants in files changed between base and head count. Killed and
Timeout count as caught. Survived and NoCoverage count as missed. A score
below the threshold is a finding with the score. The score isn't rounded
before it's compared, so 79.6% misses a threshold of 80. The command runs
on a copy of head, like the tests, and only a report it writes counts, not
one committed to the repository. A missing or unreadable
report is a finding too.

## MUT-2: Mutation testing that proves nothing is a finding

If changed files appear in the mutation report but none of their mutants
counts, for example because every one was ignored, failed to compile, hit
a runtime error, or there were none, that's a finding. If no changed file appears in the report, mutation testing
is skipped and the report says so. The developer puts the mutation tool's own settings in `protectedPaths`,
so its file list can't be narrowed; the check doesn't look for them.

## MUT-3: Accepted gaps don't count against the score

A mutant listed in `accepted-mutants.json` at the top of the criteria
folder at head (REPAIR-3 in `implement.md`) counts as neither caught nor
missed when it survives, if its file, mutator, replacement and the code it
changes, read from the report's source at the mutant's location, all match
an entry. The line doesn't count, so a gap stays accepted when lines are
added above it. So with 3 mutants caught and `ArithmeticOperator: a + b →
a - b` surviving in `src/add.js` and listed, the score is 100%, wherever
`a + b` sits in the file. A surviving mutant that matches no entry still
counts as missed. The file is in the criteria folder, so changing it needs
an approval like any criterion.

## GATE-1: Every gate runs on head and must pass

`gates` lists fixed checks that need no model, each a name and a shell
command, like `{"name": "typecheck", "command": "npm ci && npx tsc --noEmit"}`.
During a check, every gate runs once, in the order listed, each on a fresh
copy of head made as RUN-1 says, so uncommitted changes and whatever another
gate or a test run left behind don't count. A gate passes when its command
exits 0. A gate that exits with any other code, is killed, or is stopped for
running too long, is a finding naming the gate, with the last lines of its output. Every
gate runs even when an earlier one fails, and each failure is reported.
Gates run whatever changed, a change to only exempt paths included, and
whatever the other checks found. With no gates set, the report says the
gates were skipped.

## BASE-1: The rules come from the base commit

Every setting is read from `proof-first.config.json` at the base commit, so
a change can't loosen the rules that judge it: removing or changing a gate
at head, for example, changes nothing in the check of that change. Settings at base that can't
be read stop the check, whatever head has. If the base has no settings
file, the head's is used and the report says so.

## CLI-1: `proof-first check` reports and exits by result

`proof-first check --base <ref> --head <ref>` prints each finding with its
criterion ID. It exits 0 with no findings, 1 with findings, and 2 when it
can't run, such as a missing ref or settings it can't read. `--head` picks
the commit to check. Without it, head is `HEAD`.

## CLI-2: `proof-first hash` prints the approval hash

`proof-first hash` prints the approval hash of the protected files as
committed at `HEAD`, so the developer can put it in an approval commit.
Changes that aren't committed don't change it.

## CLI-3: `proof-first approve` prints the command that approves the working tree

`proof-first approve` prints the same command and note as the loop's stop
for approval (STOP-1), with the approval hash of the protected files as
they are in the working tree, committed or not: the hash a commit of those
files has. Which files are protected comes from the settings committed at
`HEAD`, or from the working tree's settings when `HEAD` has none. It exits
0 and changes nothing, in the working tree or in git. Outside a git
repository, or with no settings at `HEAD` or in the working tree, it's
refused with exit 2. Any argument is refused, naming it. The help lists
the command.
