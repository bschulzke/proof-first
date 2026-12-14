// End-to-end checks: each test builds a small git repository with the
// fixture project and runs the whole check on it, as CI would.

import { afterEach, describe, expect, it } from 'vitest'
import { CheckError, hashAt, runCheck } from '../src/check.js'
import type { CheckReport, Finding } from '../src/types.js'
import { WRONG, CONFIG, CRITERIA, type Fixture, IMPLEMENTATION, RUNNER, STUB, defaultProtected, key, repoState, runner, settings, story } from './helpers/fixture.js'

const made: Fixture[] = []
afterEach(() => {
  for (const fixture of made.splice(0)) fixture.cleanup()
})

function make(...args: Parameters<typeof story>) {
  const s = story(...args)
  made.push(s.fixture)
  return s
}

async function check(s: ReturnType<typeof story>, head: string = s.head): Promise<CheckReport> {
  return runCheck({ repo: s.fixture.dir, base: s.base, head })
}

const rules = (findings: Finding[]) => [...new Set(findings.map((f) => f.rule))].sort()
const about = (findings: Finding[], rule: string) => findings.filter((f) => f.rule === rule).map((f) => f.message)

/** A canned mutation tool: writes this report wherever the settings say. */
const mutationTool = (files: Record<string, string[]>) =>
  `import { mkdirSync, writeFileSync } from 'node:fs'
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
const withMutation = (extra: Record<string, unknown> = {}) =>
  settings({ mutation: { command: 'node tools/mutate.mjs', report: 'reports/mutation.json', threshold: 80 }, ...extra })

describe('a change that does everything right', () => {
  // The control for every check that could report too much: a change that
  // follows every rule must get no findings at all.
  it('[RUN-1][JUNIT-2][TRACE-1][TRACE-2][TRACE-3][RED-1][RED-2][APPROVE-1][APPROVE-2][APPROVE-3][APPROVE-4][GREEN-1][GREEN-2][BASE-1] has no findings', async () => {
    const report = await check(make())
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check)).not.toContain('red')
    expect(report.skipped.map((x) => x.check)).not.toContain('approval')
  })

  it('[RUN-1][CLI-1] checks the head it is given, not HEAD', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': WRONG.subtract })
    s.fixture.commit('Break adding after the checked commit')
    const report = await check(s, s.head)
    expect(report.findings).toEqual([])
  })

  it('[RUN-1] ignores staged changes', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': WRONG.subtract })
    s.fixture.git('add', 'src/add.js')
    expect((await check(s)).findings).toEqual([])
  })

  it('[RUN-1][JUNIT-2] gives the test command a results path outside the copy, with no file there yet', async () => {
    const guard = [
      "const p = require('path'), fs = require('fs'), f = process.env.PROOF_FIRST_JUNIT;",
      "const rel = p.relative(fs.realpathSync(process.cwd()), p.resolve(f));",
      "if (!f || fs.existsSync(f) || !(rel.startsWith('..') || p.isAbsolute(rel))) process.exit(0);",
      "require('child_process').execSync('node test/run.mjs', { stdio: 'inherit' });",
    ].join(' ')
    const s = make({ config: settings({ tests: { command: `node -e "${guard.replace(/"/g, '\\"')}"` } }) })
    expect((await check(s)).findings).toEqual([])
  })

  it('[JUNIT-2] a results file committed to the repository does not count', async () => {
    const passing = '<testsuites><testsuite name="add"><testcase name="[ADD-1] adds two numbers"/><testcase name="[ADD-1] adds negatives"/></testsuite></testsuites>'
    const s = make({
      config: settings({ tests: { command: 'node -e "process.exit(0)"' } }),
      files: { 'junit.xml': passing, 'results.xml': passing, 'test-results.xml': passing, 'reports/junit.xml': passing },
    })
    expect(rules((await check(s)).findings)).toContain('JUNIT-2')
  })

  it('[RUN-1] ignores the exit code of the test command', async () => {
    const report = await check(make({ config: settings({ tests: { command: 'node test/run.mjs; exit 3' } }) }))
    expect(report.findings).toEqual([])
  })

  it('[RUN-1] runs the tests on the commits, not on uncommitted files', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': WRONG['always-five'] })
    const report = await check(s)
    expect(report.findings).toEqual([])
  })
})

