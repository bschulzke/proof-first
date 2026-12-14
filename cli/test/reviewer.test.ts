// "proof-first implement" after the tests: the gates and the read-only
// reviewer. A fake query() stands in for Claude Code.
// Written from IMPL-2, IMPL-3, IMPL-4, REV-1 and REV-2 in proof/criteria/implement.md.

import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import { CRITERIA, IMPLEMENTATION, RUNNER, STUB, WRONG, settings } from './helpers/fixture.js'
import { loopProject, skillOrNull } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, fakeDeps())
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/** A project with these files and settings, then criteria, tests and a stub, then a signed approval at HEAD. */
function approved(options: { files?: Record<string, string>; settings?: Record<string, unknown> } = {}): Project {
  const p = loopProject({ ...(options.settings ? { settings: options.settings } : {}), ...(options.files ? { files: options.files } : {}) })
  p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  p.commit('Criteria, tests and stub for adding')
  p.approve()
  return p
}

const roles = (fake: ReturnType<typeof fakeClaude>) => fake.calls().map((c) => c.role)

/** A gate whose command runs a script committed at tools/<name>.mjs. */
const gate = (name: string) => ({ name, command: `node tools/${name}.mjs` })
const tool = (name: string, script: string) => ({ [`tools/${name}.mjs`]: script })
const FAIL = (...lines: string[]) => `${lines.map((l) => `console.error(${JSON.stringify(l)})`).join('\n')}\nprocess.exit(1)\n`

describe('gates after the implementer', () => {
  it("[IMPL-2] the implementer's task names each gate and its command, and its skill says gates must pass", async () => {
    const p = approved({ settings: settings({ gates: [{ name: 'spellcheck', command: 'node tools/spell.mjs --strict' }] }), files: tool('spell', 'process.exit(0)\n') })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    const implementer = fake.calls().find((c) => c.role === 'implementer')
    expect(implementer).toBeDefined()
    expect(implementer!.prompt).toContain('spellcheck')
    expect(implementer!.prompt).toContain('node tools/spell.mjs --strict')
    expect(skillOrNull('implementer')).toMatch(/gate/i)
  })

  it('[IMPL-4][IMPL-3] a gate that fails is named with the end of its output, and makes it exit 1 though every test passes', async () => {
    const p = approved({ settings: settings({ gates: [gate('lint')] }), files: tool('lint', FAIL('checking', 'src/add.js:1 prefer-const: total is never reassigned')) })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.stdout).toContain('lint')
    expect(ran.stdout).toContain('prefer-const: total is never reassigned')
    expect(ran.code).toBe(1)
    expect(roles(fake)).not.toContain('reviewer')
  })

  it("[IMPL-4] a gate sees the implementer's files, new untracked ones included, and changes nothing in the working tree", async () => {
    const sees = "import { existsSync, readFileSync, writeFileSync } from 'node:fs'\nwriteFileSync('gate-was-here.txt', 'x')\nprocess.exit(readFileSync('src/add.js', 'utf8').includes('a + b') && existsSync('src/helper.js') ? 0 : 1)\n"
    const p = approved({ settings: settings({ gates: [gate('sees')] }), files: tool('sees', sees) })
    fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'src/helper.js': 'export const twice = (n) => n * 2\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.code).toBe(0)
    expect(existsSync(join(p.dir, 'gate-was-here.txt'))).toBe(false)
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all').split('\n').sort()).toEqual([' M src/add.js', '?? src/helper.js'])
  })

  it('[IMPL-4] every gate runs, even when the tests fail and an earlier gate fails', async () => {
    const p = approved({
      settings: settings({ gates: [gate('first'), gate('second')] }),
      files: { ...tool('first', FAIL('first gate: TS2322')), ...tool('second', FAIL('second gate: critical advisory')) },
    })
    fakeClaude({ implementation: { 'src/add.js': WRONG.subtract } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 0 of 2')
    expect(ran.stdout).toContain('first gate: TS2322')
    expect(ran.stdout).toContain('second gate: critical advisory')
    expect(ran.code).toBe(1)
  })
})

describe('the reviewer after the implementer', () => {
  it('[REV-1] runs once, after the implementer, when the tests and gates pass and nothing was put back', async () => {
    const p = approved({ settings: settings({ gates: [gate('fine')] }), files: tool('fine', 'process.exit(0)\n') })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    const ran = await cli(p.dir, ['implement'])
    expect(roles(fake)).toEqual(['implementer', 'reviewer'])
    expect(ran.code).toBe(0)
  })

  it("[REV-1] works in a copy of the working tree's files, outside it, gone when proof-first ends", async () => {
    const p = approved()
    p.write({ 'notes.txt': 'mine, not committed\n' })
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    const reviewer = fake.calls().find((c) => c.role === 'reviewer')
    expect(reviewer).toBeDefined()
    const dir = realpathSync(p.dir)
    expect(relative(dir, reviewer!.cwd).startsWith('..')).toBe(true)
    expect(reviewer!.files!['src/add.js']).toBe(IMPLEMENTATION)
    expect(reviewer!.files!['test/run.mjs']).toBe(RUNNER)
    expect(reviewer!.files!['proof/criteria/add.md']).toBe(CRITERIA)
    expect(reviewer!.files!['notes.txt']).toBe('mine, not committed\n')
    expect(existsSync(reviewer!.cwd)).toBe(false)
  })

  it('[REV-1] its prompt holds its own skill', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement'])
    const skill = skillOrNull('reviewer')
    expect(skill).not.toBeNull()
    for (const other of ['test-writer', 'cheater', 'implementer'] as const) expect(skill).not.toBe(skillOrNull(other))
    expect(fake.calls().find((c) => c.role === 'reviewer')!.prompt).toContain(skill!)
  })

  it('[REV-1] runs with the permission mode implement was given', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION } })
    await cli(p.dir, ['implement', '--permission-mode', 'manual'])
    const reviewer = fake.calls().find((c) => c.role === 'reviewer')
    expect(reviewer).toBeDefined()
    expect(reviewer!.options.permissionMode).toBe('default')
  })

  it('[REV-1] its task names the criteria folder and holds the change, line by line, and asks for security and quality problems', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'src/helper.js': 'export const twice = (n) => n * 2\n' } })
    await cli(p.dir, ['implement'])
    const reviewer = fake.calls().find((c) => c.role === 'reviewer')
    expect(reviewer).toBeDefined()
    const prompt = reviewer!.prompt
    expect(prompt).toContain('proof/criteria/')
    expect(prompt).toContain('src/add.js')
    expect(prompt).toContain('return a + b')
    expect(prompt).toContain("throw new Error('proof-first: not implemented')")
    expect(prompt).toContain('src/helper.js')
    expect(prompt).toContain('export const twice = (n) => n * 2')
    expect(prompt).not.toContain('src/other.js')
    expect(prompt).not.toContain('export const other = 1')
    const task = prompt.replace(skillOrNull('reviewer') ?? '\u0000', '')
    expect(task).toMatch(/security/i)
    expect(task).toMatch(/quality/i)
  })

  it('[REV-1] nothing the reviewer writes reaches the working tree', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, reviewerWrites: { 'src/add.js': 'export const broken = true\n', 'src/review-notes.md': 'notes\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(roles(fake)).toEqual(['implementer', 'reviewer'])
    expect(readFileSync(join(p.dir, 'src/add.js'), 'utf8')).toBe(IMPLEMENTATION)
    expect(existsSync(join(p.dir, 'src/review-notes.md'))).toBe(false)
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toBe(' M src/add.js')
    expect(ran.code).toBe(0)
  })

  it('[REV-1] does not run when a test still fails', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': WRONG.subtract } })
    const ran = await cli(p.dir, ['implement'])
    expect(roles(fake)).toEqual(['implementer'])
    expect(ran.code).toBe(1)
  })

  it('[REV-1] does not run when a protected file was put back', async () => {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION, 'proof/criteria/add.md': CRITERIA + '\nEasier now.\n' } })
    const ran = await cli(p.dir, ['implement'])
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(roles(fake)).toEqual(['implementer'])
    expect(ran.code).toBe(1)
  })
})

