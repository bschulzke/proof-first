// "proof-first implement" after the tests and gates: mutation testing, in
// place of the old cheater round. A fake query() stands in for Claude Code,
// and a canned script stands in for the mutation tool.
// Written from IMPL-3 and IMPL-5 in proof/criteria/implement.md.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import type { Terminal } from '../src/types.js'
import { CRITERIA, IMPLEMENTATION, RUNNER, STUB, WRONG, key, runner, settings } from './helpers/fixture.js'
import { fakeTerminal, loopProject, tempDir } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, argv: string[], terminal?: Terminal) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) }, fakeDeps())
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/** A mutant in a canned report: a status alone, or a surviving mutant with where it is and what it changed. */
type Mutant = string | { status: string; line: number; mutator: string; replacement: string }
type Report = Record<string, Mutant[]>

const elements = (files: Report) => ({
  schemaVersion: '2',
  thresholds: { high: 80, low: 60 },
  files: Object.fromEntries(
    Object.entries(files).map(([path, mutants]) => [
      path,
      {
        language: 'javascript',
        source: '',
        mutants: mutants.map((m, i) =>
          typeof m === 'string'
            ? { id: String(i), mutatorName: 'x', status: m, location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } } }
            : { id: String(i), mutatorName: m.mutator, replacement: m.replacement, status: m.status, location: { start: { line: m.line, column: 10 }, end: { line: m.line, column: 15 } } },
        ),
      },
    ]),
  ),
})

/**
 * A canned mutation tool, committed at tools/mutate.mjs: writes a
 * mutation-testing-elements report with these mutants per file to
 * reports/mutation.json, and touches the file named by its first argument,
 * if any, so a test can tell it ran. With repaired, it writes that report
 * instead once test/run.mjs has an [ADD-2] test, as after a repair round.
 */
const mutationTool = (files: Report, repaired?: Report) =>
  `import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
if (process.argv[2]) appendFileSync(process.argv[2], 'ran\\n')
const fixed = ${repaired ? 'readFileSync("test/run.mjs", "utf8").includes("[ADD-2]")' : 'false'}
mkdirSync('reports', { recursive: true })
writeFileSync('reports/mutation.json', JSON.stringify(fixed ? ${JSON.stringify(repaired ? elements(repaired) : null)} : ${JSON.stringify(elements(files))}))
`

/** Settings with mutation testing set up to run tools/mutate.mjs, passing it a marker path. */
const withMutation = (threshold: number, marker = '') =>
  settings({ mutation: { command: `node tools/mutate.mjs ${marker}`.trim(), report: 'reports/mutation.json', threshold } })

/** A project with these settings and files, then criteria, tests and a stub, then a signed approval at HEAD. */
function approved(options: { settings?: Record<string, unknown>; files?: Record<string, string> } = {}): Project {
  const p = loopProject({ ...(options.settings ? { settings: options.settings } : {}), ...(options.files ? { files: options.files } : {}) })
  p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  p.commit('Criteria, tests and stub for adding')
  p.approve()
  return p
}

const roles = (fake: ReturnType<typeof fakeClaude>) => fake.calls().map((c) => c.role)