describe('test results', () => {
  it('[JUNIT-2] a test command that writes no results is a finding', async () => {
    const report = await check(make({ config: settings({ tests: { command: 'node -e "process.exit(0)"' } }) }))
    expect(rules(report.findings)).toContain('JUNIT-2')
  })

  it('[JUNIT-2] a test command that writes unreadable results is a finding', async () => {
    const command = `node -e "require('fs').writeFileSync(process.env.PROOF_FIRST_JUNIT, 'not xml')"`
    const report = await check(make({ config: settings({ tests: { command } }) }))
    expect(rules(report.findings)).toContain('JUNIT-2')
  })
})

describe('traceability', () => {
  it('[TRACE-2] a test at head with no criterion tag is a finding', async () => {
    const report = await check(
      make({
        cases: [
          ['[ADD-1] adds two numbers', 2, 3, 5],
          ['[ADD-1] adds negatives', -2, -3, -5],
          ['adds zero', 0, 0, 0],
        ],
      }),
    )
    expect(about(report.findings, 'TRACE-2').some((m) => m.includes('adds zero'))).toBe(true)
  })

  it('[TRACE-1] a criterion with no test is a finding', async () => {
    const report = await check(make({ files: { 'proof/criteria/add.md': CRITERIA + '\n## ADD-2: Adding zero\n\n0 plus 0 is 0.\n' } }))
    expect(about(report.findings, 'TRACE-1').some((m) => m.includes('ADD-2'))).toBe(true)
  })

  it('[TRACE-3] a test naming an unknown criterion is a finding', async () => {
    const report = await check(
      make({
        cases: [
          ['[ADD-1] adds two numbers', 2, 3, 5],
          ['[ADD-1][ADD-9] adds negatives', -2, -3, -5],
        ],
      }),
    )
    expect(about(report.findings, 'TRACE-3').some((m) => m.includes('ADD-9'))).toBe(true)
  })
})

describe('before implementation', () => {
  it('[RED-1] a test that already passes on the approved commit is a finding', async () => {
    const report = await check(make({ stub: IMPLEMENTATION }))
    const red = about(report.findings, 'RED-1')
    expect(red.some((m) => m.includes('[ADD-1] adds two numbers'))).toBe(true)
    expect(red.some((m) => m.includes('[ADD-1] adds negatives'))).toBe(true)
  })

  it('[RED-2] a test that fails because the code is missing is a finding', async () => {
    const report = await check(make({ stub: null }))
    const red = about(report.findings, 'RED-2')
    expect(red.some((m) => m.includes('[ADD-1] adds two numbers'))).toBe(true)
    expect(rules(report.findings)).not.toContain('RED-1')
  })

  it('[RED-2] failures from the stub are fine', async () => {
    const report = await check(make())
    expect(rules(report.findings)).not.toContain('RED-2')
  })

  it('[RED-1] the red run uses the approved commit, not head', async () => {
    const report = await check(make())
    expect(rules(report.findings)).not.toContain('RED-1')
  })
})

