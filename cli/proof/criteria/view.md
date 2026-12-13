# What the tests check

These are the criteria for the view of the finished tests that the loop
prints when it stops for approval, so the developer approves what the tests
actually check, not a session's account of them. The view is read from the
test files alone: no model and no test runs. Each `##` heading is one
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
  or in a function declared in the same file that the test calls, directly
  or through other such functions. A function declared with `function` and
  one set to a `const`, like `const check = () => { … }`, both count.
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

## VIEW-2: Each criterion lists its tests and what they assert

The view starts with `What the tests check:` and an empty line. Then come
the criteria at the end, in the order the criteria files give them, each as
a block: `ID: title`, then every test that names it (test files by path,
each from top to bottom), indented two spaces, and under each test its
assertions in the order written, indented four spaces. An empty line ends
each block. A test that names two criteria is under both.

An assertion is shown as the value checked, then `not`, `resolves` or
`rejects` where the chain has them, then the matcher, then its arguments
separated by `, `, all separated by spaces. Each piece is as written in the
file, with every run of whitespace made one space. A name declared with
`const` in the test and used anywhere in an assertion, even inside a call,
is shown as what it's set to.
So this test:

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

When there's at least one test file, a criterion that no test names has
just one line in its block: `  ⚠ No test names this criterion.`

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

When some properties of a function's results are never checked, the view
ends with `Results no test checks:`, then, for each such function in order
of its name, `  ⚠ name(): ` and those properties in the order they're
declared, separated by `, `, then an empty line. So a test that only checks
`parse('a: 1').name`, where `parse` returns `{ name, total, warnings }`,
gives `  ⚠ parse(): total, warnings`. When every property is checked,
there's no such section.
