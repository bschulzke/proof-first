// "proof-first implement" after the tests and gates: mutation testing, in
// place of the old cheater round. A fake query() stands in for Claude Code,
// and a canned script stands in for the mutation tool.
// Written from IMPL-3, IMPL-5 and REPAIR-1 to REPAIR-5 in proof/criteria/implement.md.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

/** A mutant in a canned report: a status alone, or a mutant with the code it changes and what it changes it to. */
type Mutant = string | { status: string; mutator: string; code: string; replacement: string }
type Report = Record<string, Mutant[]>

/** Where text first appears in a source, as a mutation-testing-elements location (1-based, end column exclusive). */
function locate(source: string, text: string) {
  const at = source.indexOf(text)
  if (at < 0) throw new Error(`${JSON.stringify(text)} isn't in the source`)
  const point = (i: number) => {
    const before = source.slice(0, i).split('\n')
    return { line: before.length, column: before[before.length - 1]!.length + 1 }
  }
  return { start: point(at), end: point(at + text.length) }
}

/** A mutation-testing-elements report; src/add.js's source is the implementation unless sources says otherwise. */
const elements = (files: Report, sources: Record<string, string> = {}) => ({
  schemaVersion: '2',
  thresholds: { high: 80, low: 60 },
  files: Object.fromEntries(
    Object.entries(files).map(([path, mutants]) => {
      const source = sources[path] ?? (path === 'src/add.js' ? IMPLEMENTATION : '')
      return [
        path,
        {
          language: 'javascript',
          source,
          mutants: mutants.map((m, i) =>
            typeof m === 'string'
              ? { id: String(i), mutatorName: 'x', status: m, location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } } }
              : { id: String(i), mutatorName: m.mutator, replacement: m.replacement, status: m.status, location: locate(source, m.code) },
          ),
        },
      ]
    }),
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
  const SUBTRACT = { status: 'Survived', mutator: 'ArithmeticOperator', code: 'a + b', replacement: 'a - b' }
  const SWAP = { status: 'NoCoverage', mutator: 'OperandSwap', code: 'a + b', replacement: 'b + a' }
  const EMPTY = { status: 'Survived', mutator: 'BlockStatement', code: '{\n  return a + b\n}', replacement: '{}' }
  const killed = <T extends object>(m: T) => ({ ...m, status: 'Killed' })

  /** 3 caught, 2 surviving: 60%. After the repair, SUBTRACT is caught and SWAP survives: 80%. */
  const reaches = { before: { 'src/add.js': ['Killed', 'Killed', 'Killed', SUBTRACT, SWAP] }, after: { 'src/add.js': ['Killed', 'Killed', 'Killed', killed(SUBTRACT), SWAP] } }
  /** 2 caught, 3 surviving: 40%. After the repair, SUBTRACT is caught, SWAP and EMPTY survive: 60%. */
  const short = {
    before: { 'src/add.js': ['Killed', 'Killed', SUBTRACT, SWAP, EMPTY] },
    after: { 'src/add.js': ['Killed', 'Killed', killed(SUBTRACT), SWAP, EMPTY] },
  }

  const ADD_2 = '\n## ADD-2: Adding keeps the order of its numbers\n\n1 plus 4 is 5.\n'
  /** What a repair session writes: a criterion and a test that catch a mutant, both passing on the real code. */
  const repair = {
    'proof/criteria/add.md': CRITERIA + ADD_2,
    'test/run.mjs': runner([
      ['[ADD-1] adds two numbers', 2, 3, 5],
      ['[ADD-1] adds negatives', -2, -3, -5],
      ['[ADD-2] adds in order', 1, 4, 5],
    ]),
  }
  const GAPS = 'proof/criteria/accepted-mutants.json'
  const gaps = (dir: string) => JSON.parse(readFileSync(join(dir, GAPS), 'utf8'))

  const project = (reports: { before: Report; after: Report } = reaches, marker = '') => {
    const p = approved({ settings: withMutation(80, marker), files: { 'tools/mutate.mjs': mutationTool(reports.before, reports.after) } })
    p.git('config', 'user.signingkey', key('approver').file)
    return p
  }
  const usual = () => fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: repair })

  // A fake editor for the revision note, through GIT_EDITOR.
  let savedEditor: string | undefined
  beforeEach(() => {
    savedEditor = process.env.GIT_EDITOR
  })
  afterEach(() => {
    if (savedEditor === undefined) delete process.env.GIT_EDITOR
    else process.env.GIT_EDITOR = savedEditor
  })
  const editorWriting = (note: string) => {
    const script = join(tempDir('proof-first-editor-'), 'editor.cjs')
    writeFileSync(script, `const fs = require('node:fs')\nconst file = process.argv[process.argv.length - 1]\nfs.writeFileSync(file, ${JSON.stringify(note)} + fs.readFileSync(file, 'utf8'))\n`)
    process.env.GIT_EDITOR = `node ${JSON.stringify(script)}`
  }

  describe('the first round', () => {
    it('[REPAIR-1] a score below the threshold runs one test-writer session after the reviewer, naming each surviving mutant and the code it changes', async () => {
      const p = project()
      const fake = usual()
      const ran = await cli(p.dir, ['implement'])
      expect(ran.stdout).toContain('Mutation score: 60% (threshold 80%)')
      expect(roles(fake)).toEqual(['implementer', 'reviewer', 'test-writer'])
      const writer = fake.calls()[2]!
      expect(writer.cwd).toBe(p.dir)
      expect(writer.prompt).toContain('src/add.js:2 ArithmeticOperator: a + b → a - b')
      expect(writer.prompt).toContain('src/add.js:2 OperandSwap: a + b → b + a')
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

    it("[REPAIR-1] code the repair session changes is put back and named, and the implementer doesn't run again", async () => {
      const p = project()
      const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, testWriterWrites: { ...repair, 'src/add.js': WRONG.subtract } })
      const ran = await cli(p.dir, ['implement'])
      expect(readFileSync(join(p.dir, 'src/add.js'), 'utf8')).toBe(IMPLEMENTATION)
      expect(ran.stdout).toMatch(/put back[\s\S]*src\/add\.js/i)
      expect(roles(fake).filter((r) => r === 'implementer')).toHaveLength(1)
    })

    it('[REPAIR-2] mutation runs again and the mutants still surviving are printed', async () => {
      const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
      const p = project(reaches, marker)
      usual()
      const ran = await cli(p.dir, ['implement'])
      expect(readFileSync(marker, 'utf8')).toBe('ran\nran\n')
      expect(ran.stdout).toContain('Tests passing: 3 of 3')
      expect(ran.stdout).toContain('Mutation score after repair: 80% (threshold 80%)')
      const surviving = ran.stdout.slice(ran.stdout.indexOf('Surviving mutants:'))
      expect(ran.stdout).toContain('Surviving mutants:')
      expect(surviving).toContain('src/add.js:2 OperandSwap: a + b → b + a')
      expect(surviving).not.toContain('ArithmeticOperator')
      expect(ran.stdout).toContain('What the tests check:')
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
  })

  describe('reaching the threshold', () => {
    it('[REPAIR-3] writes the surviving mutants as accepted gaps, by code rather than line', async () => {
      const p = project()
      usual()
      await cli(p.dir, ['implement'])
      expect(gaps(p.dir)).toEqual([{ file: 'src/add.js', mutator: 'OperandSwap', code: 'a + b', replacement: 'b + a' }])
    })

    it('[REPAIR-3][REPAIR-5] without a terminal it asks nothing, makes no commit, prints the approval command and exits 1', async () => {
      const p = project()
      usual()
      const head = p.git('rev-parse', 'HEAD')
      const ran = await cli(p.dir, ['implement'])
      expect(ran.stdout).toMatch(/git commit -S --trailer "Proof-Approved: [0-9a-f]+"/)
      expect(p.git('rev-parse', 'HEAD')).toBe(head)
      expect(ran.code).toBe(1)
    })

    it('[REPAIR-3][REPAIR-5] asks What next? with Approve and Quit, Quit highlighted; Quit exits 1 with no commit', async () => {
      const p = project()
      usual()
      const t = fakeTerminal('Quit')
      const head = p.git('rev-parse', 'HEAD')
      const ran = await cli(p.dir, ['implement'], t.terminal)
      expect(t.menus.map((m) => [m.question, m.choices, m.initial])).toEqual([['What next?', ['Approve', 'Quit'], 1]])
      expect(p.git('rev-parse', 'HEAD')).toBe(head)
      expect(ran.code).toBe(1)
    })

    it('[REPAIR-3][REPAIR-5] Approve commits the repaired criteria, tests and accepted gaps, signed, without the code, and exits 0', async () => {
      const p = project()
      usual()
      const head = p.git('rev-parse', 'HEAD')
      const ran = await cli(p.dir, ['implement'], fakeTerminal('Approve').terminal)
      expect(ran.code).toBe(0)
      expect(p.git('rev-parse', 'HEAD^')).toBe(head)
      const signers = join(tempDir('proof-first-signers-'), 'allowed')
      writeFileSync(signers, `approver namespaces="git" ${key('approver').pub}\n`)
      expect(p.git('-c', `gpg.ssh.allowedSignersFile=${signers}`, 'log', '-1', '--format=%G?')).toBe('G')
      expect(p.git('log', '-1', '--format=%B')).toMatch(/^Approve criteria and tests\n\nProof-Approved: [0-9a-f]+/)
      expect(p.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([GAPS, 'proof/criteria/add.md', 'test/run.mjs'])
      expect(p.git('status', '--porcelain=v1')).toContain(' M src/add.js')
    })
  })

  describe('still below the threshold', () => {
    it('[REPAIR-4] asks What next? with Accept as gaps, Request a revision and Quit, Quit highlighted, with no gaps file or approval command', async () => {
      const p = project(short)
      usual()
      const t = fakeTerminal('Quit')
      const head = p.git('rev-parse', 'HEAD')
      const ran = await cli(p.dir, ['implement'], t.terminal)
      expect(ran.stdout).toContain('Mutation score after repair: 60% (threshold 80%)')
      expect(ran.stdout).toContain('src/add.js:1 BlockStatement: {')
      expect(t.menus.map((m) => [m.question, m.choices, m.initial])).toEqual([['What next?', ['Accept as gaps', 'Request a revision', 'Quit'], 2]])
      expect(existsSync(join(p.dir, GAPS))).toBe(false)
      expect(ran.stdout).not.toContain('Proof-Approved')
      expect(p.git('rev-parse', 'HEAD')).toBe(head)
      expect(ran.code).toBe(1)
    })

    it('[REPAIR-4][REPAIR-5] without a terminal it is the same as Quit', async () => {
      const p = project(short)
      usual()
      const ran = await cli(p.dir, ['implement'])
      expect(existsSync(join(p.dir, GAPS))).toBe(false)
      expect(ran.stdout).not.toContain('Proof-Approved')
      expect(ran.code).toBe(1)
    })

    it('[REPAIR-4][REPAIR-5] Accept as gaps writes every surviving mutant and makes the signed commit, then exits 0', async () => {
      const p = project(short)
      usual()
      const head = p.git('rev-parse', 'HEAD')
      const ran = await cli(p.dir, ['implement'], fakeTerminal('Accept as gaps').terminal)
      expect(ran.code).toBe(0)
      expect(gaps(p.dir)).toEqual([
        { file: 'src/add.js', mutator: 'OperandSwap', code: 'a + b', replacement: 'b + a' },
        { file: 'src/add.js', mutator: 'BlockStatement', code: '{\n  return a + b\n}', replacement: '{}' },
      ])
      expect(p.git('rev-parse', 'HEAD^')).toBe(head)
      expect(p.git('show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual([GAPS, 'proof/criteria/add.md', 'test/run.mjs'])
    })

    it('[REPAIR-4] Request a revision runs one more test-writer session with the note and the survivors, then runs mutation and asks again', async () => {
      const marker = join(tempDir('proof-first-marker-'), 'ran.txt')
      const p = project(short, marker)
      const fake = usual()
      editorWriting('Catch the empty block too.\n')
      const t = fakeTerminal('Request a revision', 'Quit')
      await cli(p.dir, ['implement'], t.terminal)
      expect(roles(fake)).toEqual(['implementer', 'reviewer', 'test-writer', 'test-writer'])
      const revision = fake.calls()[3]!
      expect(revision.prompt).toContain('Catch the empty block too.')
      expect(revision.prompt).toContain('src/add.js:2 OperandSwap: a + b → b + a')
      expect(readFileSync(marker, 'utf8')).toBe('ran\nran\nran\n')
      expect(t.asked).toEqual(['What next?', 'What next?'])
    })
  })
})