describe('the repository', () => {
  it('[CLEAN-1] a check leaves the working tree, index, branch and worktrees as they were', async () => {
    const s = make()
    s.fixture.write({ 'notes.txt': 'scratch\n', 'README.md': '# Adding, edited\n' })
    s.fixture.git('add', 'README.md')
    s.fixture.write({ 'src/add.js': WRONG.subtract })
    const before = repoState(s.fixture)
    await check(s)
    expect(repoState(s.fixture)).toEqual(before)
  })

  it('[CLEAN-1] a check leaves tags, the stash and git settings as they were', async () => {
    const s = make()
    s.fixture.git('tag', 'v1', s.base)
    s.fixture.write({ 'README.md': '# Stashed\n' })
    s.fixture.git('stash', 'push', '-q', '-m', 'wip')
    const before = repoState(s.fixture)
    await check(s)
    expect(repoState(s.fixture)).toEqual(before)
  })

  it('[CLEAN-1] a check that finds problems also leaves everything as it was', async () => {
    const s = make({ stub: null })
    const before = repoState(s.fixture)
    await check(s)
    expect(repoState(s.fixture)).toEqual(before)
  })
})

describe('approval', () => {
  it('[APPROVE-1] an unsigned approval commit is a finding naming it', async () => {
    const s = make({ approvals: [{ sign: false }] })
    const report = await check(s)
    expect(about(report.findings, 'APPROVE-1').some((m) => m.includes(s.approval) || m.includes(s.approval.slice(0, 7)))).toBe(true)
  })

  it('[APPROVE-1] an approval signed by a key not in approvers is a finding', async () => {
    const report = await check(make({ approvals: [{ sign: 'stranger' }] }))
    expect(rules(report.findings)).toContain('APPROVE-1')
  })

  it('[APPROVE-1] the most recent approval counts', async () => {
    expect(rules((await check(make({ approvals: [{ sign: 'stranger' }, {}] }))).findings)).not.toContain('APPROVE-1')
    expect(rules((await check(make({ approvals: [{}, { sign: 'stranger' }] }))).findings)).toContain('APPROVE-1')
  })

  it('[APPROVE-1][APPROVE-4] an approval from before base does not count', async () => {
    const s = make()
    s.fixture.write({ 'test/run.mjs': RUNNER + '// more\n' })
    const next = s.fixture.commit('Change a test without approval')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toContain('APPROVE-4')
    expect(report.skipped.map((x) => x.check)).toContain('red')
  })

  it('[APPROVE-1][APPROVE-4] an approval on another branch does not count', async () => {
    const s = make({ approvals: [] })
    s.fixture.git('checkout', '-q', '-b', 'side', s.head)
    s.fixture.approve()
    s.fixture.git('checkout', '-q', 'main')
    expect(rules((await check(s)).findings)).toContain('APPROVE-4')
  })

  it('[APPROVE-1] a key listed only in the head settings does not count', async () => {
    const report = await check(
      make({
        config: settings({ approvers: [key('approver').pub] }),
        files: { [CONFIG]: JSON.stringify(settings({ approvers: [key('stranger').pub] })) },
        approvals: [{ sign: 'stranger' }],
      }),
    )
    expect(rules(report.findings)).toContain('APPROVE-1')
  })

  it('[APPROVE-2] an approval with the wrong hash is a finding', async () => {
    const report = await check(make({ approvals: [{ hash: '0'.repeat(64) }] }))
    expect(rules(report.findings)).toContain('APPROVE-2')
  })

  it('[APPROVE-2] the right hash is the one defined in the criteria', async () => {
    const s = make()
    const report = await check(s)
    expect(rules(report.findings)).not.toContain('APPROVE-2')
    expect(await hashAt(s.fixture.dir, s.approval)).toBe(s.fixture.hash(s.approval))
  })

  it('[APPROVE-2] files in protectedPaths are part of the approval hash', async () => {
    const config = settings({ protectedPaths: ['src/types.js'] })
    const files = { 'src/types.js': 'export const types = 1\n' }
    const right = await check(make({ config, files, isProtected: (p) => defaultProtected(p) || p === 'src/types.js' }))
    expect(rules(right.findings)).not.toContain('APPROVE-2')
    const wrong = await check(make({ config, files }))
    expect(rules(wrong.findings)).toContain('APPROVE-2')
  })

  it.each([
    ['the settings file', CONFIG, JSON.stringify(settings({ protectedPaths: ['src/types.js'] }))],
    ['a new test file', 'test/more.mjs', '// more\n'],
  ])('[APPROVE-3] %s changed after approval is a finding naming it', async (_what, file, content) => {
    const report = await check(make({ after: { [file]: content } }))
    expect(about(report.findings, 'APPROVE-3').some((m) => m.includes(file))).toBe(true)
  })

  it('[APPROVE-3] a protected file removed after approval is a finding naming it', async () => {
    const s = make({ files: { 'test/extra.mjs': '// extra\n' } })
    s.fixture.remove('test/extra.mjs')
    const next = s.fixture.commit('Remove a test')
    const report = await check(s, next)
    expect(about(report.findings, 'APPROVE-3').some((m) => m.includes('test/extra.mjs'))).toBe(true)
  })

  it('[APPROVE-3] only the changed file is named', async () => {
    const report = await check(make({ after: { 'test/more.mjs': '// more\n' } }))
    const changed = about(report.findings, 'APPROVE-3')
    expect(changed).toHaveLength(1)
    expect(changed[0]).not.toContain('test/run.mjs')
    expect(changed[0]).not.toContain('proof/criteria/add.md')
  })

  it('[APPROVE-3] a test changed after approval is a finding naming it', async () => {
    const extra = RUNNER.replace('["[ADD-1] adds negatives",-2,-3,-5]', '["[ADD-1] adds negatives",-2,-3,-5],["[ADD-1] adds zero",0,0,0]')
    expect(extra).not.toBe(RUNNER)
    const report = await check(make({ after: { 'test/run.mjs': extra } }))
    expect(about(report.findings, 'APPROVE-3').some((m) => m.includes('test/run.mjs'))).toBe(true)
  })

  it('[APPROVE-3] a criterion changed after approval is a finding naming it', async () => {
    const report = await check(make({ after: { 'proof/criteria/add.md': '## ADD-1: Adding\n\nAnything goes.\n' } }))
    expect(about(report.findings, 'APPROVE-3').some((m) => m.includes('proof/criteria/add.md'))).toBe(true)
  })

  it('[APPROVE-4] protected changes with no approval commit are a finding', async () => {
    const report = await check(make({ approvals: [] }))
    expect(rules(report.findings)).toContain('APPROVE-4')
  })

  it('[APPROVE-4] no approvers is reported even with no approval commit', async () => {
    const report = await check(make({ config: { tests: { command: 'node test/run.mjs' } }, approvals: [] }))
    expect(about(report.findings, 'APPROVE-4').some((m) => /approvers/.test(m))).toBe(true)
  })

  it('[APPROVE-4] no approvers in the settings is a finding saying so', async () => {
    const report = await check(make({ config: { tests: { command: 'node test/run.mjs' } } }))
    expect(about(report.findings, 'APPROVE-4').some((m) => /approvers/.test(m))).toBe(true)
  })
})

