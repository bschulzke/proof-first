// The loop command as the developer runs it: options through "proof-first
// loop", and sessions run by Claude Code. A fake "claude" on PATH stands in
// for Claude Code, so no model runs. Written from proof/criteria/loop.md.

import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { claudeCode } from '../src/loop.js'
import type { Session } from '../src/types.js'
import { fakeClaude } from './helpers/claude.js'
import { CRITERIA } from './helpers/fixture.js'
import { filesIn, loopProject, skill, specFile, tempDir } from './helpers/loop.js'

async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) })
  return { code, stdout: out.join(''), stderr: err.join('') }
}

function session(role: Session['role'], extra: Partial<Session> = {}): Session {
  const dir = tempDir('proof-first-session-')
  return {
    role,
    dir,
    skill: skill(role),
    task: 'Task text T4V: write criteria for adding.',
    report: join(tempDir('proof-first-report-'), 'report.md'),
    permissionMode: 'acceptEdits',
    testCommand: 'node test/run.mjs',
    ...extra,
  }
}

/** The value given after an option in a call's arguments, or undefined. */
function after(argv: string[], option: string): string | undefined {
  const at = argv.indexOf(option)
  return at === -1 ? undefined : argv[at + 1]
}

describe('the Claude Code adapter', () => {
  it('[ADAPT-1] runs claude from PATH with -p, in the session folder', async () => {
    const fake = fakeClaude()
    const s = session('test-writer')
    await claudeCode.run(s)
    const calls = fake.calls()
    expect(calls.length).toBe(1)
    expect(calls[0]!.argv).toContain('-p')
    expect(realpathSync(calls[0]!.cwd)).toBe(realpathSync(s.dir))
  })

  it("[ADAPT-1] puts the role's skill, the task and the report path in the prompt", async () => {
    const fake = fakeClaude()
    const s = session('cheater')
    await claudeCode.run(s)
    const call = fake.calls()[0]!
    const prompt = call.argv.join('\n') + '\n' + call.stdin
    expect(prompt).toContain(s.skill)
    expect(prompt).toContain(s.task)
    expect(prompt).toContain(s.report)
  })

  it.each(['test-writer', 'cheater'] as const)('[ADAPT-1] sets PROOF_FIRST_ROLE and PROOF_FIRST_REPORT for the %s', async (role) => {
    const fake = fakeClaude()
    const s = session(role)
    await claudeCode.run(s)
    const call = fake.calls()[0]!
    expect(call.role).toBe(role)
    expect(call.report).toBe(s.report)
  })

  it('[ADAPT-1] waits for claude to finish before resolving', async () => {
    fakeClaude()
    const s = session('cheater')
    await claudeCode.run(s)
    expect(readFileSync(s.report, 'utf8')).toBe('Nothing got through.\n')
  })

  it('[ADAPT-1] rejects naming the role when claude exits with another code', async () => {
    fakeClaude({ exit: 3 })
    await expect(claudeCode.run(session('cheater'))).rejects.toThrow(/cheater/)
  })

  it('[ADAPT-1] runs claude with JSON output and the report folder added', async () => {
    const fake = fakeClaude()
    const s = session('test-writer')
    await claudeCode.run(s)
    const argv = fake.calls()[0]!.argv
    expect(after(argv, '--output-format')).toBe('json')
    expect(after(argv, '--add-dir')).toBe(dirname(s.report))
  })

  it("[ADAPT-1] rejects naming the role and giving claude's message when the session ended in an error", async () => {
    fakeClaude({ isError: true, result: 'Authentication error Q8Z' })
    const failed = claudeCode.run(session('test-writer'))
    await expect(failed).rejects.toThrow(/test-writer/)
    await expect(failed).rejects.toThrow(/Authentication error Q8Z/)
  })

  it('[ADAPT-1] keeps the last message and the refused tool uses', async () => {
    fakeClaude({ result: 'I stopped here W3K.', denied: [{ tool_name: 'Write', tool_input: { file_path: '/far/away/R5N.md', content: 'x' } }] })
    const end = await claudeCode.run(session('test-writer'))
    expect(end?.message).toBe('I stopped here W3K.')
    expect(end?.refused?.join('\n')).toContain('Write')
    expect(end?.refused?.join('\n')).toContain('/far/away/R5N.md')
  })

  it("[ADAPT-1] rejects naming the role when claude can't be started", async () => {
    process.env.PATH = tempDir('proof-first-empty-bin-')
    await expect(claudeCode.run(session('test-writer'))).rejects.toThrow(/test-writer/)
  })
})