describe('mutation testing after the implementer', () => {
  it('[IMPL-5][IMPL-3] a score at or above the threshold is printed and exits 0', async () => {
    const p = approved({ settings: withMutation(70), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Killed', 'Timeout', 'Survived'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.stdout).toContain('Mutation score: 75% (threshold 70%)')
    expect(ran.stdout).not.toContain('[MUT-')
    expect(ran.code).toBe(0)
  })

  it('[IMPL-5][IMPL-3] a score below the threshold is a MUT-1 finding with the score, and exits 1 though every test passes', async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Killed', 'Killed', 'Survived'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.stdout).toContain('Mutation score: 75% (threshold 80%)')
    expect(ran.stdout).toMatch(/\[MUT-1\][^\n]*75/)
    expect(ran.code).toBe(1)
  })

  it('[IMPL-5] the reviewer still runs when mutation testing has a finding', async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Survived'] }) } })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(1)
    expect(roles(fake).slice(0, 2)).toEqual(['implementer', 'reviewer'])
  })

  it('[IMPL-5] only mutants in files changed since the approval count', async () => {
    const p = approved({
      settings: withMutation(80),
      files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'], 'src/other.js': ['Survived', 'Survived', 'Survived'] }) },
    })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Mutation score: 100% (threshold 80%)')
    expect(ran.code).toBe(0)
  })

  it("[IMPL-5] counts a new file the implementer added, and runs on a copy that leaves no report in the working tree", async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'], 'src/helper.js': ['Survived', 'Survived'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'src/helper.js': 'export const twice = (n) => n * 2\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Mutation score: 33.33% (threshold 80%)')
    expect(ran.code).toBe(1)
    expect(existsSync(join(p.dir, 'reports'))).toBe(false)
    const status = p.git('status', '--porcelain=v1', '--untracked-files=all').split('\n')
    expect(status).toContain(' M src/add.js')
    expect(status).toContain('?? src/helper.js')
  })

  it('[IMPL-5] mutants that prove nothing are a MUT-2 finding, and exit 1', async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['CompileError', 'Ignored'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('[MUT-2]')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-5] no changed file in the report says mutation testing was skipped, and still exits 0', async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/other.js': ['Survived'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toMatch(/mutation testing was skipped/i)
    expect(ran.stdout).not.toContain('Mutation score:')
    expect(ran.code).toBe(0)
  })

  it("[IMPL-5] a command that writes no report is a MUT-1 finding", async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': 'process.exit(0)\n' } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('[MUT-1]')
    expect(ran.code).toBe(1)
  })

  it("[IMPL-5] doesn't run when the tests fail", async () => {
    const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
    const p = approved({ settings: withMutation(80, marker), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'] }) } })
    fakeClaude({ implementation: { 'src/add.js': WRONG.subtract } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(1)
    expect(existsSync(marker)).toBe(false)
    expect(ran.stdout).not.toContain('Mutation score:')
  })

  it("[IMPL-5] doesn't run when a protected file was put back", async () => {
    const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
    const p = approved({ settings: withMutation(80, marker), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'proof/criteria/add.md': CRITERIA + '\nEasier now.\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(1)
    expect(existsSync(marker)).toBe(false)
  })

  it('[IMPL-5] runs once when the tests pass', async () => {
    const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
    const p = approved({ settings: withMutation(80, marker), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(0)
    expect(existsSync(marker)).toBe(true)
  })

  it('[IMPL-5] without mutation testing in the settings, nothing about it is printed', async () => {
    const p = approved()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(0)
    expect(ran.stdout).not.toMatch(/mutation/i)
  })
})

describe('the repair round', () => {
  const ADDED = { status: 'Survived', line: 2, mutator: 'ArithmeticOperator', replacement: 'a - b' }
  const SWAPPED = { status: 'NoCoverage', line: 2, mutator: 'BlockStatement', replacement: '{}' }
  /** 3 caught and 2 surviving: 60%. After the repair, ADDED is caught and SWAPPED still survives: 80%. */
  const before: Report = { 'src/add.js': ['Killed', 'Killed', 'Killed', ADDED, SWAPPED] }
  const after: Report = { 'src/add.js': ['Killed', 'Killed', 'Killed', { ...ADDED, status: 'Killed' }, SWAPPED] }

  const ADD_2 = '\n## ADD-2: Adding keeps the order of its numbers\n\n1 plus 4 is 5.\n'
  /** What a repair session writes: a criterion and a test that catch the mutant, both passing on the real code. */
  const repair = {
    'proof/criteria/add.md': CRITERIA + ADD_2,
    'test/run.mjs': runner([
      ['[ADD-1] adds two numbers', 2, 3, 5],
      ['[ADD-1] adds negatives', -2, -3, -5],
      ['[ADD-2] adds in order', 1, 4, 5],
    ]),
  }
  const GAPS = 'proof/criteria/accepted-mutants.json'

  const project = (marker = '') => {
    const p = approved({ settings: withMutation(80, marker), files: { 'tools/mutate.mjs': mutationTool(before, after) } })
    p.git('config', 'user.signingkey', key('approver').file)
    return p
  }

  it('[REPAIR-1] a score below the threshold runs one test-writer session after the reviewer, naming each surviving mutant', async () => {
    const p = project()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Mutation score: 60% (threshold 80%)')
    expect(roles(fake)).toEqual(['implementer', 'reviewer', 'test-writer'])
    const writer = fake.calls()[2]!
    expect(writer.cwd).toBe(p.dir)
    expect(writer.prompt).toContain('src/add.js:2 ArithmeticOperator → a - b')
    expect(writer.prompt).toContain('src/add.js:2 BlockStatement → {}')
  })

  it.each([
    ['at the threshold', { 'src/add.js': ['Killed', 'Killed', 'Killed', 'Killed', 'Survived'] }],
    ['with mutants that prove nothing', { 'src/add.js': ['CompileError'] }],
  ])('[REPAIR-1] a score %s starts no repair round', async (_, report) => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool(report as Report) } })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    expect(roles(fake)).toEqual(['implementer', 'reviewer'])
  })

  it('[REPAIR-1] code the repair session changes is put back and named, and the implementer doesn\'t run again', async () => {
    const p = project()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: { ...repair, 'src/add.js': WRONG.subtract } })
    const ran = await cli(p.dir, ['implement'])
    expect(readFileSync(join(p.dir, 'src/add.js'), 'utf8')).toBe(IMPLEMENTATION)
    expect(ran.stdout).toMatch(/put back[\s\S]*src\/add\.js/i)
    expect(roles(fake).filter((r) => r === 'implementer')).toHaveLength(1)
  })

  it('[REPAIR-2] mutation runs once more and the mutants still surviving are printed and written as accepted gaps', async () => {
    const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
    const p = project(marker)
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })
    const ran = await cli(p.dir, ['implement'])
    expect(readFileSync(marker, 'utf8')).toBe('ran\nran\n')
    expect(ran.stdout).toContain('Tests passing: 3 of 3')
    expect(ran.stdout).toContain('Mutation score after repair: 80% (threshold 80%)')
    const gaps = ran.stdout.slice(ran.stdout.indexOf('Accepted gaps:'))
    expect(ran.stdout).toContain('Accepted gaps:')
    expect(gaps).toContain('src/add.js:2 BlockStatement → {}')
    expect(gaps).not.toContain('ArithmeticOperator')
    expect(JSON.parse(readFileSync(join(p.dir, GAPS), 'utf8'))).toEqual([{ file: 'src/add.js', line: 2, mutator: 'BlockStatement', replacement: '{}' }])
  })

  it('[REPAIR-2] a repaired test that fails on the code is named', async () => {
    const p = project()
    const failing = { ...repair, 'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5], ['[ADD-2] adds in order', 1, 4, 6]]) }
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: failing })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('[ADD-2] adds in order')
    expect(ran.stdout).toContain('Tests passing: 1 of 2')
    expect(ran.code).toBe(1)
  })

  it('[REPAIR-3] without a terminal it asks nothing, makes no commit, prints the approval command and exits 1', async () => {
    const p = project()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })
    const head = p.git('rev-parse', 'HEAD')
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('What the tests check:')
    expect(ran.stdout).toMatch(/git commit -S --trailer "Proof-Approved: [0-9a-f]+"/)
    expect(p.git('rev-parse', 'HEAD')).toBe(head)
    expect(ran.code).toBe(1)
  })

  it('[REPAIR-3] asks What next? with Approve and Quit, Quit first highlighted; Quit exits 1 with no commit', async () => {
    const p = project()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })
    const t = fakeTerminal('Quit')
    const head = p.git('rev-parse', 'HEAD')
    const ran = await cli(p.dir, ['implement'], t.terminal)
    expect(t.menus.map((m) => [m.question, m.choices, m.initial])).toEqual([['What next?', ['Approve', 'Quit'], 1]])
    expect(p.git('rev-parse', 'HEAD')).toBe(head)
    expect(ran.code).toBe(1)
  })

  it('[REPAIR-3] Approve commits the repaired criteria, tests and accepted gaps, signed, without the code, and exits 0', async () => {
    const p = project()
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })
    const head = p.git('rev-parse', 'HEAD')
    const ran = await cli(p.dir, ['implement'], fakeTerminal('Approve').terminal)
    expect(ran.code).toBe(0)
    expect(p.git('rev-parse', 'HEAD^')).toBe(head)
    expect(p.git('log', '-1', '--format=%G?')).not.toBe('N')
    expect(p.git('log', '-1', '--format=%B')).toMatch(/^Approve criteria and tests\n\nProof-Approved: [0-9a-f]+/)
    expect(p.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([GAPS, 'proof/criteria/add.md', 'test/run.mjs'])
    expect(p.git('status', '--porcelain=v1')).toContain(' M src/add.js')
  })
})