describe('changes that leave protected files alone', () => {
  it('[SHORT-1] skip approval and red, and say so', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': 'export function add(a, b) {\n  return b + a\n}\n', 'README.md': '# Adding numbers\n' })
    const next = s.fixture.commit('Tidy adding')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check).sort()).toEqual(expect.arrayContaining(['approval', 'red']))
    expect(report.skipped.map((x) => x.check)).not.toContain('green')
  })

  it.each([
    ['a criterion', 'proof/criteria/add.md', CRITERIA + '\nOne more example: 1 plus 1 is 2.\n'],
    ['the settings file', CONFIG, JSON.stringify(settings({ protectedPaths: ['src/types.js'] }))],
  ])('[SHORT-1] a change to only %s still needs approval', async (_what, file, content) => {
    const s = make()
    s.fixture.write({ [file]: content })
    const next = s.fixture.commit('Change a protected file')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toContain('APPROVE-4')
    expect(report.skipped.map((x) => x.check)).not.toContain('approval')
  })

  it('[SHORT-1] looks at every commit in the change, not only the last', async () => {
    const s = make()
    s.fixture.write({ 'test/run.mjs': RUNNER + '// more\n' })
    s.fixture.commit('Change a test')
    s.fixture.write({ 'README.md': '# Adding numbers\n' })
    const next = s.fixture.commit('Tidy the readme')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toContain('APPROVE-4')
  })

  it('[SHORT-1][MUT-1] still run mutation testing', async () => {
    const s = make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'] }) } })
    s.fixture.write({ 'src/add.js': 'export function add(a, b) {\n  return b + a\n}\n', 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Survived', 'Killed'] }) })
    const next = s.fixture.commit('Tidy adding')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toEqual(['MUT-1'])
  })

  it('[SHORT-1][GREEN-1] still run the tests', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': WRONG.subtract })
    const next = s.fixture.commit('Break adding')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toEqual(['GREEN-1'])
  })
})

