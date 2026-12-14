// The loop prints what the tests check when it stops for approval. A fake
// agent adapter plays the sessions, so no model runs.
// Written from proof/criteria/view.md and proof/criteria/loop.md.

import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CRITERIA, RUNNER, STUB, runner } from './helpers/fixture.js'
import { type Play, fakeAgent, firstTestWriter, gapsFound, loopProject, loopWith, nothingFound, specFile, usualAgent, writeIn } from './helpers/loop.js'

const ADD_2 = '\n## ADD-2: Adding a positive and a negative\n\n2 plus -3 is -1.\n'

/** A Vitest file for add, with these tests. */
const vitestFile = (tests: string) => `import { expect, it } from 'vitest'
import { add } from '../src/add.js'

${tests}`

const NEGATIVES = "it('[ADD-1] adds negatives', () => {\n  expect(add(-2, -3)).toBe(-5)\n})\n"
const MIXED = "\nit('[ADD-2] adds a positive and a negative', () => {\n  expect(add(2, -3)).toBe(-1)\n})\n"

/** A first test-writer that also writes a Vitest file. */
const withVitest: Play = (dir, session) => {
  firstTestWriter(dir, session)
  writeIn(dir, { 'test/add.test.ts': vitestFile(NEGATIVES) })
}

/** A second test-writer that adds ADD-2, to the runner and to the Vitest file. */
const fixingWithVitest: Play = (dir) => {
  writeIn(dir, {
    'proof/criteria/add.md': CRITERIA + ADD_2,
    'test/run.mjs': runner([
      ['[ADD-1] adds two numbers', 2, 3, 5],
      ['[ADD-1] adds negatives', -2, -3, -5],
      ['[ADD-2] adds a positive and a negative', 2, -3, -1],
    ]),
    'test/add.test.ts': vitestFile(NEGATIVES + MIXED),
  })
}

/** The part of the summary from "What the tests check:" up to the line that starts "To approve", or "" when there's none. */
function viewIn(stdout: string): string {
  const start = stdout.indexOf('What the tests check:')
  const end = stdout.indexOf('\nTo approve')
  if (start === -1 || end === -1 || end < start) return ''
  return stdout.slice(start, end + 1)
}

describe('the view in the loop', () => {
  it('[VIEW-1] prints the view of the tests at the end, after the rest of the summary and just before the approval command', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [withVitest, fixingWithVitest], cheater: [gapsFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(viewIn(ran.stdout)).toBe(
      [
        'What the tests check:',
        '',
        'ADD-1: Adding two numbers (new)',
        '  adds negatives',
        '    add(-2, -3) toBe -5',
        '',
        'ADD-2: Adding a positive and a negative (new)',
        '  adds a positive and a negative',
        '    add(2, -3) toBe -1',
        '',
        '',
      ].join('\n'),
    )
    const at = ran.stdout.indexOf('What the tests check:')
    for (const before of ['Criteria added or changed:', 'Criteria: ', 'Tests: ', 'Gaps the cheater found:']) {
      expect(ran.stdout.indexOf(before)).toBeGreaterThan(-1)
      expect(ran.stdout.indexOf(before)).toBeLessThan(at)
    }
  })

  it('[VIEW-1] prints it after the findings', async () => {
    const p = loopProject()
    // A test that names no criterion is a TRACE finding.
    const untagged: Play = (dir, session) => {
      withVitest(dir, session)
      writeIn(dir, { 'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5], ['no tag here', 1, 1, 2]]) })
    }
    const ran = await loopWith(fakeAgent({ 'test-writer': [untagged], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.code).toBe(1)
    expect(ran.stdout.indexOf('[TRACE-2]')).toBeGreaterThan(-1)
    expect(ran.stdout.indexOf('[TRACE-2]')).toBeLessThan(ran.stdout.indexOf('What the tests check:'))
    expect(viewIn(ran.stdout)).toContain('    add(-2, -3) toBe -5\n')
  })

  it('[VIEW-1] says there are no Vitest or Jest tests to show when the tests are a runner of their own', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(viewIn(ran.stdout)).toBe('What the tests check:\n\nNo Vitest or Jest tests to show.\n\n')
  })

  it('[VIEW-1] flags do not change the exit code or add findings', async () => {
    const p = loopProject()
    const weak: Play = (dir, session) => {
      firstTestWriter(dir, session)
      writeIn(dir, {
        'proof/criteria/add.md': CRITERIA + ADD_2,
        'test/run.mjs': runner([
          ['[ADD-1] adds two numbers', 2, 3, 5],
          ['[ADD-2] adds a positive and a negative', 2, -3, -1],
        ]),
        'test/add.test.ts': vitestFile("it('[ADD-1] is something', () => {\n  expect(add(1, 1)).toBeDefined()\n})\n"),
      })
    }
    const ran = await loopWith(fakeAgent({ 'test-writer': [weak], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(ran.stdout).not.toContain('Findings:')
    const view = viewIn(ran.stdout)
    expect(view).toContain('    ⚠ add(1, 1) toBeDefined (checks almost nothing)\n')
    expect(view).toContain('ADD-2: Adding a positive and a negative (new)\n  ⚠ No test names this criterion.\n')
  })

  it("[VIEW-1] shows only the working tree's files: not ones git ignores, nor ones a session removed", async () => {
    const p = loopProject({ files: { '.gitignore': 'test/local.test.ts\n', 'test/old.test.ts': vitestFile("it('[ADD-1] old test Y4K', () => {\n  expect(add(9, 9)).toBe(18)\n})\n") } })
    p.write({ 'test/local.test.ts': vitestFile("it('[ADD-1] ignored test Z5L', () => {\n  expect(add(8, 8)).toBe(16)\n})\n") })
    const removing: Play = (dir, session) => {
      withVitest(dir, session)
      rmSync(join(dir, 'test/old.test.ts'))
    }
    const ran = await loopWith(fakeAgent({ 'test-writer': [removing], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    const view = viewIn(ran.stdout)
    expect(view).toContain('  adds negatives\n')
    expect(view).not.toContain('Z5L')
    expect(view).not.toContain('Y4K')
  })

  it('[VIEW-4] shows only the criteria that changed since the last commit', async () => {
    const p = loopProject({ files: { 'src/add.js': STUB, 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'test/add.test.ts': vitestFile(NEGATIVES) } })
    const ran = await loopWith(fakeAgent({ 'test-writer': [fixingWithVitest], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(viewIn(ran.stdout)).toBe(['What the tests check:', '', 'ADD-2: Adding a positive and a negative (new)', '  adds a positive and a negative', '    add(2, -3) toBe -1', '', ''].join('\n'))
  })

  it('[VIEW-1] is not built by a session', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [withVitest], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
    expect(viewIn(ran.stdout)).toContain('    add(-2, -3) toBe -5\n')
  })
})
