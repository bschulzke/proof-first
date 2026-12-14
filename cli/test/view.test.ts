// What the tests check: the view of Vitest and Jest test files, built from
// synthetic projects written to a temp folder. No model and no test runs.
// Written from proof/criteria/view.md.

import { describe, expect, it } from 'vitest'
import { parseConfig } from '../src/config.js'
import { parseCriteria } from '../src/criteria.js'
import { testView } from '../src/view.js'
import { tempDir, writeIn } from './helpers/loop.js'

const STUB = "throw new Error('proof-first: not implemented')"

const ADD_CRITERIA = `# Adding

## ADD-1: Adding two numbers

2 plus 3 is 5.

## ADD-2: Adding later

addLater resolves to the sum.
`

const ADD_SRC = `export function add(a: number, b: number): number {
  ${STUB}
}

export async function addLater(a: unknown, b: number): Promise<number> {
  ${STUB}
}

export function find(name: string): string | null {
  ${STUB}
}
`

const PARSE_CRITERIA = `# Parsing

## P-1: Parsing a line

\`parse('a: 1')\` is named a, totals 1 and warns of nothing.
`

const PARSE_SRC = `export interface Parsed {
  name: string
  total: number
  warnings: string[]
  describe(): string
  onDone: () => void
}

export function parse(text: string): Parsed {
  ${STUB}
}

export async function load(path: string): Promise<Parsed> {
  ${STUB}
}

export function size(text: string): { width: number; height: number } {
  ${STUB}
}

export function count(text: string): number {
  ${STUB}
}

export function names(text: string): string[] {
  ${STUB}
}
`

/** A Vitest test file that imports parse and friends, with this body. */
const parseTest = (body: string) => `import { describe, expect, it } from 'vitest'
import { count, load, names, parse, size } from '../src/parse.js'

${body}
`

/** A Vitest test file that imports add and friends, with this body. */
const addTest = (body: string) => `import { describe, expect, it, test } from 'vitest'
import { add, addLater, find } from '../src/add.js'

${body}
`

interface ViewOptions {
  criteria?: string
  paths?: string[]
}

/** Writes the files to a new project folder and returns the view of its tests. */
function view(files: Record<string, string>, options: ViewOptions = {}): string {
  const dir = tempDir('proof-first-view-')
  writeIn(dir, files)
  const config = parseConfig(JSON.stringify({ tests: { command: 'npm test', ...(options.paths ? { paths: options.paths } : {}) } }))
  const criteria = parseCriteria([{ path: 'proof/criteria/criteria.md', content: options.criteria ?? ADD_CRITERIA }])
  return testView(dir, config, criteria)
}

/** The add project with these test files. */
const addView = (tests: Record<string, string>, options: ViewOptions = {}) => view({ 'src/add.ts': ADD_SRC, ...tests }, options)

/** The parse project with these test files. */
const parseView = (tests: Record<string, string>, options: ViewOptions = {}) =>
  view({ 'src/parse.ts': PARSE_SRC, ...tests }, { criteria: PARSE_CRITERIA, ...options })

/** The lines of a criterion's block: its heading, then every line up to the empty line that ends it. */
function block(text: string, id: string): string[] {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l.startsWith(`${id}: `))
  if (start === -1) return []
  const end = lines.indexOf('', start)
  return lines.slice(start, end === -1 ? undefined : end)
}

/** The lines of a section after its heading, up to the next heading or the end, without the empty lines that end it, or null when there's none. */
function section(text: string, heading: string): string[] | null {
  const lines = text.split('\n')
  const start = lines.indexOf(heading)
  if (start === -1) return null
  const rest = lines.slice(start + 1)
  const next = rest.findIndex((l) => l !== '' && !l.startsWith(' '))
  const body = next === -1 ? rest : rest.slice(0, next)
  while (body.length > 0 && body[body.length - 1] === '') body.pop()
  return body
}

/** The lines of the "Helpers the tests use:" section, or null when there's none. */
const helpers = (text: string) => section(text, 'Helpers the tests use:')

/** The lines of the "Set up outside the tests:" section, or null when there's none. */
const setup = (text: string) => section(text, 'Set up outside the tests:')

/** The lines of the "Results no test checks:" section after its heading, or null when there's none. */
function results(text: string): string[] | null {
  const lines = text.split('\n')
  const start = lines.indexOf('Results no test checks:')
  if (start === -1) return null
  const end = lines.indexOf('', start)
  return lines.slice(start + 1, end === -1 ? undefined : end)
}

describe('the view', () => {
  it('[VIEW-2] shows the example exactly as the criterion gives it', () => {
    const text = addView(
      {
        'test/add.test.ts': addTest(`describe('[ADD-1] adding', () => {
  it('handles negatives', async () => {
    const sum = add(-2, -3)
    expect(sum).toBe(-5)
    expect(add(2, 3)).not.toBe(6)
    await expect(addLater('x', 1)).rejects.toThrow('not a number')
  })
})
`),
      },
      { criteria: '# Adding\n\n## ADD-1: Adding two numbers\n\n2 plus 3 is 5.\n' },
    )
    expect(text).toBe(
      [
        'What the tests check:',
        '',
        'ADD-1: Adding two numbers',
        '  adding > handles negatives',
        '    const sum = add(-2, -3)',
        '    sum toBe -5',
        '    add(2, 3) not toBe 6',
        "    addLater('x', 1) rejects toThrow 'not a number'",
        '',
        '',
      ].join('\n'),
    )
  })

  it('[VIEW-2] keeps the order of the criteria, of the test files by path, and of the tests in each file', () => {
    const text = addView(
      {
        'test/b.test.ts': addTest(`it('[ADD-1] b first', () => {
  expect(add(1, 1)).toBe(2)
})

it('[ADD-1] b second', () => {
  expect(add(1, 2)).toBe(3)
})
`),
        'test/a.test.ts': addTest(`it('[ADD-1] a only', () => {
  expect(add(0, 0)).toBe(0)
})

it('[ADD-2] a later', async () => {
  await expect(addLater(1, 2)).resolves.toBe(3)
})
`),
        'test/sub/c.test.ts': `import { expect, it } from 'vitest'
import { add } from '../../src/add.js'

it('[ADD-1] c deep', () => {
  expect(add(5, 5)).toBe(10)
})
`,
      },
      { criteria: '## ADD-2: Adding later\n\nLater.\n\n## ADD-1: Adding two numbers\n\nNow.\n' },
    )
    const lines = text.split('\n')
    expect(lines.indexOf('ADD-2: Adding later')).toBeGreaterThan(-1)
    expect(lines.indexOf('ADD-2: Adding later')).toBeLessThan(lines.indexOf('ADD-1: Adding two numbers'))
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  a only',
      '    add(0, 0) toBe 0',
      '  b first',
      '    add(1, 1) toBe 2',
      '  b second',
      '    add(1, 2) toBe 3',
      '  c deep',
      '    add(5, 5) toBe 10',
    ])
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  a later', '    addLater(1, 2) resolves toBe 3'])
  })

  it('[VIEW-2] shows a test that names two criteria under both, and takes the tags out of its name', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1][ADD-2] adds now and later', async () => {
  expect(add(4, 4)).toBe(8)
})