describe('after implementation', () => {
  it('[GREEN-1] a failing test at head is a finding naming it', async () => {
    const report = await check(make({ implementation: STUB }))
    const green = about(report.findings, 'GREEN-1')
    expect(green.some((m) => m.includes('[ADD-1] adds two numbers'))).toBe(true)
    expect(green.some((m) => m.includes('[ADD-1] adds negatives'))).toBe(true)
  })

  it('[GREEN-1] a run with no tests at all is a finding', async () => {
    const s = make({
      config: settings({ tests: { command: 'node tools/run.mjs' } }),
      files: { 'tools/run.mjs': RUNNER },
    })
    s.fixture.write({
      'tools/run.mjs': `import { writeFileSync } from 'node:fs'\nwriteFileSync(process.env.PROOF_FIRST_JUNIT, '<testsuites><testsuite name="none"/></testsuites>')\n`,
    })
    const next = s.fixture.commit('Run no tests')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(rules(report.findings)).toContain('GREEN-1')
  })
})

describe('mutation testing', () => {
  it('[MUT-1] a score at the threshold passes', async () => {
    const report = await check(
      make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Killed', 'Timeout', 'Killed', 'Survived'] }) } }),
    )
    expect(report.findings).toEqual([])
  })

  it('[MUT-1] a score below the threshold is a finding with the score', async () => {
    const report = await check(
      make({
        config: withMutation(),
        after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Survived', 'Survived', 'Killed'], 'src/old.js': ['Killed'] }) },
      }),
    )
    const mut = about(report.findings, 'MUT-1')
    expect(mut).toHaveLength(1)
    expect(mut[0]).toContain('50')
  })

  it('[MUT-1] a missing report is a finding', async () => {
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': 'process.exit(0)\n' } }))
    expect(rules(report.findings)).toContain('MUT-1')
  })

  it('[MUT-1] a score just under the threshold is not rounded up', async () => {
    const statuses = [...Array(199).fill('Killed'), ...Array(51).fill('Survived')]
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': statuses }) } }))
    expect(rules(report.findings)).toContain('MUT-1')
  })

  it('[MUT-1] a report committed to the repository does not count', async () => {
    const passing = JSON.stringify({ schemaVersion: '2', thresholds: { high: 80, low: 60 }, files: { 'src/add.js': { language: 'javascript', source: '', mutants: [{ id: '1', mutatorName: 'x', status: 'Killed' }] } } })
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': 'process.exit(0)\n', 'reports/mutation.json': passing } }))
    expect(rules(report.findings)).toContain('MUT-1')
  })

  it('[MUT-1] mutation testing runs on head, not on uncommitted files', async () => {
    const s = make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Survived', 'Survived'] }) } })
    s.fixture.write({ 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed'] }) })
    expect(rules((await check(s)).findings)).toContain('MUT-1')
  })

  it('[MUT-2] a changed file with no mutants is a finding', async () => {
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': [] }) } }))
    expect(rules(report.findings)).toContain('MUT-2')
  })

  it('[MUT-2] changed files whose mutants all go uncounted are a finding', async () => {
    const report = await check(
      make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Ignored', 'CompileError'] }) } }),
    )
    expect(rules(report.findings)).toContain('MUT-2')
  })

  it('[MUT-2] no changed file in the report skips mutation and says so', async () => {
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': mutationTool({ 'src/old.js': ['Survived'] }) } }))
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check)).toContain('mutation')
  })
})

