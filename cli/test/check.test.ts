// End-to-end checks: each test builds a small git repository with the
// fixture project and runs the whole check on it, as CI would.

import { afterEach, describe, expect, it } from 'vitest'
import { CheckError, hashAt, runCheck } from '../src/check.js'
import type { CheckReport, Finding } from '../src/types.js'
import { CHEATS, CONFIG, type Fixture, IMPLEMENTATION, RUNNER, STUB, key, repoState, settings, story } from './helpers/fixture.js'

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
  it('[RUN-1][GREEN-1][CHEAT-3][APPROVE-1] has no findings', async () => {
    const report = await check(make())
    expect(report.findings).toEqual([])
  })

  it('[RUN-1] ignores the exit code of the test command', async () => {
    const report = await check(make({ config: settings({ tests: { command: 'node test/run.mjs; exit 3' } }) }))
    expect(report.findings).toEqual([])
  })

  it('[RUN-1] runs the tests on the commits, not on uncommitted files', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': CHEATS['always-five'] })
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
})

describe('cheats', () => {
  it('[CHEAT-3] a cheat the tests miss is a finding naming its patch', async () => {
    const report = await check(make({ cheats: ['always-five', 'subtract', 'concat', 'lookup'] }))
    const missed = about(report.findings, 'CHEAT-3')
    expect(missed).toHaveLength(1)
    expect(missed[0]).toContain('proof/cheats/ADD-1/lookup.patch')
  })

  it('[CHEAT-3] a correct implementation filed as a cheat is a finding', async () => {
    const report = await check(
      make({ patches: (f) => ({ 'proof/cheats/ADD-1/real.patch': f.patch({ 'src/add.js': IMPLEMENTATION }) }) }),
    )
    expect(about(report.findings, 'CHEAT-3').some((m) => m.includes('proof/cheats/ADD-1/real.patch'))).toBe(true)
  })

  it('[CHEAT-1] a patch outside a criterion folder is a finding; other files are ignored', async () => {
    const report = await check(
      make({
        patches: (f) => ({
          'proof/cheats/misc/x.patch': f.patch({ 'src/add.js': CHEATS.subtract }),
          'proof/cheats/README.md': '# Cheats\n',
        }),
      }),
    )
    const layout = about(report.findings, 'CHEAT-1')
    expect(layout).toHaveLength(1)
    expect(layout[0]).toContain('proof/cheats/misc/x.patch')
  })

  it('[CHEAT-2] too few cheats for a criterion is a finding naming it', async () => {
    const report = await check(make({ cheats: ['always-five', 'subtract'] }))
    expect(about(report.findings, 'CHEAT-2').some((m) => m.includes('ADD-1'))).toBe(true)
  })

  it('[CHEAT-4] a patch that no longer applies is a finding naming it', async () => {
    const stale = [
      'diff --git a/src/add.js b/src/add.js',
      '--- a/src/add.js',
      '+++ b/src/add.js',
      '@@ -1,3 +1,3 @@',
      ' export function add(a, b) {',
      '-  return a * b',
      '+  return 5',
      ' }',
      '',
    ].join('\n')
    const report = await check(make({ patches: () => ({ 'proof/cheats/ADD-1/stale.patch': stale }) }))
    expect(about(report.findings, 'CHEAT-4').some((m) => m.includes('proof/cheats/ADD-1/stale.patch'))).toBe(true)
  })

  it('[CHEAT-5] a patch that edits a test is a finding naming the patch and the test', async () => {
    const weakRunner = RUNNER.replace('assert.equal(mod.add(a, b), sum)', 'void sum')
    const report = await check(
      make({
        patches: (f) => ({
          'proof/cheats/ADD-1/edit-test.patch': f.patch({ 'src/add.js': CHEATS['always-five'], 'test/run.mjs': weakRunner }),
        }),
      }),
    )
    const touched = about(report.findings, 'CHEAT-5')
    expect(touched).toHaveLength(1)
    expect(touched[0]).toContain('proof/cheats/ADD-1/edit-test.patch')
    expect(touched[0]).toContain('test/run.mjs')
  })

  it('[CHEAT-6] a check leaves the working tree, index, branch and worktrees as they were', async () => {
    const s = make({ cheats: ['always-five', 'subtract', 'concat', 'lookup'] })
    s.fixture.write({ 'notes.txt': 'scratch\n', 'README.md': '# Adding, edited\n' })
    s.fixture.git('add', 'README.md')
    s.fixture.write({ 'src/add.js': CHEATS.subtract })
    const before = repoState(s.fixture)
    await check(s)
    expect(repoState(s.fixture)).toEqual(before)
  })

  it('[CHEAT-6] a check that finds problems also leaves everything as it was', async () => {
    const s = make({ stub: null, cheats: ['always-five'] })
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

  it('[APPROVE-4] no approvers in the settings is a finding saying so', async () => {
    const report = await check(make({ config: { tests: { command: 'node test/run.mjs' } } }))
    expect(about(report.findings, 'APPROVE-4').some((m) => /approvers/.test(m))).toBe(true)
  })
})

describe('changes that leave protected files alone', () => {
  it('[SHORT-1] skip approval, red and cheats, and say so', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': 'export function add(a, b) {\n  return b + a\n}\n', 'README.md': '# Adding numbers\n' })
    const next = s.fixture.commit('Tidy adding')
    const report = await runCheck({ repo: s.fixture.dir, base: s.head, head: next })
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check).sort()).toEqual(expect.arrayContaining(['approval', 'cheats', 'red']))
    expect(report.skipped.map((x) => x.check)).not.toContain('green')
  })

  it('[SHORT-1][GREEN-1] still run the tests', async () => {
    const s = make()
    s.fixture.write({ 'src/add.js': CHEATS.subtract })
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

describe('where the rules come from', () => {
  it('[BASE-1] settings loosened in the change do not judge it', async () => {
    const report = await check(
      make({ cheats: ['always-five'], files: { [CONFIG]: JSON.stringify(settings({ cheatsPerCriterion: 1 })) } }),
    )
    expect(rules(report.findings)).toContain('CHEAT-2')
  })

  it('[BASE-1] with no settings at base, the head settings are used and the report says so', async () => {
    const report = await check(make({ config: null, files: { [CONFIG]: JSON.stringify(settings()) } }))
    expect(report.findings).toEqual([])
    expect(report.notes.some((n) => n.includes(CONFIG))).toBe(true)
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
})
