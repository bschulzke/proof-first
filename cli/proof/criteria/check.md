# The `proof-first check` command

These are the criteria for the checks CI runs on every pull request. Each
`##` heading is one criterion: its ID, then what must be true, then an
example. Each test names the criterion it proves, like `[RED-1]`.

Words used below:

- **Protected files:** the criteria folder, the cheats folder, the test
  paths, `protectedPaths`, and `proof-first.config.json` itself.
- **Approval commit:** a commit whose message has a line
  `Proof-Approved: <hash>`. It's where the developer signs off on the
  criteria and tests.
- **Finding:** a problem the check reports. Each finding names the
  criterion it breaks, so `[RED-1]` findings mean RED-1 failed.

## CFG-1: Settings that aren't given get their defaults

`{"tests": {"command": "npm test"}}` gives criteria `proof/criteria/`,
cheats `proof/cheats/`, test paths `["test/"]`, three cheats per criterion,
allowed failure types `["AssertionError"]`, stub marker
`proof-first: not implemented`, no protected paths, no approvers and no
mutation testing.

## CFG-2: Unknown or wrongly typed settings are refused by name

`{"tests": {"command": "npm test"}, "cheatsPerCriteria": 3}` is refused
with an error that names `cheatsPerCriteria`. So is
`{"tests": {"command": "npm test"}, "cheatsPerCriterion": "3"}`, naming
`cheatsPerCriterion`.

## CFG-3: The test command is required

`{}` is refused with an error that names `tests.command`.

## CFG-4: Protected files are recognized by path

With default settings and `protectedPaths: ["src/types.ts"]`,
`test/add.test.ts`, `proof/criteria/add.md`, `proof/cheats/ADD-1/a.patch`,
`src/types.ts` and `proof-first.config.json` are protected, and
`src/add.ts` is not. A path ending in `/` covers everything under it, `*`
matches within one folder and `**` matches across folders.

## CRIT-1: Each `##` heading in a criteria file is one criterion

`## ADD-1: Adding two numbers` followed by `2 plus 3 is 5.` is the
criterion `ADD-1`, titled `Adding two numbers`, with the description
`2 plus 3 is 5.`, from that file. Other heading levels are ordinary text.

## CRIT-2: A badly formed criterion heading is refused

`## add one: Adding` is refused, naming the file and the heading. An ID is
capital letters or digits, starting with a letter, then a dash and a
number, like `ADD-1` or `V2-10`.

## CRIT-3: The same ID twice is refused

`ADD-1` in both `a.md` and `b.md` is refused, naming both files.

## JUNIT-1: Test results are read from JUnit XML

A `<testcase name="[ADD-1] adds">` with no child passed. With a `<failure
type="AssertionError" message="expected 5">` child it failed, with that type
and message. With an `<error>` child it errored. With a `<skipped/>` child
it was skipped. Test cases nested in several `<testsuite>` levels are all
read.

## JUNIT-2: Unreadable test results are never read as zero tests

Text that isn't JUnit XML is refused. During a check, a test run that
writes no results, or results that can't be read, is a finding naming that
run.

## RUN-1: The test command reports through a results file

The test command runs from the root of the copy being checked, with
`PROOF_FIRST_JUNIT` set to the path where it must write JUnit XML. Its exit
code doesn't matter. Only the results it writes count.

## TRACE-1: Every criterion has a test

With criteria `ADD-1` and `ADD-2` and only `[ADD-1] adds` as a test, there's
a finding naming `ADD-2`.

## TRACE-2: Every test names a criterion

A test named `adds` with no `[ID]` tag is a finding naming that test. A test
may name several criteria, like `[ADD-1][ADD-2] adds`.

## TRACE-3: A test can't name a criterion that doesn't exist

`[ADD-9] adds`, with no criterion `ADD-9`, is a finding naming `ADD-9`.

## RED-1: Before implementation, every test fails

Run against the approved commit, where the code is still stubs, a test that
passes is a finding naming it. So is a skipped test.

