# What the tests check

These are the criteria for the view of the finished tests that the loop
prints when it stops for approval, and that `proof-first review` prints on
its own, so the developer approves what the tests actually check, not a
session's account of them. The view is read from the test files alone: no
model and no test runs. Each `##` heading is one
criterion: its ID, then what must be true. Each test names the criterion it
proves, like `[VIEW-1]`.

Words used below:

- **Test file:** a file in the test paths, outside any `node_modules`
  folder, whose name ends in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`,
  `.mjs` or `.cjs`, and that calls `it` or `test` as Vitest and Jest test
  files do, whether it imports them from `vitest` or `@jest/globals` or uses
  them as globals. Other files, like a test runner of the project's own,
  aren't shown.
- **Test:** one call of `it`, `test`, `it.only` or `test.only`, or of
  `it.each(...)` or `test.each(...)`, in a test file, inside any number of
  `describe` calls. Skipped and to-do tests, like `it.skip`, `test.todo`
  and any test inside `describe.skip`, aren't tests: they aren't shown and
  name no criterion.
- **Test's name:** the names of the `describe` calls around it and its own,
  joined with ` > `, with criterion tags like `[ADD-1]` taken out and the
  spaces around them tidied. A test names the criteria tagged anywhere in
  those names, and only those: a tag in a comment or elsewhere names none.
- **Assertion:** one `expect(...)` or `expect.soft(...)` chain that ends in
  a matcher call, like `expect(add(2, 3)).toBe(5)`, made in the test itself
  or in a helper the test calls, directly or through other helpers.
- **Helper:** a function declared in the project's own files, in any file
  outside `node_modules`, whether the test file declares it or imports it:
  declared with `function`, set to a `const` like
  `const check = () => { … }`, or a method of a class or object.
- **Changed since the last commit:** a criterion has changed when it's new,
  or its title or text differs from the criterion with its ID committed at
  `HEAD`. A test has changed when it's new, or its own text, its test file's
  path, its name, or the text of a helper it reaches in a file in the test
  paths differs from every test committed at `HEAD`. With no commit at
  `HEAD`, every criterion and test is new. Only files git doesn't ignore
  count, on both sides.
- **Flag:** a line starting with `⚠ ` after its indent, for something the
  developer should look at before approving.

## VIEW-1: The loop shows what the tests check before the approval command

When the loop stops for approval (STOP-1), its summary prints the view of
the test files among the working tree's files at the end, after everything
else STOP-1 lists and just before the line that starts `To approve`. The
view's flags are for the developer to read: they aren't findings, and the
loop's exit code is what STOP-1 says without them. With no test file, the
view is just:

```
What the tests check:

No Vitest or Jest tests to show.
```

## VIEW-4: Only criteria that changed since the last commit are shown

The view shows a criterion only when it changed since the last commit, or
when the tests that name it did: one of them is new or changed, or a test
that named it at `HEAD` no longer does, unchanged. Its block still lists
every test that names it, changed or not. Any other criterion is left out.
When there are test files but no criterion to show, the view is just:

```
What the tests check:

No criteria or tests changed since the last commit.
```

## VIEW-6: New and changed are marked, down to the line

Each criterion's heading ends in ` (new)` when no criterion had its ID at
the last commit, and ` (changed)` otherwise. Under a changed criterion:

- When its title or text changed, `  Criterion text:` comes first, then
  each line of its title and text, blank lines left out, that was dropped
  or added, in order, indented four spaces and starting `- ` for a line
  dropped or `+ ` for a line added. Lines both sides have aren't shown.
- A test with no test of its file and name, at the last commit, naming
  the criterion, starts with `+ ` after its indent. A test changed since
  then (VIEW-4) starts with `~ `. A test unchanged has no mark.
- Under a test marked `~`, each line of the test's own block, its cases,
  its assertions and its helper calls, that wasn't in the same test's
  block at the last commit starts with `+ ` after its indent, and each line
  that's gone shows where it was, starting with `- `. Lines both have are
  shown unmarked.
- After its tests, each test that named it at the last commit, with no
  test of its file and name naming it now, is shown with no lines under
  it, as `  - name (removed)`.

A mark comes before a flag: `  + ⚠ name (no assertion)`. So the view of a
changed criterion reads:

```
ADD-2: Adding later (changed)
  Criterion text:
    - addLater resolves to the sum.
    + addLater resolves to the sum, or rejects a non-number.
  adding > resolves the sum
    addLater(1, 2) resolves toBe 3
  + adding > rejects a non-number
    addLater('x', 1) rejects toThrow 'not a number'
  ~ adding > handles zero
    - addLater(0, 0) resolves toBe 1
    + addLater(0, 0) resolves toBe 0
  - adding > an old test (removed)

