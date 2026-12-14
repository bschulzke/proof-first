// The gates in "proof-first check": fixed checks from the settings, each a
// shell command. Each test builds a small git repository with the fixture
// project and runs the whole check on it, as CI would.
// Written from GATE-1, SHORT-2 and BASE-1 in proof/criteria/check.md.

import { afterEach, describe, expect, it } from 'vitest'
import { runCheck } from '../src/check.js'
import type { CheckReport, Finding } from '../src/types.js'
import { CONFIG, WRONG, type Fixture, createFixture, settings, story } from './helpers/fixture.js'

const made: Fixture[] = []
afterEach(() => {
  for (const fixture of made.splice(0)) fixture.cleanup()
})

function make(...args: Parameters<typeof story>) {
  const s = story(...args)
  made.push(s.fixture)
  return s
}

/** A base commit, then one commit that writes these files and removes these paths. */
function change(options: { config?: Record<string, unknown>; base?: Record<string, string>; head?: Record<string, string>; remove?: string[] }) {
  const fixture = createFixture()
  made.push(fixture)
  fixture.write({ 'README.md': '# Adding\n', [CONFIG]: JSON.stringify(options.config ?? settings(), null, 2) + '\n', ...options.base })
  const base = fixture.commit('Start the project')
  fixture.write(options.head ?? {})
  fixture.remove(...(options.remove ?? []))
  const head = fixture.commit('The change')
  return { fixture, base, head }
}

async function check(s: { fixture: Fixture; base: string; head: string }): Promise<CheckReport> {
  return runCheck({ repo: s.fixture.dir, base: s.base, head: s.head })
}

const about = (findings: Finding[], rule: string) => findings.filter((f) => f.rule === rule).map((f) => f.message)

/** A gate whose command runs a script committed at tools/<name>.mjs. */
const gate = (name: string) => ({ name, command: `node tools/${name}.mjs` })
const tool = (name: string, script: string) => ({ [`tools/${name}.mjs`]: script })

const PASS = 'process.exit(0)\n'
/** A gate that always fails, so a test that expects another gate to pass also proves the gates ran. */
const MARKER = { gate: gate('marker'), tool: tool('marker', "console.error('marker gate ran')\nprocess.exit(1)\n") }
/** The only gate failure is the marker's. */
const onlyMarker = (findings: Finding[]) => {
  const failed = about(findings, 'GATE-1')
  expect(failed).toHaveLength(1)
  expect(failed[0]).toContain('marker')
}
const FAIL = (exit = 1, ...lines: string[]) => `${lines.map((l) => `console.error(${JSON.stringify(l)})`).join('\n')}\nprocess.exit(${exit})\n`

