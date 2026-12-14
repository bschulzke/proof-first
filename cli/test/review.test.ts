// "proof-first review": what the tests check, for the criteria that changed
// in the working tree since the last commit. No model and no test runs.
// Written from REVIEW-1 and VIEW-4 in proof/criteria/view.md.

import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { CONFIG, STUB, createFixture, settings } from './helpers/fixture.js'
import { filesIn, loopProject, tempDir } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) })
  return { code, stdout: out.join(''), stderr: err.join('') }
}

/** A criteria file with these criteria, each as [id, title, text]. */
const criteria = (...list: [string, string, string][]) =>
  `# Adding\n\n${list.map(([id, title, text]) => `## ${id}: ${title}\n\n${text}\n`).join('\n')}`

/** A Vitest file for add, with these tests. */
const tests = (body: string) => `import { expect, it } from 'vitest'
import { add } from '../src/add.js'

${body}`

/** A test named name, asserting add(a, b) is sum. */
const test = (name: string, a: number, b: number, sum: number) => `it('${name}', () => {\n  expect(add(${a}, ${b})).toBe(${sum})\n})\n`

const A1: [string, string, string] = ['ADD-1', 'Adding two numbers', '2 plus 3 is 5.']
const A2: [string, string, string] = ['ADD-2', 'Adding negatives', '-2 plus -3 is -5.']
const A3: [string, string, string] = ['ADD-3', 'Adding zero', '0 plus 4 is 4.']

/** A project with three criteria and a test for each, committed. */
function committed(): Project {
  return loopProject({
    files: {
      'src/add.js': STUB,
      'proof/criteria/add.md': criteria(A1, A2, A3),
      'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-2] adds negatives', -2, -3, -5) + test('[ADD-3] adds zero', 0, 4, 4)),
    },
  })
}

/** The lines of a criterion's block: its heading, then every line up to the empty line that ends it. */
function block(text: string, id: string): string[] {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => l.startsWith(`${id}: `))
  if (start === -1) return []
  const end = lines.indexOf('', start)
  return lines.slice(start, end === -1 ? undefined : end)
}

/** The lines of the "Helpers the tests use:" section, up to the next heading or the end, without the empty lines that end it, or null when there's none. */
function helpers(text: string): string[] | null {
  const lines = text.split('\n')
  const start = lines.indexOf('Helpers the tests use:')
  if (start === -1) return null
  const rest = lines.slice(start + 1)
  const next = rest.findIndex((l) => l !== '' && !l.startsWith(' '))
  const body = next === -1 ? rest : rest.slice(0, next)
  while (body.length > 0 && body[body.length - 1] === '') body.pop()
  return body
}

/** The IDs of the criteria the view shows, in order. */
const shown = (text: string) => [...text.matchAll(/^([A-Z][A-Z0-9]*-[0-9]+): /gm)].map((m) => m[1])

