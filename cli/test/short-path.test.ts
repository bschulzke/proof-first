// check's short path for changes with no app code, and the exemptPaths
// setting behind it. Written from SHORT-2 and CFG-5 in proof/criteria/check.md.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runCheck } from '../src/check.js'
import { isProtected, parseConfig } from '../src/config.js'
import type { CheckReport, Finding } from '../src/types.js'
import { CONFIG, CRITERIA, WRONG, type Fixture, defaultProtected, runner, settings, story } from './helpers/fixture.js'
import { tempDir } from './helpers/loop.js'

const made: Fixture[] = []
afterEach(() => {
  for (const fixture of made.splice(0)) fixture.cleanup()
})

const rules = (findings: Finding[]) => [...new Set(findings.map((f) => f.rule))].sort()
const skipped = (report: CheckReport) => report.skipped.map((s) => s.check).sort()

const EXEMPT = ['docs/', '**/*.md', CONFIG, '.github/workflows/proof-first.yml']

/**
 * A project past its first feature, with settings whose test and mutation
 * commands leave a mark when they run. Returns the fixture, its last commit
 * and whether each command ran.
 */
function project(extra: Record<string, unknown> = {}) {
  const marks = tempDir('proof-first-marks-')
  const testMark = join(marks, 'tests-ran')
  const mutationMark = join(marks, 'mutation-ran')
  const config = settings({
    tests: { command: `touch '${testMark}' && node test/run.mjs` },
    mutation: { command: `touch '${mutationMark}' && node tools/mutate.mjs`, report: 'reports/mutation.json', threshold: 80 },
    exemptPaths: EXEMPT,
    ...extra,
  })
  const s = story({ config, after: { 'tools/mutate.mjs': "import { writeFileSync, mkdirSync } from 'node:fs'\nmkdirSync('reports', { recursive: true })\nwriteFileSync('reports/mutation.json', JSON.stringify({ schemaVersion: '2', thresholds: { high: 80, low: 60 }, files: {} }))\n" } })
  made.push(s.fixture)
  return {
    fixture: s.fixture,
    start: s.head,
    testsRan: () => existsSync(testMark),
    mutationRan: () => existsSync(mutationMark),
  }
}

/**
 * The control for tests that expect the full check: in the same project, a
 * docs-only change takes the short path. Made on a side branch, so the
 * project is back where it was afterwards.
 */
async function expectShortPathWorks(p: ReturnType<typeof project>) {
  const branch = p.fixture.git('branch', '--show-current')
  p.fixture.git('checkout', '-q', '-b', 'docs-only', p.start)
  p.fixture.write({ 'docs/usage.md': '# Usage\n' })
  const docs = p.fixture.commit('Write the docs')
  const report = await runCheck({ repo: p.fixture.dir, base: p.start, head: docs })
  p.fixture.git('checkout', '-q', branch)
  expect(skipped(report)).toContain('green')
  expect(p.testsRan()).toBe(false)
}

const protectedWithGithub = (path: string) => defaultProtected(path) || path.startsWith('.github/')

describe('a change that touches only exempt paths', () => {
  it('[SHORT-2] runs no tests and no mutation testing, and says so', async () => {
    const p = project()
    p.fixture.write({ 'docs/usage.md': '# Usage\n', 'README.md': '# Adding numbers\n', 'docs/diagram.svg': '<svg/>\n' })
    const head = p.fixture.commit('Write the docs')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(report.findings).toEqual([])
    expect(skipped(report)).toEqual(expect.arrayContaining(['green', 'mutation', 'red']))
    expect(p.testsRan()).toBe(false)
    expect(p.mutationRan()).toBe(false)
  })

  it('[SHORT-2] still needs a signed approval when it touches a protected file', async () => {
    const p = project({ protectedPaths: ['.github/'] })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n' })
    const head = p.fixture.commit('Change the workflow')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toEqual(['APPROVE-4'])
    expect(p.testsRan()).toBe(false)
  })

  it('[SHORT-2] with a signed approval of a protected file, has no findings and runs no tests', async () => {
    const p = project({ protectedPaths: ['.github/'] })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n' })
    p.fixture.commit('Change the workflow')
    const head = p.fixture.approve({ isProtected: protectedWithGithub })
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(report.findings).toEqual([])
    expect(p.testsRan()).toBe(false)
  })

  it('[SHORT-2] with an approval signed by another key, is an APPROVE-1 finding', async () => {
    const p = project({ protectedPaths: ['.github/'] })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n' })
    p.fixture.commit('Change the workflow')
    const head = p.fixture.approve({ isProtected: protectedWithGithub, sign: 'stranger' })
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toEqual(['APPROVE-1'])
  })
  it('[SHORT-2] with an approval whose hash is wrong, is an APPROVE-2 finding', async () => {
    const p = project({ protectedPaths: ['.github/'] })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n' })
    p.fixture.commit('Change the workflow')
    const head = p.fixture.approve({ hash: 'f'.repeat(64) })
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toEqual(['APPROVE-2'])
    expect(p.testsRan()).toBe(false)
  })

  it('[SHORT-2] a protected file changed after the approval is an APPROVE-3 finding', async () => {
    const p = project({ protectedPaths: ['.github/'] })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n' })
    p.fixture.commit('Change the workflow')
    p.fixture.approve({ isProtected: protectedWithGithub })
    p.fixture.write({ '.github/workflows/proof-first.yml': 'name: proof-first\n# loosened\n' })
    const head = p.fixture.commit('Loosen the workflow')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toEqual(['APPROVE-3'])
    expect(p.testsRan()).toBe(false)
  })
})