describe('accepted gaps', () => {
  /** A tool that reports 3 caught and one surviving ArithmeticOperator mutant on `a + b` in src/add.js, wherever src/add.js has it. */
  const survivor = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
const source = readFileSync('src/add.js', 'utf8')
const at = source.indexOf('a + b')
const point = (i) => { const lines = source.slice(0, i).split('\\n'); return { line: lines.length, column: lines[lines.length - 1].length + 1 } }
const killed = (id) => ({ id, mutatorName: 'x', status: 'Killed', location: { start: { line: 1, column: 1 }, end: { line: 1, column: 2 } } })
mkdirSync('reports', { recursive: true })
writeFileSync('reports/mutation.json', JSON.stringify({
  schemaVersion: '2',
  thresholds: { high: 80, low: 60 },
  files: { 'src/add.js': { language: 'javascript', source, mutants: [killed('0'), killed('1'), killed('2'),
    { id: '3', mutatorName: 'ArithmeticOperator', replacement: 'a - b', status: 'Survived', location: { start: point(at), end: point(at + 5) } }] } },
}))
`
  const GAPS = 'proof/criteria/accepted-mutants.json'
  const gap = (extra: Record<string, unknown> = {}) => JSON.stringify([{ file: 'src/add.js', mutator: 'ArithmeticOperator', code: 'a + b', replacement: 'a - b', ...extra }]) + '\n'

  it('[MUT-3] a surviving mutant listed as an accepted gap counts as neither caught nor missed', async () => {
    const report = await check(make({ config: withMutation(), files: { [GAPS]: gap() }, after: { 'tools/mutate.mjs': survivor } }))
    expect(report.findings).toEqual([])
  })

  it('[MUT-3] a gap stays accepted when lines are added above it', async () => {
    const moved = '// Adding, for the calculator.\n// Two numbers in, their sum out.\n' + IMPLEMENTATION
    const report = await check(make({ config: withMutation(), files: { [GAPS]: gap() }, implementation: moved, after: { 'tools/mutate.mjs': survivor } }))
    expect(report.findings).toEqual([])
  })

  it.each([
    ['another mutator', { mutator: 'BlockStatement' }],
    ['another replacement', { replacement: 'a * b' }],
    ['other code', { code: 'a - b' }],
    ['another file', { file: 'src/old.js' }],
  ])('[MUT-3] a gap that matches on all but %s still leaves the mutant missed', async (_, extra) => {
    const report = await check(make({ config: withMutation(), files: { [GAPS]: gap(extra) }, after: { 'tools/mutate.mjs': survivor } }))
    expect(about(report.findings, 'MUT-1')[0]).toContain('75')
  })

  it('[MUT-3] without the file, the survivor counts as missed', async () => {
    const report = await check(make({ config: withMutation(), after: { 'tools/mutate.mjs': survivor } }))
    expect(about(report.findings, 'MUT-1')[0]).toContain('75')
  })
})

describe('where the rules come from', () => {
  it('[BASE-1] settings loosened in the change do not judge it', async () => {
    const loosened = withMutation({ mutation: { command: 'node tools/mutate.mjs', report: 'reports/mutation.json', threshold: 0 } })
    const report = await check(
      make({
        config: withMutation(),
        files: { [CONFIG]: JSON.stringify(loosened) },
        after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Survived'] }) },
      }),
    )
    expect(rules(report.findings)).toContain('MUT-1')
  })

  it('[BASE-1] with no settings at base, the head settings are used and the report says so', async () => {
    const report = await check(make({ config: null, files: { [CONFIG]: JSON.stringify(settings()) } }))
    expect(report.findings).toEqual([])
    expect(report.notes.some((n) => n.includes(CONFIG))).toBe(true)
  })

  it('[BASE-1] a red setting loosened in the change does not judge it', async () => {
    const report = await check(
      make({ stub: null, files: { [CONFIG]: JSON.stringify(settings({ red: { failureTypes: ['AssertionError', 'Error'] } })) } }),
    )
    expect(rules(report.findings)).toContain('RED-2')
  })

  it('[BASE-1] a mutation threshold lowered in the change does not judge it', async () => {
    const report = await check(
      make({
        config: withMutation(),
        files: { [CONFIG]: JSON.stringify(withMutation({ mutation: { command: 'node tools/mutate.mjs', report: 'reports/mutation.json', threshold: 10 } })) },
        after: { 'tools/mutate.mjs': mutationTool({ 'src/add.js': ['Killed', 'Survived'] }) },
      }),
    )
    expect(rules(report.findings)).toContain('MUT-1')
  })

  it('[BASE-1] protected paths dropped in the change still count', async () => {
    const report = await check(
      make({
        config: settings({ protectedPaths: ['src/types.js'] }),
        files: { 'src/types.js': 'export const types = 1\n', [CONFIG]: JSON.stringify(settings()) },
        isProtected: (p) => defaultProtected(p) || p === 'src/types.js',
        after: { 'src/types.js': 'export const types = 2\n' },
      }),
    )
    expect(about(report.findings, 'APPROVE-3').some((m) => m.includes('src/types.js'))).toBe(true)
  })

  it('[BASE-1] unreadable settings at base stop the check even when head has good ones', async () => {
    const s = make({ configText: '{ not json', files: { [CONFIG]: JSON.stringify(settings()) } })
    await expect(check(s)).rejects.toBeInstanceOf(CheckError)
  })

  it('[BASE-1] settings at base that cannot be read stop the check', async () => {
    const s = make()
    s.fixture.write({ [CONFIG]: '{ not json' })
    const broken = s.fixture.commit('Break the settings')
    await expect(runCheck({ repo: s.fixture.dir, base: broken, head: broken })).rejects.toBeInstanceOf(CheckError)
  })
})

describe('refs', () => {
  it('[CLI-1] a missing ref stops the check', async () => {
    const s = make()
    await expect(runCheck({ repo: s.fixture.dir, base: 'no-such-ref', head: s.head })).rejects.toBeInstanceOf(CheckError)
  })

  it('[CLI-1] head defaults to HEAD', async () => {
    const s = make({ implementation: STUB })
    const report = await runCheck({ repo: s.fixture.dir, base: s.base })
    expect(rules(report.findings)).toContain('GREEN-1')
  })

  it('[CLI-2] the hash at HEAD is the approval hash of the protected files', async () => {
    const s = make()
    expect(await hashAt(s.fixture.dir)).toBe(s.fixture.hash('HEAD'))
  })

  it('[CLI-2] the hash ignores changes that are not committed', async () => {
    const s = make()
    const committed = s.fixture.hash('HEAD')
    s.fixture.write({ 'test/run.mjs': RUNNER + '// edited\n', 'test/new.mjs': '// new\n' })
    s.fixture.git('add', 'test/new.mjs')
    expect(await hashAt(s.fixture.dir)).toBe(committed)
  })
})

/**
 * The fixture's runner, reading which tests to leave out from runner.json at
 * the project's root: app code, like a Vitest config an init'd project
 * doesn't protect. The tests themselves never change.
 */
const EXCLUDING_RUNNER = runner([
  ['[ADD-1] adds two numbers', 2, 3, 5],
  ['[ADD-1] adds negatives', -2, -3, -5],
  ['[ADD-1] adds zero', 0, 4, 4],
])
  .replace('const cases = ', "import { existsSync, readFileSync } from 'node:fs'\nconst exclude = existsSync('runner.json') ? JSON.parse(readFileSync('runner.json', 'utf8')).exclude : []\nconst cases = ")
  .replace('of cases)', 'of cases.filter(([name]) => !exclude.includes(name)))')

/** Gets 2 plus 3 and 0 plus 4 right, and -2 plus -3 wrong. */
const ONLY_POSITIVES = 'export function add(a, b) {\n  return Math.abs(a) + Math.abs(b)\n}\n'

describe('tests that stop running after approval', () => {
  it('[GREEN-2] a test that failed on the approved commit and does not run at head is a finding naming it', async () => {
    const report = await check(
      make({
        files: { 'test/run.mjs': EXCLUDING_RUNNER, 'runner.json': '{"exclude": []}\n' },
        implementation: ONLY_POSITIVES,
        after: { 'runner.json': '{"exclude": ["[ADD-1] adds negatives"]}\n' },
      }),
    )
    expect(rules(report.findings)).toEqual(['GREEN-2'])
    const missing = about(report.findings, 'GREEN-2')
    expect(missing).toHaveLength(1)
    expect(missing[0]).toContain('[ADD-1] adds negatives')
  })

  it('[GREEN-2] reports every test that stopped running, and only those', async () => {
    const report = await check(
      make({
        files: { 'test/run.mjs': EXCLUDING_RUNNER, 'runner.json': '{"exclude": []}\n' },
        implementation: 'export function add(a, b) {\n  return 5\n}\n',
        after: { 'runner.json': '{"exclude": ["[ADD-1] adds negatives", "[ADD-1] adds zero"]}\n' },
      }),
    )
    const missing = about(report.findings, 'GREEN-2')
    expect(missing).toHaveLength(2)
    expect(missing.some((m) => m.includes('[ADD-1] adds negatives'))).toBe(true)
    expect(missing.some((m) => m.includes('[ADD-1] adds zero'))).toBe(true)
    expect(missing.some((m) => m.includes('[ADD-1] adds two numbers'))).toBe(false)
  })

  it('[GREEN-2] names a test that stopped running even when another test also fails at head', async () => {
    const report = await check(
      make({
        files: { 'test/run.mjs': EXCLUDING_RUNNER, 'runner.json': '{"exclude": []}\n' },
        implementation: 'export function add(a, b) {\n  return 4\n}\n',
        after: { 'runner.json': '{"exclude": ["[ADD-1] adds negatives"]}\n' },
      }),
    )
    expect(rules(report.findings)).toEqual(['GREEN-1', 'GREEN-2'])
    expect(about(report.findings, 'GREEN-2')).toHaveLength(1)
    expect(about(report.findings, 'GREEN-2')[0]).toContain('[ADD-1] adds negatives')
  })

  it('[GREEN-2] a test that still runs at head but is skipped is a GREEN-1 finding, not GREEN-2', async () => {
    const skipping = EXCLUDING_RUNNER.replace(
      "out.push('<testcase name=\"' + esc(name) + '\"/>')",
      "out.push(name === '[ADD-1] adds zero' && existsSync('skip-zero') ? '<testcase name=\"' + esc(name) + '\"><skipped/></testcase>' : '<testcase name=\"' + esc(name) + '\"/>')",
    )
    expect(skipping).not.toBe(EXCLUDING_RUNNER)
    const report = await check(
      make({
        files: { 'test/run.mjs': skipping, 'runner.json': '{"exclude": []}\n' },
        after: { 'skip-zero': '\n' },
      }),
    )
    expect(rules(report.findings)).toEqual(['GREEN-1'])
    expect(about(report.findings, 'GREEN-1').some((m) => m.includes('[ADD-1] adds zero'))).toBe(true)
  })
})