describe('proof-first review', () => {
  it('[VIEW-4] shows only criteria that are new, whose text changed, or whose tests changed, in the order of the criteria files', async () => {
    const p = committed()
    p.write({
      'proof/criteria/add.md': criteria(A1, [A2[0], A2[1], '-2 plus -3 is -5, and -1 plus -1 is -2.'], A3, ['ADD-4', 'Adding three', '1 plus 1 plus 1 is 3.']),
      'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-2] adds negatives', -2, -3, -5) + test('[ADD-3] adds zero', 4, 0, 4) + test('[ADD-4] adds three', 1, 2, 3)),
    })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(0)
    expect(shown(ran.stdout)).toEqual(['ADD-2', 'ADD-3', 'ADD-4'])
  })

  it('[VIEW-4] counts a change to a criterion title as a change', async () => {
    const p = committed()
    p.write({ 'proof/criteria/add.md': criteria(A1, [A2[0], 'Adding two negatives', A2[2]], A3) })
    const ran = await cli(p.dir, 'review')
    expect(shown(ran.stdout)).toEqual(['ADD-2'])
  })

  it('[VIEW-4] lists every test that names a criterion shown, changed or not', async () => {
    const p = loopProject({
      files: {
        'src/add.js': STUB,
        'proof/criteria/add.md': criteria(A1),
        'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-1] adds again', 1, 1, 2)),
      },
    })
    p.write({ 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-1] adds again', 1, 2, 3)) })
    const ran = await cli(p.dir, 'review')
    expect(block(ran.stdout, 'ADD-1')).toEqual(['ADD-1: Adding two numbers (changed)', '  adds', '    add(2, 3) toBe 5', '  ~ adds again', '    - add(1, 1) toBe 2', '    + add(1, 2) toBe 3'])
  })

  it('[VIEW-4] shows a criterion when a test that named it is removed, or names another criterion instead', async () => {
    const p = committed()
    p.write({ 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-3] adds negatives', -2, -3, -5)) })
    const ran = await cli(p.dir, 'review')
    // ADD-2 lost its test, and ADD-3 lost one and gained one.
    expect(shown(ran.stdout)).toEqual(['ADD-2', 'ADD-3'])
    expect(block(ran.stdout, 'ADD-2')).toEqual(['ADD-2: Adding negatives (changed)', '  ⚠ No test names this criterion.', '  - adds negatives (removed)'])
    expect(block(ran.stdout, 'ADD-3')).toEqual(['ADD-3: Adding zero (changed)', '  + adds negatives', '    add(-2, -3) toBe -5', '  - adds zero (removed)'])
  })

  it('[VIEW-4] counts a test moved to another file as changed', async () => {
    const p = committed()
    p.write({ 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-2] adds negatives', -2, -3, -5)), 'test/zero.test.ts': tests(test('[ADD-3] adds zero', 0, 4, 4)) })
    const ran = await cli(p.dir, 'review')
    expect(shown(ran.stdout)).toEqual(['ADD-3'])
  })

  it('[VIEW-4] counts a change to a helper in the test paths, but not to code outside them', async () => {
    const helper = (extra: string) => `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkSum(a: number, b: number, sum: number) {
  expect(add(a, b)).toBe(sum)${extra}
}
`
    const p = loopProject({
      files: {
        'src/add.js': STUB,
        'proof/criteria/add.md': criteria(A1, A2),
        'test/checks.ts': helper(''),
        'test/add.test.ts': tests(`import { checkSum } from './checks.js'\n\nit('[ADD-1] adds', () => {\n  checkSum(2, 3, 5)\n})\n\n` + test('[ADD-2] adds negatives', -2, -3, -5)),
      },
    })
    p.write({ 'test/checks.ts': helper('\n  expect(add(b, a)).toBe(sum)'), 'src/add.js': 'export function add(a, b) {\n  return a + b\n}\n' })
    const ran = await cli(p.dir, 'review')
    expect(shown(ran.stdout)).toEqual(['ADD-1'])
  })

  it('[VIEW-4] ignores whitespace that changes nothing but layout', async () => {
    const p = committed()
    p.write({ 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-2] adds negatives', -2, -3, -5) + "it('[ADD-3] adds zero', () => {\n    expect(add(0,  4)).toBe(4)\n})\n") })
    const ran = await cli(p.dir, 'review')
    expect(ran.stdout).toBe('What the tests check:\n\nNo criteria or tests changed since the last commit.\n')
  })

  it('[VIEW-4] says so when nothing changed, even with other files changed', async () => {
    const p = committed()
    p.write({ 'src/add.js': 'export function add(a, b) {\n  return a + b\n}\n', 'README.md': '# Adding, changed\n' })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toBe('What the tests check:\n\nNo criteria or tests changed since the last commit.\n')
  })

  it('[VIEW-4] shows everything with no commit at HEAD', async () => {
    const p = createFixture()
    p.write({
      [CONFIG]: JSON.stringify(settings(), null, 2) + '\n',
      'src/add.js': STUB,
      'proof/criteria/add.md': criteria(A1, A2),
      'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5)),
    })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(0)
    expect(shown(ran.stdout)).toEqual(['ADD-1', 'ADD-2'])
    p.cleanup()
  })

  it("[VIEW-4] counts files git doesn't track yet, but not ones it ignores", async () => {
    const p = committed()
    p.write({
      '.gitignore': 'test/local.test.ts\n',
      'test/more.test.ts': tests(test('[ADD-1] adds more', 3, 3, 6)),
      'test/local.test.ts': tests(test('[ADD-2] ignored Q7Z', 9, 9, 18)),
    })
    const ran = await cli(p.dir, 'review')
    expect(shown(ran.stdout)).toEqual(['ADD-1'])
    expect(ran.stdout).not.toContain('Q7Z')
  })

  it('[VIEW-4] lists unchecked results only for functions a test shown checks', async () => {
    const src = `export function parse(text: string): { name: string; total: number } {\n  throw new Error('proof-first: not implemented')\n}\n\nexport function size(text: string): { width: number; height: number } {\n  throw new Error('proof-first: not implemented')\n}\n`
    const file = (extra: string) => `import { expect, it } from 'vitest'
import { parse, size } from '../src/shapes.js'

it('[ADD-1] names', () => {
  expect(parse('a').name).toBe('a')
})
${extra}`
    const p = loopProject({ files: { 'src/shapes.ts': src, 'proof/criteria/add.md': criteria(A1, A2), 'test/shapes.test.ts': file('') } })
    p.write({ 'test/shapes.test.ts': file("\nit('[ADD-2] widths', () => {\n  expect(size('x').width).toBe(1)\n})\n") })
    const ran = await cli(p.dir, 'review')
    expect(shown(ran.stdout)).toEqual(['ADD-2'])
    expect(ran.stdout.endsWith('Results no test checks:\n  ⚠ size(): height\n\n')).toBe(true)
  })

  it('[VIEW-6] marks a criterion new or changed, and shows the lines of its text that were dropped or added', async () => {
    const p = committed()
    p.write({
      'proof/criteria/add.md': criteria(A1, ['ADD-2', 'Adding two negatives', '-2 plus -3 is -5.\n\n-1 plus -1 is -2.'], A3, ['ADD-4', 'Adding three', '1 plus 1 plus 1 is 3.']),
      'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + test('[ADD-2] adds negatives', -2, -3, -5) + test('[ADD-3] adds zero', 0, 4, 4) + test('[ADD-4] adds three', 1, 2, 3)),
    })
    const ran = await cli(p.dir, 'review')
    expect(block(ran.stdout, 'ADD-2')).toEqual([
      'ADD-2: Adding two negatives (changed)',
      '  Criterion text:',
      '    - Adding negatives',
      '    + Adding two negatives',
      '    + -1 plus -1 is -2.',
      '  adds negatives',
      '    add(-2, -3) toBe -5',
    ])
    expect(block(ran.stdout, 'ADD-4')).toEqual(['ADD-4: Adding three (new)', '  adds three', '    add(1, 2) toBe 3'])
  })

  it('[VIEW-6] marks new and changed tests, the lines of a changed test that were dropped or added, and tests removed', async () => {
    const p = loopProject({
      files: {
        'src/add.js': STUB,
        'proof/criteria/add.md': criteria(A1),
        'test/add.test.ts': tests(
          test('[ADD-1] same', 1, 1, 2) +
            "it.each([[1, 2], [2, 4]])('[ADD-1] doubles %i', (n, twice) => {\n  expect(add(n, n)).toBe(twice)\n  expect(add(n, 0)).toBe(n)\n})\n" +
            test('[ADD-1] old one', 5, 5, 10),
        ),
      },
    })
    p.write({
      'test/add.test.ts': tests(
        test('[ADD-1] same', 1, 1, 2) +
          "it.each([[1, 2], [3, 6]])('[ADD-1] doubles %i', (n, twice) => {\n  expect(add(n, n)).toBe(twice)\n  expect(add(0, n)).toBe(n)\n  expect(add(n, 0)).toBe(n)\n})\n" +
          "it('[ADD-1] new one', () => {\n  add(1, 1)\n})\n",
      ),
    })
    const ran = await cli(p.dir, 'review')
    expect(block(ran.stdout, 'ADD-1')).toEqual([
      'ADD-1: Adding two numbers (changed)',
      '  same',
      '    add(1, 1) toBe 2',
      '  ~ doubles %i',
      '    case [1, 2]',
      '    - case [2, 4]',
      '    + case [3, 6]',
      '    add(n, n) toBe twice',
      '    + add(0, n) toBe n',
      '    add(n, 0) toBe n',
      '  + ⚠ new one (no assertion)',
      '    add(1, 1)',
      '  - old one (removed)',
    ])
  })

  it('[VIEW-6] marks a changed helper and its lines where it is listed, and a new helper, and a test changed only in a helper with no lines marked', async () => {
    const checks = (body: string, more = '') => `import { expect } from 'vitest'
import { add } from '../src/add.js'

export function checkSum(a: number, b: number, sum: number) {
${body}
}
${more}`
    const zero = '\nexport function checkZero(n: number) {\n  expect(add(n, 0)).toBe(n)\n}\n'
    const p = loopProject({
      files: {
        'src/add.js': STUB,
        'proof/criteria/add.md': criteria(A1, A2),
        'test/checks.ts': checks('  expect(add(a, b)).toBe(sum)'),
        'test/add.test.ts': tests(`import { checkSum } from './checks.js'\n\nit('[ADD-1] adds', () => {\n  checkSum(2, 3, 5)\n})\n\nit('[ADD-2] adds negatives', () => {\n  checkSum(-2, -3, -5)\n})\n`),
      },
    })
    p.write({ 'test/checks.ts': checks('  const total = add(a, b)\n  expect(total).toBe(sum)\n  expect(add(b, a)).toBe(sum)') })
    const ran = await cli(p.dir, 'review')
    expect(block(ran.stdout, 'ADD-1')).toEqual(['ADD-1: Adding two numbers (changed)', '  ~ adds', '    checkSum(2, 3, 5)'])
    expect(helpers(ran.stdout)).toEqual([
      '  ~ checkSum(a, b, sum) in test/checks.ts',
      '    - add(a, b) toBe sum',
      '    + const total = add(a, b)',
      '    + total toBe sum',
      '    + add(b, a) toBe sum',
    ])
    p.git('add', '-A')
    p.git('commit', '-q', '-m', 'Check both orders')

    p.write({
      'test/checks.ts': checks('  const total = add(a, b)\n  expect(total).toBe(sum)\n  expect(add(b, a)).toBe(sum)', zero),
      'test/add.test.ts': tests(
        `import { checkSum, checkZero } from './checks.js'\n\nit('[ADD-1] adds', () => {\n  checkSum(2, 3, 5)\n})\n\nit('[ADD-2] adds negatives', () => {\n  checkSum(-2, -3, -5)\n  checkZero(-2)\n})\n`,
      ),
    })
    const again = await cli(p.dir, 'review')
    expect(block(again.stdout, 'ADD-2')).toEqual(['ADD-2: Adding negatives (changed)', '  ~ adds negatives', '    checkSum(-2, -3, -5)', '    + checkZero(-2)'])
    expect(helpers(again.stdout)).toEqual([
      '  checkSum(a, b, sum) in test/checks.ts',
      '    const total = add(a, b)',
      '    total toBe sum',
      '    add(b, a) toBe sum',
      '',
      '  + checkZero(n) in test/checks.ts',
      '    add(n, 0) toBe n',
    ])
  })

  it('[VIEW-6] marks every criterion new, with no marks on its tests, when there is no commit at HEAD', async () => {
    const p = createFixture()
    p.write({ [CONFIG]: JSON.stringify(settings(), null, 2) + '\n', 'src/add.js': STUB, 'proof/criteria/add.md': criteria(A1), 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5)) })
    const ran = await cli(p.dir, 'review')
    expect(ran.stdout).toBe(['What the tests check:', '', 'ADD-1: Adding two numbers (new)', '  adds', '    add(2, 3) toBe 5', '', ''].join('\n'))
    p.cleanup()
  })

  it('[REVIEW-1] prints the view, exits 0 whatever it flags, and changes nothing', async () => {
    const p = committed()
    p.write({ 'test/add.test.ts': tests(test('[ADD-1] adds', 2, 3, 5) + "it('[ADD-2] adds negatives', () => {\n  expect(add(-2, -3)).toBeDefined()\n})\n" + test('[ADD-3] adds zero', 0, 4, 4)) })
    const files = filesIn(p.dir)
    const state = { head: p.git('rev-parse', 'HEAD'), index: p.git('ls-files', '--stage'), status: p.git('status', '--porcelain'), refs: p.git('for-each-ref') }
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(0)
    expect(ran.stderr).toBe('')
    expect(ran.stdout).toBe(
      ['What the tests check:', '', 'ADD-2: Adding negatives (changed)', '  ~ adds negatives', '    - add(-2, -3) toBe -5', '    + ⚠ add(-2, -3) toBeDefined (checks almost nothing)', '', ''].join('\n'),
    )
    expect(filesIn(p.dir)).toEqual(files)
    expect({ head: p.git('rev-parse', 'HEAD'), index: p.git('ls-files', '--stage'), status: p.git('status', '--porcelain'), refs: p.git('for-each-ref') }).toEqual(state)
  })

  it("[REVIEW-1] uses the working tree's settings", async () => {
    const p = committed()
    p.write({
      [CONFIG]: JSON.stringify(settings({ tests: { command: 'node test/run.mjs', paths: ['spec/'] } }), null, 2) + '\n',
      'spec/add.spec.ts': tests(test('[ADD-1] adds in spec', 1, 1, 2)),
    })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(0)
    expect(block(ran.stdout, 'ADD-1')).toEqual(['ADD-1: Adding two numbers (changed)', '  + adds in spec', '    add(1, 1) toBe 2'])
  })

  it('[REVIEW-1] is refused outside a git repository', async () => {
    const dir = tempDir('proof-first-review-')
    execFileSync('git', ['--version'])
    const ran = await cli(dir, 'review')
    expect(ran.code).toBe(2)
    expect(ran.stdout).toBe('')
  })

  it('[REVIEW-1] is refused with no settings in the working tree', async () => {
    const p = loopProject({ settings: null })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(CONFIG)
    expect(ran.stdout).toBe('')
  })

  it("[REVIEW-1] is refused when the criteria can't be read", async () => {
    const p = committed()
    p.write({ 'proof/criteria/more.md': '# More\n\n## ADD-1: Adding again\n\nRepeated.\n' })
    const ran = await cli(p.dir, 'review')
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('ADD-1')
    expect(ran.stdout).toBe('')
  })

  it.each([['--all'], ['now']])('[REVIEW-1] refuses the argument %s, naming it', async (arg) => {
    const p = committed()
    const ran = await cli(p.dir, 'review', arg)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(arg)
    expect(ran.stdout).toBe('')
  })

  it('[REVIEW-1] is in the help', async () => {
    const ran = await cli(tempDir(), '--help')
    expect(ran.stdout).toMatch(/^ {2}proof-first review\b/m)
  })
})