describe('a change that touches app code too', () => {
  it('[SHORT-2] one file that is not exempt means the full check', async () => {
    const p = project()
    await expectShortPathWorks(p)
    p.fixture.write({ 'README.md': '# Adding numbers\n', 'src/add.js': WRONG.subtract })
    const head = p.fixture.commit('Docs and a broken add')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toContain('GREEN-1')
    expect(p.testsRan()).toBe(true)
    expect(p.mutationRan()).toBe(true)
  })

  it('[SHORT-2] counts every commit in the change, even one undone later', async () => {
    const p = project()
    await expectShortPathWorks(p)
    p.fixture.write({ 'src/add.js': WRONG.subtract })
    p.fixture.commit('Break add')
    p.fixture.write({ 'src/add.js': p.fixture.git('show', `${p.start}:src/add.js`) + '\n', 'README.md': '# Adding numbers\n' })
    const head = p.fixture.commit('Undo it, and tidy the readme')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(skipped(report)).not.toContain('green')
    expect(p.testsRan()).toBe(true)
  })

  it('[SHORT-2] a protected file that is not exempt means the full check', async () => {
    const p = project({ protectedPaths: ['src/types.d.ts'] })
    await expectShortPathWorks(p)
    p.fixture.write({ 'src/types.d.ts': 'export type Add = (a: number, b: number) => number\n' })
    p.fixture.commit('Add the contract')
    const head = p.fixture.approve({ isProtected: (path) => defaultProtected(path) || path === 'src/types.d.ts' })
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(skipped(report)).not.toContain('green')
    expect(p.testsRan()).toBe(true)
  })

  it('[SHORT-2] a test file is never exempt, whatever the patterns say', async () => {
    const p = project({ exemptPaths: ['**'] })
    await expectShortPathWorks(p)
    p.fixture.write({ 'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5], ['[ADD-1] adds negatives', -2, -3, -5], ['[ADD-1] adds zero', 0, 4, 4]]) })
    p.fixture.commit('One more test')
    const head = p.fixture.approve()
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(skipped(report)).not.toContain('red')
    expect(skipped(report)).not.toContain('green')
    expect(p.testsRan()).toBe(true)
  })

  it('[SHORT-2] a criteria file is never exempt, even though it is Markdown', async () => {
    const p = project()
    await expectShortPathWorks(p)
    p.fixture.write({ 'proof/criteria/add.md': CRITERIA + '\n## ADD-2: Adding zero\n\n0 plus 4 is 4.\n' })
    p.fixture.commit('One more criterion')
    const head = p.fixture.approve()
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toContain('TRACE-1')
    expect(p.testsRan()).toBe(true)
  })

  it("[SHORT-2] a change can't exempt itself: the list comes from base", async () => {
    const p = project()
    await expectShortPathWorks(p)
    const config = JSON.parse(p.fixture.git('show', `${p.start}:${CONFIG}`)) as Record<string, unknown>
    p.fixture.write({ [CONFIG]: JSON.stringify({ ...config, exemptPaths: [...EXEMPT, 'src/'] }, null, 2) + '\n', 'src/add.js': WRONG.subtract })
    const head = p.fixture.commit('Exempt src and break add')
    const report = await runCheck({ repo: p.fixture.dir, base: p.start, head })
    expect(rules(report.findings)).toContain('GREEN-1')
    expect(p.testsRan()).toBe(true)
  })
})

describe('the exemptPaths setting', () => {
  const base = { tests: { command: 'npm test' } }

  it('[CFG-5] is a list of text, kept as given', () => {
    const config = parseConfig(JSON.stringify({ ...base, exemptPaths: ['docs/', '**/*.md'] }))
    expect(config.exemptPaths).toEqual(['docs/', '**/*.md'])
    expect(parseConfig(JSON.stringify({ ...base, exemptPaths: [] })).exemptPaths).toEqual([])
  })

  it.each([
    ['text', 'docs/'],
    ['a list with a number', ['docs/', 3]],
    ['an object', { docs: true }],
  ])('[CFG-5] is refused naming exemptPaths when it is %s', (_what, value) => {
    expect(() => parseConfig(JSON.stringify({ ...base, exemptPaths: ['docs/'] }))).not.toThrow()
    expect(() => parseConfig(JSON.stringify({ ...base, exemptPaths: value }))).toThrow(/exemptPaths/)
  })

  it("[CFG-5] being exempt doesn't change what's protected", () => {
    const config = parseConfig(JSON.stringify({ ...base, protectedPaths: ['.github/'], exemptPaths: ['.github/', 'test/', '**/*.md', CONFIG] }))
    expect(config.exemptPaths).toEqual(['.github/', 'test/', '**/*.md', CONFIG])
    for (const path of ['.github/workflows/ci.yml', 'test/add.test.ts', 'proof/criteria/add.md', CONFIG]) expect(isProtected(config, path), path).toBe(true)
    expect(isProtected(config, 'docs/usage.md')).toBe(false)
  })
})