```

Where lines were both dropped and added at one place, the dropped ones come
first.

## VIEW-5: An assertion in a helper shows under the call that reaches it

When the test calls a helper whose assertions, or those of the helpers it
calls in turn, are assertions of the test, the call shows as a line of its
own, where the test makes it, indented four spaces: the call as written,
with names shown as VIEW-7 says. Every assertion reached through that call
follows it, in the order written, indented six spaces, shown as written in
its helper with names shown as VIEW-7 says, and flagged as FLAG-2 says. A helper
reached again from inside itself adds nothing. So these files:

```ts
// test/odds.ts
export async function expectOdds(expected: string) {
  await vi.waitFor(() => expect(percentages()).toEqual([expected]))
}

// test/dice.test.ts
it('[DICE-1] counts d6 dice', async () => {
  await fill({ d6: 2 })
  await expectOdds('2.78%')
})
```

show as:

```
DICE-1: Any number of each standard die
  counts d6 dice
    expectOdds('2.78%')
      percentages() toEqual ['2.78%']

```

## VIEW-7: Names are shown as what they stand for, down to what's written

In an assertion and in a helper call line, a name is shown as what it
stands for, where that's written in the project's files:

- A name declared with `const` inside the test, or inside a helper, is
  shown as what it's set to.
- A helper's parameter is shown as the argument the call that reached the
  helper gives it, or as its default when the call gives none.
- A name taken apart from one of these, like `const [a, b] = pair` or a
  parameter `{ a, b }`, and a part like `row.odds` or `pair[0]`, is shown
  as that part, when what it's taken from is a list or object written out.
- A `for … of` loop over a list written out as `[…]`, or a `.forEach` on
  one, has its assertions and helper calls shown once for each element, in
  order, with the loop's name for the element shown as that element.

What a name is shown as has its own names shown the same way, until only
what's written is left. A value only known when the tests run, like a
call's result, is shown as the expression written, never worked out. A
name stays as written when what it would be shown as is longer than 80
characters, when it's a parameter of a test with a table (VIEW-3 shows the
cases), or when it's declared some other way, like with `let` or outside
the test. A loop over anything but a list written out is shown once, with
its names as written. Where what's shown in a name's place would read
differently beside what's around it, it's put in parentheses. So these
files:

```ts
// test/checks.ts
export function checkSum(a: number, b: number, sum = a + b) {
  const total = add(a, b)
  expect(total).toBe(sum)
}

// test/add.test.ts
it('[ADD-1] adds small numbers', () => {
  for (const [a, b] of [[1, 2], [3, 4]]) {
    checkSum(a, b)
  }
})
```

show as:

```
ADD-1: Adding two numbers
  adds small numbers
    checkSum(1, 2)
      add(1, 2) toBe 1 + 2
    checkSum(3, 4)
      add(3, 4) toBe 3 + 4