describe('gates', () => {
  it('[GATE-1] a change that passes every gate has no findings, even when a gate prints errors and exits 0', async () => {
    const noisy = "console.error('warning: deprecated option')\nprocess.exit(0)\n"
    const report = await check(make({ config: settings({ gates: [gate('fine'), gate('noisy')] }), after: { ...tool('fine', PASS), ...tool('noisy', noisy) } }))
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check)).not.toContain('gates')
  })
  it('[GATE-1] a gate that exits with another code is a finding naming it, with the end of its output', async () => {
    const script = "console.log('checking src/add.js')\nconsole.log('Found 1 vulnerability: left-pad is critical')\nconsole.error('src/add.js:2 no-unused-vars: total is never used')\nprocess.exit(2)\n"
    const report = await check(make({ config: settings({ gates: [gate('lint')] }), after: tool('lint', script) }))
    const lint = about(report.findings, 'GATE-1')
    expect(lint).toHaveLength(1)
    expect(lint[0]).toContain('lint')
    expect(lint[0]).toContain('left-pad is critical')
    expect(lint[0]).toContain('no-unused-vars: total is never used')
  })

  it('[GATE-1] a gate that is killed is a finding naming it', async () => {
    const killed = "console.error('started')\nprocess.kill(process.pid, 'SIGKILL')\n"
    const report = await check(make({ config: settings({ gates: [gate('hangs')] }), after: tool('hangs', killed) }))
    const failed = about(report.findings, 'GATE-1')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toContain('hangs')
  })
  it('[GATE-1] runs every gate in order even after one fails, and reports each failure', async () => {
    const report = await check(
      make({
        config: settings({ gates: [gate('typecheck'), gate('lint'), gate('audit')] }),
        after: { ...tool('typecheck', FAIL(1, 'TS2322 in src/add.js')), ...tool('lint', PASS), ...tool('audit', FAIL(1, 'critical: left-pad')) },
      }),
    )
    const failed = about(report.findings, 'GATE-1')
    expect(failed).toHaveLength(2)
    expect(failed[0]).toContain('typecheck')
    expect(failed[0]).toContain('TS2322')
    expect(failed[1]).toContain('audit')
    expect(failed[1]).toContain('critical: left-pad')
    expect(failed.some((m) => /\blint\b/.test(m))).toBe(false)
  })

  it('[GATE-1] runs on the files of head, not on the working tree', async () => {
    const checksHead = "import { existsSync, readFileSync } from 'node:fs'\nprocess.exit(readFileSync('src/add.js', 'utf8').includes('a + b') && !existsSync('uncommitted.txt') ? 0 : 1)\n"
    const s = make({ config: settings({ gates: [gate('head'), MARKER.gate] }), after: { ...tool('head', checksHead), ...MARKER.tool } })
    s.fixture.write({ 'src/add.js': WRONG.subtract, 'uncommitted.txt': 'not committed\n' })
    onlyMarker((await check(s)).findings)
  })

  it('[GATE-1] each gate gets a fresh copy: what one gate leaves behind the next never sees', async () => {
    const leaves = "import { writeFileSync } from 'node:fs'\nwriteFileSync('leftover.txt', 'from the first gate')\nwriteFileSync('src/add.js', 'export function add() { return 0 }')\n"
    const finds = "import { existsSync, readFileSync } from 'node:fs'\nprocess.exit(existsSync('leftover.txt') || !readFileSync('src/add.js', 'utf8').includes('a + b') ? 1 : 0)\n"
    const report = await check(make({ config: settings({ gates: [gate('first'), gate('second'), MARKER.gate] }), after: { ...tool('first', leaves), ...tool('second', finds), ...MARKER.tool } }))
    onlyMarker(report.findings)
  })

  it('[GATE-1] gates run when there is no approval commit', async () => {
    const report = await check(make({ config: settings({ gates: [gate('lint')] }), approvals: [], after: tool('lint', FAIL(1, 'lint failed')) }))
    expect(report.findings.map((f) => f.rule)).toContain('APPROVE-4')
    expect(about(report.findings, 'GATE-1')).toHaveLength(1)
  })

  it('[GATE-1][SHORT-2] gates still run on a change to exempt paths only', async () => {
    const report = await check(
      change({ config: settings({ exemptPaths: ['docs/'], gates: [gate('lint')] }), base: tool('lint', FAIL(1, 'lint failed')), head: { 'docs/usage.md': '# Usage\n' } }),
    )
    expect(report.skipped.map((x) => x.check)).toEqual(expect.arrayContaining(['red', 'green', 'mutation']))
    expect(report.skipped.map((x) => x.check)).not.toContain('gates')
    expect(about(report.findings, 'GATE-1')).toHaveLength(1)
  })

  it('[GATE-1] with no gates set, the report says the gates were skipped', async () => {
    const report = await check(make())
    expect(report.findings).toEqual([])
    expect(report.skipped.map((x) => x.check)).toContain('gates')
  })

  it('[GATE-1][BASE-1] a gate removed at head still runs, because the gates come from the base', async () => {
    const report = await check(make({ config: settings({ gates: [gate('lint')] }), after: { [CONFIG]: JSON.stringify(settings(), null, 2) + '\n', ...tool('lint', FAIL(1, 'lint failed')) } }))
    expect(about(report.findings, 'GATE-1')).toHaveLength(1)
    expect(about(report.findings, 'GATE-1')[0]).toContain('lint')
  })

  it('[GATE-1][BASE-1] a gate added only at head does not run', async () => {
    const added = JSON.stringify(settings({ gates: [MARKER.gate, gate('lint')] }), null, 2) + '\n'
    const report = await check(make({ config: settings({ gates: [MARKER.gate] }), after: { [CONFIG]: added, ...tool('lint', FAIL(1, 'lint failed')), ...MARKER.tool } }))
    onlyMarker(report.findings)
  })
})