describe('permission modes', () => {
  it('[PERM-1] the adapter runs claude with the given permission mode', async () => {
    const fake = fakeClaude()
    await claudeCode.run(session('cheater', { permissionMode: 'plan' }))
    expect(after(fake.calls()[0]!.argv, '--permission-mode')).toBe('plan')
  })

  it("[PERM-1] the adapter allows the session's test command", async () => {
    const fake = fakeClaude()
    await claudeCode.run(session('test-writer', { testCommand: 'npm run check-K7Q' }))
    expect(after(fake.calls()[0]!.argv, '--allowedTools')).toMatch(/^Bash\(npm run check-K7Q\b/)
  })

  it("[PERM-1] without the option, every session runs with acceptEdits and the project's test command allowed", async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--spec', specFile())
    expect(ran.code).toBe(0)
    const calls = fake.calls()
    expect(calls.map((c) => c.role)).toEqual(['test-writer', 'cheater'])
    for (const c of calls) {
      expect(after(c.argv, '--permission-mode')).toBe('acceptEdits')
      expect(after(c.argv, '--allowedTools')).toMatch(/^Bash\(node test\/run\.mjs\b/)
    }
  })

  it('[PERM-1] every session runs with the mode given by --permission-mode', async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--permission-mode', 'bypassPermissions', '--spec', specFile())
    expect(ran.code).toBe(0)
    const calls = fake.calls()
    expect(calls).toHaveLength(2)
    for (const c of calls) expect(after(c.argv, '--permission-mode')).toBe('bypassPermissions')
  })

  it('[PERM-1] refuses an unknown mode, naming it, before anything runs', async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const before = filesIn(p.dir)
    const ran = await cli(p.dir, 'loop', '--spec', specFile(), '--permission-mode', 'yolo')
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('yolo')
    expect(fake.calls()).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[PERM-1] is listed in the help', async () => {
    const ran = await cli(tempDir(), '--help')
    expect(ran.stdout).toContain('--permission-mode')
  })
})

describe('proof-first loop', () => {
  it('[LOOP-1][ADAPT-1] runs the loop with Claude Code and stops for approval', async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--spec', specFile())
    expect(ran.code).toBe(0)
    expect(fake.calls().map((c) => c.role)).toEqual(['test-writer', 'cheater'])
    expect(filesIn(p.dir)['proof/criteria/add.md']).toBe(CRITERIA)
    expect(ran.stdout).toMatch(/^git commit -S --trailer "Proof-Approved: [0-9a-f]{64}"$/m)
  })

  it('[ADAPT-1] stops with exit 2 naming the role when claude fails', async () => {
    fakeClaude({ exit: 1 })
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--spec', specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
  })

  it("[TW-2] a test-writer that changes nothing stops the loop with claude's last message and refused tool uses", async () => {
    fakeClaude({ idle: true, result: 'The spec is unclear about H2J.', denied: [{ tool_name: 'Bash', tool_input: { command: 'mkdir -p test/M4P' } }] })
    const p = loopProject()
    const ran = await cli(p.dir, '--spec', specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
    expect(ran.stderr).toContain('The spec is unclear about H2J.')
    expect(ran.stderr).toContain('mkdir -p test/M4P')
  })

  it.each([
    ['an unknown option', ['--spec', 'SPEC', '--branch', 'mine'], '--branch'],
    ['a stray argument', ['--spec', 'SPEC', 'now'], 'now'],
    ['a misspelt option', ['--specs', 'SPEC'], '--specs'],
  ])('[LOOP-1] refuses %s, naming it', async (_what, args, named) => {
    const fake = fakeClaude()
    const p = loopProject()
    const spec = specFile()
    const before = filesIn(p.dir)
    const ran = await cli(p.dir, 'loop', ...args.map((a) => (a === 'SPEC' ? spec : a)))
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(named)
    expect(fake.calls()).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[LOOP-1] is refused without --spec, naming it', async () => {
    fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop')
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--spec')
  })

  it('[LOOP-1] the help shows running the loop with no command', async () => {
    const ran = await cli(tempDir(), '--help')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('proof-first [--spec <file>]')
  })
})