```

## REVIEW-1: `proof-first review` prints the view for the working tree

`proof-first review` prints the view, as VIEW-2 to FLAG-3 say, of the test
files among the working tree's files, with the criteria in the working
tree, compared with the last commit as VIEW-4 says. Its settings are the
working tree's. It exits 0 whatever the view flags, and changes nothing, in
the working tree or in git. Outside a git repository, with no settings in
the working tree, or with criteria that can't be read, it's refused with
exit 2. Any argument is refused, naming it. The help lists the command.

## VIEW-2: Each criterion lists its tests and what they assert

The view starts with `What the tests check:` and an empty line. Then come
the criteria at the end that VIEW-4 shows, in the order the criteria files
give them, each as a block: `ID: title`, then every test that names it (test files by path,
each from top to bottom), indented two spaces, and under each test its
assertions in the order written, indented four spaces. An empty line ends
each block. A test that names two criteria is under both.

An assertion is shown as the value checked, then `not`, `resolves` or
`rejects` where the chain has them, then the matcher, then its arguments
separated by `, `, all separated by spaces. Each piece is as written in the
file, with every run of whitespace made one space, and names shown as
VIEW-7 says. So this test:

```ts
describe('[ADD-1] adding', () => {
  it('handles negatives', async () => {
    const sum = add(-2, -3)
    expect(sum).toBe(-5)
    expect(add(2, 3)).not.toBe(6)
    await expect(addLater('x', 1)).rejects.toThrow('not a number')
  })
})
```

is shown as:

```
ADD-1: Adding two numbers
  adding > handles negatives
    add(-2, -3) toBe -5
    add(2, 3) not toBe 6
    addLater('x', 1) rejects toThrow 'not a number'

```

## VIEW-3: A test with a table shows each case

A test written as `it.each(table)` or `test.each(table)`, where the table is
an array written in the call, is shown once, with its name as written, and
under it, before its assertions, one line for every element of the array,
however many there are:
`case ` and the element as written, indented four spaces. So
`it.each([[1, 2, 3], [2, 2, 4]])('[ADD-1] adds %i and %i', …)` shows
`adds %i and %i`, then `    case [1, 2, 3]` and `    case [2, 2, 4]`.

## FLAG-1: A criterion no test names is flagged

When there's at least one test file, a criterion shown that no test names
has just one line in its block: `  ⚠ No test names this criterion.`

## FLAG-2: Tests that check almost nothing are flagged

An assertion that checks almost nothing is flagged: its line starts with
`⚠ ` after the indent and ends with ` (checks almost nothing)`. Those are
the matchers `toBeDefined`, `toBeTruthy` and `toBeFalsy`, with or without
`not`; `toBeUndefined` and `toBeNull` after `not`; `toThrow` and
`toThrowError` after `not`, or with no argument, since a stub throws too;
`toMatchSnapshot` and `toMatchFileSnapshot`, whose stored copy is written by
whatever runs first; and `toMatchInlineSnapshot` with no argument. A
`resolves` or `rejects` before the matcher changes nothing. A test with no
assertion is flagged: its name's line starts with `⚠ ` after the indent and
ends with ` (no assertion)`.

## FLAG-3: Results no test checks are flagged

The view reads the test files with TypeScript's type checker, using the
`tsconfig.json` nearest above each test file inside the project, or, with
none, settings under which JavaScript files are read too and `./add.js`
finds `add.ts`. When an assertion checks the result of a call to a function
or method declared in the project's own files, however it's declared (with
`function`, as an arrow function set to a `const`, or in a class or object), not in `node_modules` or TypeScript's
own libraries, the view looks at the properties of the call's type, after
awaiting a promise, that are declared in the project's own files and that
aren't methods or functions.

A property counts as checked when any assertion, in any test, checks that
property of a result of that function by name: `expect(r.total)`,
`expect(r.total.cents)`, `expect(r).toHaveProperty('total', 3)`,
`expect(r).toMatchObject({ total: 3 })`, or `expect(total)` after
`const { total } = parse(…)`, where `r` is the call itself or a `const` set
to it, with or without `await`. An assertion that checks the whole result
with `toEqual`, `toStrictEqual` or `toBe`, with or without `resolves`,
checks every property, whether it names the call itself or a `const` set
to it. Any other matcher on the whole result checks none.

When some properties of a function's results are never checked, and an
assertion of a test the view shows checks a result of that function, the
view ends with `Results no test checks:`, then, for each such function in order
of its name, `  ⚠ name(): ` and those properties in the order they're
declared, separated by `, `, then an empty line. So a test that only checks
`parse('a: 1').name`, where `parse` returns `{ name, total, warnings }`,
gives `  ⚠ parse(): total, warnings`. When every property is checked,
there's no such section.
