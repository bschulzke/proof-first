// "proof-first implement" after the tests and gates: mutation testing, in
// place of the old cheater round. A fake query() stands in for Claude Code,
// and a canned script stands in for the mutation tool.
// Written from IMPL-3 and IMPL-5 in proof/criteria/implement.md.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import { CRITERIA, IMPLEMENTATION, RUNNER, STUB, WRONG, settings } from './helpers/fixture.js'
import { loopProject, tempDir } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, fakeDeps())
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/**
 * A canned mutation tool, committed at tools/mutate.mjs: writes a
 * mutation-testing-elements report with these mutant statuses per file to
 * reports/mutation.json, and touches the file named by its first argument,
 * if any, so a test can tell it ran.
 */
const mutationTool = (files: Record<string, string[]>) =>
  `import { mkdirSync, writeFileSync } from 'node:fs'
if (process.argv[2]) writeFileSync(process.argv[2], 'ran')
mkdirSync('reports', { recursive: true })
writeFileSync('reports/mutation.json', JSON.stringify(${JSON.stringify({
    schemaVersion: '2',
    thresholds: { high: 80, low: 60 },
    files: Object.fromEntries(
      Object.entries(files).map(([path, statuses]) => [
        path,
        { language: 'javascript', source: '', mutants: statuses.map((status, i) => ({ id: String(i), mutatorName: 'x', status })) },
      ]),
    ),
  })}))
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
    expect(roles(fake)).toEqual(['implementer', 'reviewer'])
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

  it("[IMPL-5] counts a new file the implementer added, and runs on a copy that leaves the working tree as it was", async () => {
    const p = approved({ settings: withMutation(80), files: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'], 'src/helper.js': ['Survived', 'Survived'] }) } })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'src/helper.js': 'export const twice = (n) => n * 2\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Mutation score: 33.33% (threshold 80%)')
    expect(ran.code).toBe(1)
    expect(existsSync(join(p.dir, 'reports'))).toBe(false)
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all').split('\n').sort()).toEqual([' M src/add.js', '?? src/helper.js'])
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