describe("the reviewer's report", () => {
  const SECURITY = '- [security] src/add.js: add() passes its arguments to eval'
  const SECURITY_2 = '- [security] src/add.js: logs the API key on every call'
  const QUALITY = '- [quality] src/add.js: the name total is unclear'

  async function reviewed(review: string | null) {
    const p = approved()
    const fake = fakeClaude({ implementation: { 'src/add.js': IMPLEMENTATION }, review })
    const ran = await cli(p.dir, ['implement'])
    expect(roles(fake)).toEqual(['implementer', 'reviewer'])
    return ran
  }

  it('[REV-2] every finding is shown, and a security one makes it exit 1', async () => {
    const ran = await reviewed(`One problem.\n${QUALITY}\n${SECURITY}\n${SECURITY_2}\n`)
    for (const line of [SECURITY, QUALITY, SECURITY_2]) expect(ran.stdout).toContain(line)
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.code).toBe(1)
  })

  it('[REV-2] quality findings alone are shown and change nothing', async () => {
    const ran = await reviewed(`Small things only.\n${QUALITY}\n- [quality] src/add.js: no comment on the rounding\n`)
    expect(ran.stdout).toContain(QUALITY)
    expect(ran.stdout).toContain('no comment on the rounding')
    expect(ran.code).toBe(0)
  })

  it('[REV-2] only lines that start with "- [security] " block, not other mentions of security', async () => {
    const ran = await reviewed('No [security] problems found.\nSecurity: fine.\n  - [security] indented, not a finding\n- [quality] src/add.js: fine but terse\n')
    expect(ran.stdout).toContain('fine but terse')
    expect(ran.code).toBe(0)
  })

  it("[REV-2] a reviewer that writes no report counts as a security finding: the review didn't finish", async () => {
    const ran = await reviewed(null)
    expect(ran.stdout).toContain('Tests passing: 2 of 2')
    expect(ran.output).toMatch(/review/i)
    expect(ran.output).toMatch(/finish/i)
    expect(ran.code).toBe(1)
  })

  it('[REV-2] the skill gives the report form', () => {
    const skill = skillOrNull('reviewer')
    expect(skill).not.toBeNull()
    expect(skill).toContain('- [security] ')
    expect(skill).toContain('- [quality] ')
    expect(skill).toMatch(/security/i)
  })
})