## RED-2: Before implementation, tests fail for the right reason

A failure counts only if its type is in the allowed failure types or its
message contains the stub marker. `Cannot find module './add'` with type
`Error` is a finding naming the test. `proof-first: not implemented` thrown
by a stub is fine.

## CHEAT-1: Cheats are filed under the criterion they attack

`proof/cheats/ADD-1/always-five.patch` attacks `ADD-1`. A patch under a
folder that isn't a criterion ID, like `proof/cheats/misc/x.patch`, is a
finding naming the patch. Files in the cheats folder that don't end in
`.patch` are ignored.

## CHEAT-2: Each criterion has enough cheats

With three cheats per criterion and only two patches under
`proof/cheats/ADD-1/`, there's a finding naming `ADD-1`.

## CHEAT-3: Every cheat is caught

Each cheat is applied to a throwaway copy of the approved commit and the
tests run. At least one test naming the cheat's criterion must fail or
error. A cheat that hardcodes `return 5` is caught when
`[ADD-1] adds negatives` fails. A cheat that the tests for its criterion
all pass is a finding naming the patch.

## CHEAT-4: A cheat that no longer applies is a finding

A patch that `git apply` can't apply to the approved commit is a finding
naming the patch.

## CHEAT-5: A cheat can't change protected files

A patch that edits a test, a criterion or any other protected file is a
finding naming the patch and the file, even if the tests then fail.

## CHEAT-6: Checking leaves the repository as it was

After a check, the working tree, the index, the current branch and the list
of worktrees are the same as before.

## APPROVE-1: Approval is a commit signed by an approver

The most recent approval commit between base and head counts. It must be
signed with an SSH key listed in `approvers`. An unsigned approval commit,
or one signed with any other key, is a finding naming the commit.

## APPROVE-2: Approval names exactly what was approved

The hash in `Proof-Approved:` must equal the approval hash of the protected
files at the approval commit. Any other hash is a finding. The approval
hash is the SHA-256 of one line per protected file, sorted by path: the
path, a NUL character, the SHA-256 of the file's contents in hex, and a
newline.

## APPROVE-3: Approved files can't change after approval

A protected file that differs between the approval commit and head is a
finding naming the file.

## APPROVE-4: Changes to protected files need approval

If protected files changed between base and head and there's no approval
commit, there's a finding. With no `approvers` configured, there's a finding
saying so.

## SHORT-1: Changes that leave protected files alone skip approval

If no protected file changed between base and head, the approval, red and
cheat checks are skipped and the report says so. The green and mutation
checks still run.

## GREEN-1: After implementation, every test passes

At head, a failing, errored or skipped test is a finding naming it. A run
with no tests at all is a finding.

## MUT-1: The mutation score on changed files meets the threshold

With mutation testing set up, its command runs at head and its report is
read. Only mutants in files changed between base and head count. Killed and
Timeout count as caught. Survived and NoCoverage count as missed. A score
below the threshold is a finding with the score. A missing or unreadable
report is a finding too.

## MUT-2: Mutation testing that proves nothing is a finding

If changed files appear in the mutation report but none of their mutants
counts, for example because every one was ignored or failed to compile,
that's a finding. If no changed file appears in the report, mutation testing
is skipped and the report says so. The mutation tool's own settings belong
in `protectedPaths`, so its file list can't be narrowed.

## BASE-1: The rules come from the base commit

The settings are read from `proof-first.config.json` at the base commit, so
a change can't loosen the rules that judge it. If the base has no settings
file, the head's is used and the report says so.

## CLI-1: `proof-first check` reports and exits by result

`proof-first check --base <ref> --head <ref>` prints each finding with its
criterion ID. It exits 0 with no findings, 1 with findings, and 2 when it
can't run, such as a missing ref or settings it can't read. Without
`--head`, head is `HEAD`.

## CLI-2: `proof-first hash` prints the approval hash

`proof-first hash` prints the approval hash of the protected files at
`HEAD`, so the developer can put it in an approval commit.