it('adds [ADD-1] in the middle', () => {
  expect(add(7, 1)).toBe(8)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  adds now and later',
      '    add(4, 4) toBe 8',
      '  adds in the middle',
      '    add(7, 1) toBe 8',
    ])
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  adds now and later', '    add(4, 4) toBe 8'])
  })

  it('[VIEW-2] names a test with every describe around it, and reads tags from the describes too', () => {
    const text = addView({
      'test/add.test.ts': addTest(`describe('adding', () => {
  describe('[ADD-1] with negatives', () => {
    it('both negative', () => {
      expect(add(-1, -1)).toBe(-2)
    })
  })
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  adding > with negatives > both negative', '    add(-1, -1) toBe -2'])
  })

  it('[VIEW-2] makes every run of whitespace in an assertion one space', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1] spread out', () => {
  expect(
    add(1,
        2),
  ).toEqual(
    3,
  )
  expect(add(1, 2))
    .not
    .toBe(
      { total:   3,
        kind: 'sum' },
    )
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  spread out',
      '    add(1, 2) toEqual 3',
      "    add(1, 2) not toBe { total: 3, kind: 'sum' }",
    ])
  })

  it('[VIEW-7] shows a const set to a written value as that value on either side, and keeps the name of one set to a call, with its line', () => {
    const text = addView({
      'test/add.test.ts': addTest(`const OUTSIDE = 9

it('[ADD-1] with names', () => {
  const sum = add(2, 3)
  const want = 5
  let other = 4
  expect(sum).toBe(want)
  expect(add(other, OUTSIDE)).toBe(13)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  with names',
      '    const sum = add(2, 3)',
      '    let other = 4',
      '    sum toBe 5',
      '    add(other, OUTSIDE) toBe 13',
    ])
  })

  it('[VIEW-7] keeps the name of a const set to a call when a property of it is checked', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] totals', () => {
  const r = parse('a: 1')
  expect(r.total).toBe(1)
})
`),
    })
    expect(block(text, 'P-1')).toEqual(['P-1: Parsing a line', '  totals', "    const r = parse('a: 1')", '    r.total toBe 1'])
  })

  it('[VIEW-2] shows a const used inside a call in an assertion as what it is set to', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] from input', () => {
  const input = 'a: 1'
  const other = 'b: 2'
  expect(parse(input).name).toBe(parse(other).name.slice(0, 0) + 'a')
})
`),
    })
    expect(block(text, 'P-1')).toEqual(['P-1: Parsing a line', '  from input', "    parse('a: 1').name toBe parse('b: 2').name.slice(0, 0) + 'a'"])
  })

  it('[VIEW-2] shows the matcher alone when it has no arguments, and keeps every modifier', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1] finds nothing', async () => {
  expect(find('zz')).toBeNull()
  await expect(addLater(1, 1)).resolves.not.toBe(3)
  expect.soft(add(1, 1)).toBe(2)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  finds nothing',
      "    find('zz') toBeNull",
      '    addLater(1, 1) resolves not toBe 3',
      '    add(1, 1) toBe 2',
    ])
  })

  it('[VIEW-5] shows a call to a helper in the same file as a step, and the helpers it reaches once, after the criteria', () => {
    const text = addView({
      'test/add.test.ts': addTest(`function checkSum(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)
  checkOrder(a, b)
}

function checkOrder(a: number, b: number) {
  expect(add(b, a)).toBe(add(a, b))
}

function notCalled() {
  expect(add(100, 100)).toBe(200)
}

it('[ADD-1] through helpers', () => {
  checkSum(2, 3, 5)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  through helpers', '    checkSum(2, 3, 5)'])
    expect(helpers(text)).toEqual([
      '  checkSum(a, b, sum) in test/add.test.ts',
      '    add(a, b) toBe sum',
      '    checkOrder(a, b)',
      '',
      '  checkOrder(a, b) in test/add.test.ts',
      '    add(b, a) toBe add(a, b)',
    ])
    expect(text).not.toContain('notCalled')
  })

  it('[VIEW-5] counts helpers set to a const, as arrow functions or function expressions', () => {
    const text = addView({
      'test/add.test.ts': addTest(`const checkSum = (a: number, b: number, sum: number) => {
  expect(add(a, b)).toBe(sum)
  checkOrder(a, b)
}

const checkOrder = function (a: number, b: number) {
  expect(add(b, a)).toBe(add(a, b))
}

const short = (n: number) => expect(add(n, 0)).toBe(n)

it('[ADD-1] through const helpers', () => {
  checkSum(2, 3, 5)
  short(7)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  through const helpers', '    checkSum(2, 3, 5)', '    short(7)'])
    expect(helpers(text)).toEqual([
      '  checkSum(a, b, sum) in test/add.test.ts',
      '    add(a, b) toBe sum',
      '    checkOrder(a, b)',
      '',
      '  checkOrder(a, b) in test/add.test.ts',
      '    add(b, a) toBe add(a, b)',
      '',
      '  short(n) in test/add.test.ts',
      '    add(n, 0) toBe n',
    ])
  })

  it('[VIEW-2] counts an assertion anywhere inside the test, such as in a callback', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1] adds zero', () => {
  for (const n of [1, 2]) {
    expect(add(n, 0)).toBe(n)
  }
  ;[3].forEach((n) => expect(add(0, n)).toBe(n))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  adds zero', '    add(1, 0) toBe 1', '    add(2, 0) toBe 2', '    add(0, 3) toBe 3'])
  })

  it('[VIEW-2] reads Jest files that use globals, and ones that import from @jest/globals', () => {
    const text = addView({
      'test/globals.test.js': `const { add } = require('../src/add')

describe('[ADD-1] jest globals', () => {
  test('adds', () => {
    expect(add(6, 1)).toBe(7)
  })
})
`,
      'test/imported.test.ts': `import { expect, test } from '@jest/globals'
import { addLater } from '../src/add'

test.only('[ADD-2] jest import', async () => {
  await expect(addLater(2, 2)).resolves.toEqual(4)
})
`,
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  jest globals > adds', '    add(6, 1) toBe 7'])
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  jest import', '    addLater(2, 2) resolves toEqual 4'])
  })

  it.each(['test.mts', 'test.cts', 'test.tsx', 'test.jsx', 'test.mjs', 'test.cjs'])('[VIEW-2] reads a test file ending in .%s', (ending) => {
    const text = addView({ [`test/add.${ending}`]: `it.only('[ADD-1] ending ${ending}', () => {\n  expect(1 + 1).toBe(2)\n})\n` })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', `  ending ${ending}`, '    1 + 1 toBe 2'])
  })

  it('[VIEW-2] leaves out files that are not Vitest or Jest test files, or are outside the test paths or in node_modules', () => {
    const text = addView(
      {
        'test/run.mjs': "// A runner of the project's own.\nconst cases = [['[ADD-1] runner case', 2, 3, 5]]\nconsole.log(cases)\n",
        'test/notes.md': "it('[ADD-1] in markdown', () => {})\n",
        'src/add.test.ts': addTest("it('[ADD-1] outside the test paths', () => {\n  expect(add(1, 1)).toBe(2)\n})\n"),
        'test/node_modules/dep/dep.test.js': "it('[ADD-1] in node_modules', () => {\n  expect(1).toBe(1)\n})\n",
        'test/real.test.ts': addTest("it('[ADD-1] the real one', () => {\n  expect(add(2, 2)).toBe(4)\n})\n"),
      },
      { paths: ['test/'] },
    )
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  the real one', '    add(2, 2) toBe 4'])
    expect(text).not.toContain('runner case')
    expect(text).not.toContain('in markdown')
    expect(text).not.toContain('outside the test paths')
    expect(text).not.toContain('in node_modules')
  })

  it('[VIEW-2] reads the test paths from the settings', () => {
    const text = addView(
      {
        'spec/add.spec.ts': `import { expect, it } from 'vitest'\nimport { add } from '../src/add.js'\n\nit('[ADD-1] in spec', () => {\n  expect(add(3, 3)).toBe(6)\n})\n`,
        'test/add.test.ts': addTest("it('[ADD-1] in test', () => {\n  expect(add(1, 1)).toBe(2)\n})\n"),
      },
      { paths: ['spec/'] },
    )
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  in spec', '    add(3, 3) toBe 6'])
  })

  it('[VIEW-1] with no test file, is just the line saying so', () => {
    const text = addView({ 'test/run.mjs': "console.log('[ADD-1] a runner of its own')\n" })
    expect(text).toBe('What the tests check:\n\nNo Vitest or Jest tests to show.\n')
  })
})

const DICE_CRITERIA = `# Dice

## DICE-1: Any number of each standard die

Two d6 meet a target of 12 2.78% of the time.
`

describe('helpers in other files', () => {
  it('[VIEW-5] shows the example exactly as the criterion gives it', () => {
    const text = view(
      {
        'src/app.ts': `export function percentages(): string[] {\n  ${STUB}\n}\n\nexport async function fill(values: Record<string, number>): Promise<void> {\n  ${STUB}\n}\n`,
        'test/odds.ts': `import { expect, vi } from 'vitest'
import { percentages } from '../src/app.js'

export async function expectOdds(expected: string) {
  await vi.waitFor(() => expect(percentages()).toEqual([expected]))
}
`,
        'test/dice.test.ts': `import { it } from 'vitest'
import { fill } from '../src/app.js'
import { expectOdds } from './odds.js'

it('[DICE-1] counts d6 dice', async () => {
  await fill({ d6: 2 })
  await expectOdds('2.78%')
})
`,
      },
      { criteria: DICE_CRITERIA },
    )
    expect(text).toBe(
      [
        'What the tests check:',
        '',
        'DICE-1: Any number of each standard die',
        '  counts d6 dice',
        '    await fill({ d6: 2 })',
        "    await expectOdds('2.78%')",
        '',
        'Helpers the tests use:',
        '  expectOdds(expected) in test/odds.ts',
        '    percentages() toEqual [expected]',
        '',
        '',
      ].join('\n'),
    )
  })

  it('[VIEW-5] lists every helper reached through other helpers and files, by path, each with its own steps', () => {
    const text = addView({
      'test/checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'
import { checkOrder } from './order.js'

export function checkSum(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)
  checkOrder(a, b)
  expect(add(sum, 0)).toBe(sum)
}
`,
      'test/order.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkOrder(a: number, b: number) {
  expect(add(b, a)).toBe(add(a, b))
}
`,
      'test/add.test.ts': addTest(`import { checkSum } from './checks.js'

it('[ADD-1] imported', () => {
  expect(add(1, 1)).toBe(2)
  checkSum(4, 2, 6)
  expect(add(0, 0)).toBe(0)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  imported',
      '    add(1, 1) toBe 2',
      '    checkSum(4, 2, 6)',
      '    add(0, 0) toBe 0',
    ])
    expect(helpers(text)).toEqual([
      '  checkSum(a, b, sum) in test/checks.ts',
      '    add(a, b) toBe sum',
      '    checkOrder(a, b)',
      '    add(sum, 0) toBe sum',
      '',
      '  checkOrder(a, b) in test/order.ts',
      '    add(b, a) toBe add(a, b)',
    ])
  })

  it("[VIEW-5] shows the call with the test's consts as what they're set to", () => {
    const text = addView({
      'test/checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkSum(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)
}
`,
      'test/add.test.ts': addTest(`import { checkSum } from './checks.js'

it('[ADD-1] with names', () => {
  const big = 40
  checkSum(big,
    2, 42)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  with names', '    checkSum(40, 2, 42)'])
    expect(helpers(text)).toEqual(['  checkSum(a, b, sum) in test/checks.ts', '    add(a, b) toBe sum'])
  })

  it('[VIEW-5] names methods after their object or class, and follows helpers called from a callback in the test', () => {
    const text = addView({
      'test/checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export const odds = {
  same(n: number) {
    expect(add(n, 0)).toBe(n)
  },
}

export class Checker {
  swap(a: number, b: number) {
    expect(add(a, b)).toBe(add(b, a))
  }
}
`,
      'test/add.test.ts': addTest(`import { Checker, odds } from './checks.js'

it('[ADD-1] by methods', () => {
  odds.same(5)
  ;[1].forEach((n) => new Checker().swap(n, 2))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  by methods',
      '    odds.same(5)',
      '    new Checker().swap(1, 2)',
    ])
    expect(helpers(text)).toEqual([
      '  odds.same(n) in test/checks.ts',
      '    add(n, 0) toBe n',
      '',
      '  Checker.swap(a, b) in test/checks.ts',
      '    add(a, b) toBe add(b, a)',
    ])
  })

  it('[VIEW-5] lists no helper that reaches no assertion, and lists a helper that calls itself once', () => {
    const text = addView({
      'test/checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function prepare(n: number): number {
  return n + 1
}

export function down(n: number): void {
  expect(add(n, n)).toBe(2 * n)
  if (n > 0) down(n - 1)
}
`,
      'test/add.test.ts': addTest(`import { down, prepare } from './checks.js'

it('[ADD-1] recursive', () => {
  prepare(1)
  down(3)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  recursive', '    prepare(1)', '    down(3)'])
    expect(helpers(text)).toEqual(['  down(n) in test/checks.ts', '    add(n, n) toBe 2 * n', '    if (n > 0)', '      down(n - 1)'])
  })

  it('[VIEW-5] flags a weak assertion in a helper where the helper is listed, and does not flag a test whose only assertions are there', () => {
    const text = addView({
      'test/checks.ts': `import { expect } from 'vitest'

export function loosely(n: number) {
  expect(n).toBeTruthy()
}
`,
      'test/add.test.ts': addTest(`import { loosely } from './checks.js'

it('[ADD-1] loose', () => {
  loosely(add(1, 1))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  loose', '    loosely(add(1, 1))'])
    expect(helpers(text)).toEqual(['  loosely(n) in test/checks.ts', '    ⚠ n toBeTruthy (checks almost nothing)'])
  })

  it('[VIEW-5] does not follow functions in node_modules', () => {
    const text = addView({
      'node_modules/check-lib/package.json': JSON.stringify({ name: 'check-lib', type: 'module', types: './index.ts', main: './index.ts' }),
      'node_modules/check-lib/index.ts': `import { expect } from 'vitest'

export function checkIt(n: number) {
  expect(n).toBe(n)
}
`,
      'test/add.test.ts': addTest(`import { checkIt } from 'check-lib'

it('[ADD-1] by a package', () => {
  checkIt(add(1, 1))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  ⚠ by a package (no assertion)', '    checkIt(add(1, 1))'])
    expect(helpers(text)).toBeNull()
  })
})

describe('names shown as what they stand for', () => {
  const CHECKS = `import { expect } from 'vitest'
import { add } from '../src/add.js'
`

  it('[VIEW-7] shows the example exactly as the criterion gives it', () => {
    const text = addView({
      'test/page.ts': `export function open() {
  let total = 0
  return {
    enter(a: number, b: number) {
      total = a + b
    },
    total: () => total,
  }
}
`,
      'test/add.test.ts': addTest(`import { open } from './page.js'

it('[ADD-1] adds small numbers', () => {
  const page = open()
  for (const [a, b] of [[1, 2], [3, 4]]) {
    const sum = a + b
    page.enter(a, b)
    expect(page.total()).toBe(sum)
  }
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  adds small numbers',
      '    const page = open()',
      '    page.enter(1, 2)',
      '    page.total() toBe 1 + 2',
      '    page.enter(3, 4)',
      '    page.total() toBe 3 + 4',
    ])
  })

  it('[VIEW-7] keeps the name of a const set to an awaited call or a new object, so each use does not read as a new call', () => {
    const text = addView({
      'test/page.ts': `export class Counter {
  n = 0
  bump() {
    this.n++
  }
}

export async function open(path: string) {
  return { path, shown: () => [path] }
}
`,
      'test/add.test.ts': addTest(`import { Counter, open } from './page.js'

it('[ADD-1] one page', async () => {
  const page = await open('/projects')
  const counter = new Counter()
  counter.bump()
  expect(page.shown()).toEqual(['/projects'])
  expect(page.path).toBe('/projects')
  expect(counter.n).toBe(1)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  one page',
      "    const page = await open('/projects')",
      '    const counter = new Counter()',
      '    counter.bump()',
      "    page.shown() toEqual ['/projects']",
      "    page.path toBe '/projects'",
      '    counter.n toBe 1',
    ])
    expect(text).not.toContain("(await open('/projects'))")
  })

  it('[VIEW-7] shows a helper with its parameters as names, and its own consts set to written values as those values', () => {
    const text = addView({
      'test/checks.ts': `${CHECKS}
export function outer(n: number) {
  const a = n + 1
  inner(a)
}

function inner(a: number) {
  expect(add(a, 0)).toBe(a)
}
`,
      'test/add.test.ts': addTest(`import { outer } from './checks.js'

it('[ADD-1] nested', () => {
  const n = 4
  outer(n)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  nested', '    outer(4)'])
    expect(helpers(text)).toEqual([
      '  outer(n) in test/checks.ts',
      '    inner(n + 1)',
      '',
      '  inner(a) in test/checks.ts',
      '    add(a, 0) toBe a',
    ])
  })

  it('[VIEW-7] takes apart a list or object written out, as a const or a parameter', () => {
    const text = addView({
      'test/checks.ts': `${CHECKS}
export function check({ a, b }: { a: number; b: number }, [sum]: number[]) {
  expect(add(a, b)).toBe(sum)
}
`,
      'test/add.test.ts': addTest(`import { check } from './checks.js'

it('[ADD-1] parts', () => {
  const [x, y] = [5, 6]
  expect(add(x, y)).toBe(11)
  check({ a: 1, b: 2 }, [3])
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  parts', '    add(5, 6) toBe 11', '    check({ a: 1, b: 2 }, [3])'])
    expect(helpers(text)).toEqual(['  check({ a, b }, [sum]) in test/checks.ts', '    add(a, b) toBe sum'])
  })

  it('[VIEW-7] shows a property or element of an object or list written out as its value', () => {
    const text = addView({
      'test/checks.ts': `${CHECKS}
type Row = { a: number; b: number; sum: number }

export function checkRows(rows: Row[]) {
  for (const row of rows) {
    expect(add(row.a, row.b)).toBe(row.sum)
  }
}
`,
      'test/add.test.ts': addTest(`import { checkRows } from './checks.js'

it('[ADD-1] rows', () => {
  const pair = [7, 8]
  expect(add(pair[0], pair[1])).toBe(15)
  checkRows([{ a: 1, b: 2, sum: 3 }])
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  rows', '    add(7, 8) toBe 15', '    checkRows([{ a: 1, b: 2, sum: 3 }])'])
    expect(helpers(text)).toEqual(['  checkRows(rows) in test/checks.ts', '    for (const row of rows)', '      add(row.a, row.b) toBe row.sum'])
  })

  it('[VIEW-7] repeats a loop over a list written out, and shows any other loop once, with its first line and its names', () => {
    const text = addView({
      'test/checks.ts': `${CHECKS}
export function checkAll(pairs: number[][]) {
  pairs.forEach(([a, b]) => expect(add(a, b)).toBe(add(b, a)))
}
`,
      'test/add.test.ts': addTest(`import { checkAll } from './checks.js'

function numbers(): number[] {
  return [1, 2]
}

it('[ADD-1] loops', () => {
  const pairs = [[1, 2], [3, 4]]
  checkAll(pairs)
  for (const n of numbers()) {
    expect(add(n, 0)).toBe(n)
  }
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  loops',
      '    checkAll([[1, 2], [3, 4]])',
      '    for (const n of numbers())',
      '      add(n, 0) toBe n',
    ])
    expect(helpers(text)).toEqual(['  checkAll(pairs) in test/checks.ts', '    add(a, b) toBe add(b, a)'])
  })

  it('[VIEW-7] keeps the name of a value only known when the tests run, and puts what would read differently in parentheses', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1] written', () => {
  const a = 2
  const b = a + 1
  const sum = add(a, b)
  expect(sum).toBe(5)
  expect(b * 2).toBe(6)
  expect(-b).toBe(-3)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  written',
      '    const sum = add(2, 2 + 1)',
      '    sum toBe 5',
      '    (2 + 1) * 2 toBe 6',
      '    -(2 + 1) toBe -3',
    ])
  })

  it('[VIEW-7] keeps a name whose value would run past 80 characters, one declared with let or outside the test, and a table parameter', () => {
    const long = 'x'.repeat(79)
    const text = addView({
      'test/checks.ts': `${CHECKS}
export function checkOne(n: number) {
  expect(add(n, 0)).toBe(n)
}
`,
      'test/add.test.ts': addTest(`import { checkOne } from './checks.js'

const outside = 7

it('[ADD-1] kept', () => {
  const short = '${'y'.repeat(78)}'
  const long = '${long}'
  let changing = 1
  expect(find(short)).toBe(short)
  expect(find(long)).toBe(long)
  expect(add(changing, outside)).toBe(8)
})

it.each([[1], [2]])('[ADD-1] table %i', (n) => {
  checkOne(n)
})
`),
    })
    const y = `'${'y'.repeat(78)}'`
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  kept',
      `    const long = '${long}'`,
      '    let changing = 1',
      `    find(${y}) toBe ${y}`,
      '    find(long) toBe long',
      '    add(changing, outside) toBe 8',
      '  table %i',
      '    case [1]',
      '    case [2]',
      '    checkOne(n)',
    ])
    expect(helpers(text)).toEqual(['  checkOne(n) in test/checks.ts', '    add(n, 0) toBe n'])
  })
})

describe('tests with a table', () => {
  it('[VIEW-3] shows an it.each test once, with a case line per element before its assertions', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it.each([[1, 2, 3], [2, 2, 4]])('[ADD-1] adds %i and %i', (a, b, sum) => {
  expect(add(a, b)).toBe(sum)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  adds %i and %i', '    case [1, 2, 3]', '    case [2, 2, 4]', '    add(a, b) toBe sum'])
  })

  it('[VIEW-3] shows every case of a long table', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it.each([[1, 1, 2], [2, 2, 4], [3, 3, 6], [4, 4, 8], [5, 5, 10], [6, 6, 12]])('[ADD-1] doubles %i', (a, b, sum) => {
  expect(add(a, b)).toBe(sum)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  doubles %i',
      '    case [1, 1, 2]',
      '    case [2, 2, 4]',
      '    case [3, 3, 6]',
      '    case [4, 4, 8]',
      '    case [5, 5, 10]',
      '    case [6, 6, 12]',
      '    add(a, b) toBe sum',
    ])
  })

  it('[VIEW-3] shows a test.each table of objects written over several lines, one case per element', () => {
    const text = addView({
      'test/add.test.ts': addTest(`describe('[ADD-1] tables', () => {
  test.each([
    { a: 1,
      b: 2, sum: 3 },
    { a: -1, b: -2, sum: -3 },
    { a: 0, b: 0, sum: 0 },
  ])('adds $a and $b', ({ a, b, sum }) => {
    expect(add(a, b)).toBe(sum)
  })
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  tables > adds $a and $b',
      '    case { a: 1, b: 2, sum: 3 }',
      '    case { a: -1, b: -2, sum: -3 }',
      '    case { a: 0, b: 0, sum: 0 }',
      '    add(a, b) toBe sum',
    ])
  })
})

describe('flags', () => {
  it('[FLAG-1] flags a criterion no test names, with nothing else in its block', () => {
    const text = addView({
      'test/run.mjs': "console.log('[ADD-2] named only by a runner of its own')\n",
      'test/add.test.ts': addTest("it('[ADD-1] adds', () => {\n  expect(add(1, 2)).toBe(3)\n})\n"),
    })
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  ⚠ No test names this criterion.'])
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  adds', '    add(1, 2) toBe 3'])
  })

  it('[FLAG-1] counts no skipped or to-do test, and no tag outside a test name, as naming a criterion', () => {
    const text = addView({
      'test/add.test.ts': addTest(`// [ADD-2] is covered by the skipped tests below
it('[ADD-1] adds', () => {
  expect(add(1, 2)).toBe(3)
})

it.skip('[ADD-2] adds later, skipped', async () => {
  await expect(addLater(1, 2)).resolves.toBe(3)
})

test.todo('[ADD-2] adds later, to do')

describe.skip('[ADD-2] skipped group', () => {
  it('adds later in a group', async () => {
    await expect(addLater(2, 2)).resolves.toBe(4)
  })
})

it('[ADD-1] mentions ADD-2', () => {
  const note = '[ADD-2]'
  expect(add(0, 0)).toBe(0)
  expect(note).toBe('[ADD-2]')
})
`),
    })
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  ⚠ No test names this criterion.'])
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  adds',
      '    add(1, 2) toBe 3',
      '  mentions ADD-2',
      '    add(0, 0) toBe 0',
      "    '[ADD-2]' toBe '[ADD-2]'",
    ])
    expect(text).not.toContain('skipped')
    expect(text).not.toContain('to do')
  })

  const weak: [string, string][] = [
    ['expect(add(1, 2)).toBeDefined()', 'add(1, 2) toBeDefined'],
    ['expect(add(1, 2)).not.toBeDefined()', 'add(1, 2) not toBeDefined'],
    ['expect(add(1, 2)).toBeTruthy()', 'add(1, 2) toBeTruthy'],
    ['expect(add(1, 2)).not.toBeTruthy()', 'add(1, 2) not toBeTruthy'],
    ['expect(add(1, 2)).toBeFalsy()', 'add(1, 2) toBeFalsy'],
    ['expect(add(1, 2)).not.toBeFalsy()', 'add(1, 2) not toBeFalsy'],
    ['expect(add(1, 2)).not.toBeUndefined()', 'add(1, 2) not toBeUndefined'],
    ['expect(add(1, 2)).not.toBeNull()', 'add(1, 2) not toBeNull'],
    ['expect(() => add(1, 2)).not.toThrow()', '() => add(1, 2) not toThrow'],
    ["expect(() => add(1, 2)).not.toThrow('bad')", "() => add(1, 2) not toThrow 'bad'"],
    ['expect(() => add(1, 2)).not.toThrowError(/bad/)', '() => add(1, 2) not toThrowError /bad/'],
    ['expect(() => add(1, 2)).toThrow()', '() => add(1, 2) toThrow'],
    ['expect(() => add(1, 2)).toThrowError()', '() => add(1, 2) toThrowError'],
    ['expect(add(1, 2)).toMatchSnapshot()', 'add(1, 2) toMatchSnapshot'],
    ["expect(add(1, 2)).toMatchSnapshot('sum')", "add(1, 2) toMatchSnapshot 'sum'"],
    ["expect(String(add(1, 2))).toMatchFileSnapshot('./sum.txt')", "String(add(1, 2)) toMatchFileSnapshot './sum.txt'"],
    ['expect(add(1, 2)).toMatchInlineSnapshot()', 'add(1, 2) toMatchInlineSnapshot'],
    ['await expect(addLater(1, 2)).resolves.toBeDefined()', 'addLater(1, 2) resolves toBeDefined'],
    ['await expect(addLater(1, 2)).resolves.not.toBeNull()', 'addLater(1, 2) resolves not toBeNull'],
    ['await expect(addLater(1, 2)).rejects.toThrow()', 'addLater(1, 2) rejects toThrow'],
  ]

  it.each(weak)('[FLAG-2] flags %s as checking almost nothing', (assertion, shown) => {
    const text = addView({ 'test/add.test.ts': addTest(`it('[ADD-1] weak', async () => {\n  ${assertion}\n})\n`) })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  weak', `    ⚠ ${shown} (checks almost nothing)`])
  })

  const strong: [string, string][] = [
    ['expect(add(1, 2)).toBe(3)', 'add(1, 2) toBe 3'],
    ['expect(add(1, 2)).toEqual(3)', 'add(1, 2) toEqual 3'],
    ["expect(find('a')).toBeUndefined()", "find('a') toBeUndefined"],
    ["expect(find('a')).toBeNull()", "find('a') toBeNull"],
    ["expect(() => add(1, 2)).toThrow('not a number')", "() => add(1, 2) toThrow 'not a number'"],
    ['expect(() => add(1, 2)).toThrowError(/not a number/)', '() => add(1, 2) toThrowError /not a number/'],
    ["expect(add(1, 2)).toMatchInlineSnapshot('3')", "add(1, 2) toMatchInlineSnapshot '3'"],
    ['expect(add(1, 2)).toMatchInlineSnapshot(`3`)', 'add(1, 2) toMatchInlineSnapshot `3`'],
    ["await expect(addLater('x', 2)).rejects.toThrow('not a number')", "addLater('x', 2) rejects toThrow 'not a number'"],
    ['expect(add(1, 2)).not.toBe(4)', 'add(1, 2) not toBe 4'],
    ['expect(add(1, 2)).toBeGreaterThan(2)', 'add(1, 2) toBeGreaterThan 2'],
  ]

  it.each(strong)('[FLAG-2] does not flag %s', (assertion, shown) => {
    const text = addView({ 'test/add.test.ts': addTest(`it('[ADD-1] strong', async () => {\n  ${assertion}\n})\n`) })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  strong', `    ${shown}`])
  })

  it('[FLAG-2] flags only the weak assertions of a test, and flags a weak one made in a helper', () => {
    const text = addView({
      'test/add.test.ts': addTest(`function loosely(n: number) {
  expect(n).toBeTruthy()
}

it('[ADD-1] mixed', () => {
  expect(add(1, 2)).toBe(3)
  expect(add(2, 2)).toBeDefined()
  loosely(add(3, 3))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  mixed',
      '    add(1, 2) toBe 3',
      '    ⚠ add(2, 2) toBeDefined (checks almost nothing)',
      '    loosely(add(3, 3))',
    ])
    expect(helpers(text)).toEqual(['  loosely(n) in test/add.test.ts', '    ⚠ n toBeTruthy (checks almost nothing)'])
  })

  it('[FLAG-2] flags a test with no assertion, counting expect.assertions and an expect with no matcher as none', () => {
    const text = addView({
      'test/add.test.ts': addTest(`it('[ADD-1] calls only', () => {
  add(1, 2)
})

it('[ADD-1] counts only', () => {
  expect.assertions(1)
  add(1, 2)
})

it('[ADD-1] no matcher', () => {
  expect(add(1, 2))
})

function helperWithout(n: number) {
  return n + 1
}

it('[ADD-1] helper without', () => {
  helperWithout(add(1, 2))
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  ⚠ calls only (no assertion)',
      '    add(1, 2)',
      '  ⚠ counts only (no assertion)',
      '    expect.assertions(1)',
      '    add(1, 2)',
      '  ⚠ no matcher (no assertion)',
      '    expect(add(1, 2))',
      '  ⚠ helper without (no assertion)',
      '    helperWithout(add(1, 2))',
    ])
    expect(helpers(text)).toBeNull()
  })

  it('[FLAG-2] does not flag a test whose assertions are in a helper it calls', () => {
    const text = addView({
      'test/add.test.ts': addTest(`function check(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)
}

it('[ADD-1] by helper', () => {
  check(1, 1, 2)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  by helper', '    check(1, 1, 2)'])
    expect(helpers(text)).toEqual(['  check(a, b, sum) in test/add.test.ts', '    add(a, b) toBe sum'])
  })
})

describe('results no test checks', () => {
  it('[FLAG-3] lists the unchecked properties of a function result, in declared order, leaving out methods and functions', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] names', () => {
  expect(parse('a: 1').name).toBe('a')
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ parse(): total, warnings'])
    expect(text.endsWith('Results no test checks:\n  ⚠ parse(): total, warnings\n\n')).toBe(true)
    expect(block(text, 'P-1')).toEqual(['P-1: Parsing a line', '  names', "    parse('a: 1').name toBe 'a'"])
  })

  it.each(['toEqual', 'toStrictEqual', 'toBe'])('[FLAG-3] counts every property checked by %s on the whole result', (matcher) => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] whole', () => {
  expect(parse('a: 1')).${matcher}({ name: 'a', total: 1, warnings: [] })
})
`),
    })
    expect(results(text)).toBeNull()
    expect(text).not.toContain('⚠')
  })

  it('[FLAG-3] counts every property checked by toEqual or toStrictEqual on a const set to the result', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] whole through names', async () => {
  const r = parse('a: 1')
  expect(r).toEqual({ name: 'a', total: 1, warnings: [] })
  const loaded = await load('x')
  expect(loaded).toStrictEqual({ name: 'x', total: 0, warnings: [] })
})
`),
    })
    expect(results(text)).toBeNull()
  })

  it('[FLAG-3] looks at results of arrow functions and of methods declared in the project', () => {
    const text = view(
      {
        'src/shapes.ts': `export interface Shape {
  width: number
  height: number
  label: string
}

export const measure = (text: string): Shape => {
  ${STUB}
}

export class Reader {
  read(text: string): Shape {
    ${STUB}
  }
}

export const tools = {
  scan(text: string): Shape {
    ${STUB}
  },
}
`,
        'test/shapes.test.ts': `import { expect, it } from 'vitest'
import { Reader, measure, tools } from '../src/shapes.js'

it('[P-1] shapes', () => {
  expect(measure('a').width).toBe(1)
  const reader = new Reader()
  expect(reader.read('a').height).toBe(2)
  expect(tools.scan('a').label).toBe('a')
})
`,
      },
      { criteria: PARSE_CRITERIA },
    )
    expect(results(text)).toEqual(['  ⚠ measure(): height, label', '  ⚠ read(): width, label', '  ⚠ scan(): width, height'])
  })

  it('[FLAG-3] counts the keys of toMatchObject and the property of toHaveProperty', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] partly', () => {
  expect(parse('a: 1')).toMatchObject({ name: 'a' })
  expect(parse('b: 2')).toHaveProperty('warnings', [])
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ parse(): total'])
  })

  it('[FLAG-3] counts a property reached through a const, deeper properties and destructuring', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] through names', () => {
  const r = parse('a: 1')
  expect(r.name.length).toBe(1)
  const { warnings } = parse('b: 2')
  expect(warnings).toEqual([])
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ parse(): total'])
  })

  it('[FLAG-3] looks at the awaited result of an async function', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] loads', async () => {
  const r = await load('x')
  expect(r.total).toBe(1)
  expect((await load('y')).name).toBe('y')
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ load(): warnings'])
  })

  it('[FLAG-3] counts every property checked by resolves.toEqual on the whole result', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] loads whole', async () => {
  await expect(load('x')).resolves.toEqual({ name: 'x', total: 0, warnings: [] })
})
`),
    })
    expect(results(text)).toBeNull()
  })

  it.each(['toBeDefined()', 'toBeTruthy()', 'toMatchSnapshot()', 'not.toBeNull()', "toHaveProperty('name')"])(
    '[FLAG-3] counts no property checked by %s on the whole result, beyond any it names',
    (matcher) => {
      const text = parseView({
        'test/parse.test.ts': parseTest(`it('[P-1] loosely', () => {
  expect(parse('a: 1')).${matcher}
})
`),
      })
      expect(results(text)).toEqual([matcher.startsWith('toHaveProperty') ? '  ⚠ parse(): total, warnings' : '  ⚠ parse(): name, total, warnings'])
    },
  )

  it('[FLAG-3] puts together what every test in every file checks', () => {
    const text = parseView({
      'test/a.test.ts': parseTest("it('[P-1] a', () => {\n  expect(parse('a').name).toBe('a')\n})\n"),
      'test/b.test.ts': parseTest("it('[P-1] b', () => {\n  expect(parse('b').total).toBe(0)\n})\n"),
    })
    expect(results(text)).toEqual(['  ⚠ parse(): warnings'])
  })

  it('[FLAG-3] lists each function in order of its name', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] sizes first', async () => {
  expect(size('x').width).toBe(1)
  expect(parse('a').name).toBe('a')
  expect((await load('y')).total).toBe(2)
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ load(): name, warnings', '  ⚠ parse(): total, warnings', '  ⚠ size(): height'])
  })

  it('[FLAG-3] lists nothing for results with no properties declared in the project', () => {
    const text = parseView({
      'node_modules/shapes/package.json': JSON.stringify({ name: 'shapes', version: '1.0.0', types: 'index.d.ts', main: 'index.js' }),
      'node_modules/shapes/index.d.ts': 'export declare function box(): { w: number; h: number }\n',
      'node_modules/shapes/index.js': 'exports.box = () => ({ w: 1, h: 1 })\n',
      'test/parse.test.ts': `import { expect, it } from 'vitest'
import { box } from 'shapes'
import { count, names } from '../src/parse.js'

it('[P-1] other results', () => {
  expect(count('a')).toBe(1)
  expect(names('a')).toEqual(['a'])
  expect(JSON.parse('{"a": 1}')).toBeDefined()
  expect(new URL('https://example.test/').host).toBe('example.test')
  expect(Object.entries({ a: 1 })).toHaveLength(1)
  expect(box()).toBeDefined()
})
`,
    })
    expect(block(text, 'P-1')).toContain('  other results')
    expect(results(text)).toBeNull()
  })

  it('[FLAG-3] lists nothing for a call whose result no assertion checks', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`it('[P-1] calls without checking', () => {
  const r = parse('a: 1')
  void r
  expect(count('a')).toBe(1)
})
`),
    })
    expect(results(text)).toBeNull()
  })

  it('[FLAG-3] uses the tsconfig.json nearest above the test file', () => {
    const text = view(
      {
        'app/tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'ESNext', moduleResolution: 'Bundler', paths: { '@lib/*': ['./lib/*'] } } }),
        'app/lib/parse.ts': PARSE_SRC,
        'app/test/parse.test.ts': `import { expect, it } from 'vitest'
import { parse } from '@lib/parse'

it('[P-1] through an alias', () => {
  expect(parse('a: 1').total).toBe(1)
})
`,
      },
      { criteria: PARSE_CRITERIA, paths: ['app/test/'] },
    )
    expect(results(text)).toEqual(['  ⚠ parse(): name, warnings'])
  })

  it('[FLAG-3] with no tsconfig.json, reads JavaScript too', () => {
    const text = view(
      {
        'src/total.js': `/**
 * @param {number[]} items
 * @returns {{ sum: number, count: number }}
 */
export function total(items) {
  ${STUB}
}
`,
        'test/total.test.js': `import { total } from '../src/total.js'

test('[P-1] sums', () => {
  expect(total([1, 2]).sum).toBe(3)
})
`,
      },
      { criteria: PARSE_CRITERIA },
    )
    expect(block(text, 'P-1')).toEqual(['P-1: Parsing a line', '  sums', '    total([1, 2]).sum toBe 3'])
    expect(results(text)).toEqual(['  ⚠ total(): count'])
  })
})

describe('the steps of a test', () => {
  it('[VIEW-8] shows every statement in order, as written, leaving out comments and semicolons, with loops and ifs over what they hold', () => {
    const text = addView({
      'test/page.ts': `export function open(path: string) {
  return {
    go: async (to: string) => {
      void to
    },
    shown: () => [path],
    ready: true,
  }
}
`,
      'test/add.test.ts': `import { expect, it, vi } from 'vitest'
import { add } from '../src/add.js'
import { open } from './page.js'

it('[ADD-1] goes back', async () => {
  const page = open('/projects')
  // go somewhere else first
  await page.go('/projects?tech=Vue');
  const link =
    page.shown()
  await vi.waitFor(() => expect(page.shown()).toEqual(['/projects']))
  if (page.ready) {
    await page.go('/projects')
  }
  const check = (n: number) => expect(add(n, 0)).toBe(n)
  check(1)
  expect(link).toEqual(['/projects']) // the same as before
})
`,
    })
    expect(block(text, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers',
      '  goes back',
      "    const page = open('/projects')",
      "    await page.go('/projects?tech=Vue')",
      '    const link = page.shown()',
      "    page.shown() toEqual ['/projects']",
      '    if (page.ready)',
      "      await page.go('/projects')",
      '    check(1)',
      "    link toEqual ['/projects']",
    ])
    expect(helpers(text)).toEqual(['  check(n) in test/add.test.ts', '    add(n, 0) toBe n'])
    expect(text).not.toContain('//')
  })
})

describe('setup outside the tests', () => {
  it('[VIEW-9] shows what each test file runs outside its tests, line by line, leaving out imports, types, helpers and the tests', () => {
    const text = addView({
      'test/add.test.ts': `import { beforeEach, describe, expect, it, vi } from 'vitest'
import { add } from '../src/add.js'

type Pair = [number, number]

vi.mock(import('../src/add.js'), async (importOriginal) => {
  const actual = await importOriginal()

  return { ...actual, extra: 1 }
})

const PAIRS: Pair[] = [[1, 2]]

function reset() {
  PAIRS.length = 1
}

describe('[ADD-1] adding', () => {
  beforeEach(() => reset())

  it('adds', () => {
    expect(add(1, 2)).toBe(3)
  })
})
`,
      'test/zero.test.ts': addTest("it('[ADD-2] zero', async () => {\n  await expect(addLater(0, 0)).resolves.toBe(0)\n})\n"),
      'test/skipped.test.ts': addTest("const SKIPPED = 1\n\nit.skip('[ADD-1] skipped', () => {\n  expect(add(SKIPPED, 0)).toBe(1)\n})\n"),
    })
    expect(setup(text)).toEqual([
      '  test/add.test.ts',
      "    vi.mock(import('../src/add.js'), async (importOriginal) => {",
      '      const actual = await importOriginal()',
      '      return { ...actual, extra: 1 }',
      '    })',
      '    const PAIRS: Pair[] = [[1, 2]]',
      '    beforeEach(() => reset())',
    ])
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  adding > adds', '    add(1, 2) toBe 3'])
  })

  it('[VIEW-9] comes after the criteria and before the helpers, which come before the results no test checks', () => {
    const text = parseView({
      'test/parse.test.ts': parseTest(`const INPUT = 'a: 1'

function named(text: string) {
  expect(parse(text).name).toBe('a')
}

it('[P-1] names', () => {
  named(INPUT)
})
`),
    })
    expect(text).toBe(
      [
        'What the tests check:',
        '',
        'P-1: Parsing a line',
        '  names',
        '    named(INPUT)',
        '',
        'Set up outside the tests:',
        '  test/parse.test.ts',
        "    const INPUT = 'a: 1'",
        '',
        'Helpers the tests use:',
        '  named(text) in test/parse.test.ts',
        "    parse(text).name toBe 'a'",
        '',
        'Results no test checks:',
        '  ⚠ parse(): total, warnings',
        '',
        '',
      ].join('\n'),
    )
  })
})

describe('helpers shown once', () => {
  it('[VIEW-5] lists a helper once however many tests call it, by the path of its file, then where it is declared', () => {
    const text = addView({
      'test/b-checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkTwice(a: number) {
  expect(add(a, a)).toBe(2 * a)
}

export function checkSum(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)
}
`,
      'test/a-checks.ts': `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkZero(n: number) {
  expect(add(n, 0)).toBe(n)
}
`,
      'test/add.test.ts': addTest(`import { checkZero } from './a-checks.js'
import { checkSum, checkTwice } from './b-checks.js'

it('[ADD-1] first', () => {
  checkSum(1, 2, 3)
  checkZero(0)
})

it('[ADD-1] second', () => {
  checkSum(2, 2, 4)
  checkSum(3, 3, 6)
})

it('[ADD-2] third', () => {
  checkSum(5, 5, 10)
  checkTwice(2)
})
`),
    })
    expect(block(text, 'ADD-1')).toEqual(['ADD-1: Adding two numbers', '  first', '    checkSum(1, 2, 3)', '    checkZero(0)', '  second', '    checkSum(2, 2, 4)', '    checkSum(3, 3, 6)'])
    expect(block(text, 'ADD-2')).toEqual(['ADD-2: Adding later', '  third', '    checkSum(5, 5, 10)', '    checkTwice(2)'])
    expect(helpers(text)).toEqual([
      '  checkZero(n) in test/a-checks.ts',
      '    add(n, 0) toBe n',
      '',
      '  checkTwice(a) in test/b-checks.ts',
      '    add(a, a) toBe 2 * a',
      '',
      '  checkSum(a, b, sum) in test/b-checks.ts',
      '    add(a, b) toBe sum',
    ])
  })
})

describe('results of the tests’ own helpers', () => {
  it('[FLAG-3] does not flag the results of functions declared in the test paths', () => {
    const text = parseView({
      'test/fixtures.ts': `export function sample() {
  return { text: 'a: 1', wrapper: { unmount: () => {} } }
}
`,
      'test/parse.test.ts': parseTest(`import { sample } from './fixtures.js'

it('[P-1] names', () => {
  const made = sample()
  expect(parse(made.text).name).toBe('a')
  expect(sample().text).toBe('a: 1')
  made.wrapper.unmount()
})
`),
    })
    expect(results(text)).toEqual(['  ⚠ parse(): total, warnings'])
  })
})
