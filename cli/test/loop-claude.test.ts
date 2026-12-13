// The loop command as the developer runs it: options through "proof-first
// loop", and sessions run by Claude Code through the Agent SDK. A fake
// query() stands in for Claude Code, so no model runs. Written from
// proof/criteria/loop.md.

import { readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { claudeCode } from '../src/claude.js'
import { main } from '../src/cli.js'
import type { Io, Session, Terminal } from '../src/types.js'
import { assistant, fakeClaude, fakeDeps } from './helpers/claude.js'
import { CRITERIA } from './helpers/fixture.js'
import { fakeTerminal, filesIn, loopProject, skill, specFile, tempDir } from './helpers/loop.js'

async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) }, fakeDeps())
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

/** An adapter on the fake query, with what it writes to stderr kept. */
function adapter(fake: ReturnType<typeof fakeClaude>, terminal?: Terminal) {
  const err: string[] = []
  const io: Io = { cwd: tempDir(), stdout: () => {}, stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) }
  return { agent: claudeCode(io, fake.query), stderr: () => err.join('') }
}

describe('the Claude Code adapter', () => {
  it('[ADAPT-1] runs a session in the session folder', async () => {
    const fake = fakeClaude()
    const s = session('test-writer')
    await adapter(fake).agent.run(s)
    const calls = fake.calls()
    expect(calls.length).toBe(1)
    expect(realpathSync(calls[0]!.cwd)).toBe(realpathSync(s.dir))
  })

  it("[ADAPT-1] puts the role's skill, the task and the report path in the prompt", async () => {
    const fake = fakeClaude()
    const s = session('cheater')
    await adapter(fake).agent.run(s)
    const prompt = fake.calls()[0]!.prompt
    expect(prompt).toContain(s.skill)
    expect(prompt).toContain(s.task)
    expect(prompt).toContain(s.report)
  })

  it.each(['test-writer', 'cheater'] as const)('[ADAPT-1] sets PROOF_FIRST_ROLE and PROOF_FIRST_REPORT for the %s', async (role) => {
    const fake = fakeClaude()
    const s = session(role)
    await adapter(fake).agent.run(s)
    const call = fake.calls()[0]!
    expect(call.role).toBe(role)
    expect(call.report).toBe(s.report)
  })

  it('[ADAPT-1] waits for the session to end before resolving', async () => {
    const fake = fakeClaude()
    const s = session('cheater')
    await adapter(fake).agent.run(s)
    expect(readFileSync(s.report, 'utf8')).toBe('Nothing got through.\n')
  })

  it("[ADAPT-1] adds the report's folder to the session's directories", async () => {
    const fake = fakeClaude()
    const s = session('test-writer')
    await adapter(fake).agent.run(s)
    expect(fake.calls()[0]!.options.additionalDirectories).toEqual([dirname(s.report)])
  })

  it("[ADAPT-1] rejects naming the role and giving Claude Code's message when it can't run", async () => {
    const failed = adapter(fakeClaude({ fail: 'Claude Code not found D6R' })).agent.run(session('cheater'))
    await expect(failed).rejects.toThrow(/cheater/)
    await expect(failed).rejects.toThrow(/Claude Code not found D6R/)
  })

  it('[ADAPT-1] rejects naming the role when the session ends without a result', async () => {
    await expect(adapter(fakeClaude({ noResult: true })).agent.run(session('cheater'))).rejects.toThrow(/cheater/)
  })

  it("[ADAPT-1] rejects naming the role and giving Claude Code's message when the session ended in an error", async () => {
    const failed = adapter(fakeClaude({ isError: true, result: 'Authentication error Q8Z' })).agent.run(session('test-writer'))
    await expect(failed).rejects.toThrow(/test-writer/)
    await expect(failed).rejects.toThrow(/Authentication error Q8Z/)
  })

  it('[ADAPT-1] keeps the last message and the refused tool uses', async () => {
    const fake = fakeClaude({ result: 'I stopped here W3K.', denied: [{ tool_name: 'Write', tool_input: { file_path: '/far/away/R5N.md', content: 'x' } }] })
    const end = await adapter(fake).agent.run(session('test-writer'))
    expect(end?.message).toBe('I stopped here W3K.')
    expect(end?.refused?.join('\n')).toContain('Write')
    expect(end?.refused?.join('\n')).toContain('/far/away/R5N.md')
  })
})

describe('the live view', () => {
  it('[LIVE-1] shows what the session says, its thinking and its tool uses, with the role', async () => {
    const fake = fakeClaude({
      messages: [
        assistant([
          { type: 'thinking', thinking: 'Weighing the edge cases J7L.' },
          { type: 'text', text: 'Writing the criteria now F2X.' },
          { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'node test/run.mjs --grep V9C' } },
          { type: 'tool_use', id: 't2', name: 'Write', input: { file_path: 'proof/criteria/K3M.md', content: 'x' } },
        ]),
      ],
    })
    const a = adapter(fake)
    await a.agent.run(session('test-writer'))
    const lines = a.stderr().split('\n')
    for (const bit of ['Weighing the edge cases J7L.', 'Writing the criteria now F2X.', 'node test/run.mjs --grep V9C', 'proof/criteria/K3M.md']) {
      const line = lines.find((l) => l.includes(bit))
      expect(line, bit).toBeDefined()
      expect(line!.startsWith('[test-writer]')).toBe(true)
    }
    expect(lines.find((l) => l.includes('node test/run.mjs --grep V9C'))).toContain('Bash')
  })

  it("[LIVE-1] starts every line of a message with the role", async () => {
    const fake = fakeClaude({ messages: [assistant([{ type: 'text', text: 'First line B1Q\nSecond line B2Q' }])] })
    const a = adapter(fake)
    await a.agent.run(session('cheater'))
    expect(a.stderr()).toContain('[cheater] First line B1Q\n')
    expect(a.stderr()).toContain('[cheater] Second line B2Q\n')
  })

  it("[LIVE-1] doesn't show a subagent's work", async () => {
    const fake = fakeClaude({ messages: [assistant([{ type: 'text', text: 'Inside a subagent Z5W' }], 'parent-tool')] })
    const a = adapter(fake)
    await a.agent.run(session('cheater'))
    expect(a.stderr()).not.toContain('Z5W')
  })

  it('[LIVE-1] the loop shows sessions as they work', async () => {
    fakeClaude({ messages: [assistant([{ type: 'text', text: 'Live from the session P8S' }])] })
    const p = loopProject()
    const ran = await cli(p.dir, '--spec', specFile())
    expect(ran.code).toBe(0)
    expect(ran.stderr).toContain('[test-writer] Live from the session P8S')
    expect(ran.stderr).toContain('[cheater] Live from the session P8S')
  })
})

describe('permission requests', () => {
  const ask = { tool: 'Bash', input: { command: 'npm install left-pad-G4H' }, title: 'Claude wants to run npm install left-pad-G4H' }

  it('[ASK-1] picking Allow allows the request', async () => {
    const answer = 'Allow'
    const fake = fakeClaude({ asks: [ask] })
    const t = fakeTerminal(answer)
    await adapter(fake, t.terminal).agent.run(session('test-writer'))
    expect(fake.calls()[0]!.answers).toEqual([expect.objectContaining({ behavior: 'allow' })])
  })

  it.each([['Deny'], [''], [null]])('[ASK-1] %j (Deny, Enter on the first highlight, or cancelling) refuses it and tells the session the developer said no', async (answer) => {
    const fake = fakeClaude({ asks: [ask] })
    const t = fakeTerminal(answer)
    await adapter(fake, t.terminal).agent.run(session('test-writer'))
    const [given] = fake.calls()[0]!.answers
    expect(given?.behavior).toBe('deny')
    expect(given?.behavior === 'deny' && given.message).toMatch(/developer said no/i)
  })

  it('[ASK-1] shows the request with the role and offers Allow and Deny, with Deny highlighted at first', async () => {
    const fake = fakeClaude({ asks: [{ ...ask, decisionReason: 'Not in the allowed tools N2B' }] })
    const t = fakeTerminal('n')
    const a = adapter(fake, t.terminal)
    await a.agent.run(session('cheater'))
    const shown = a.stderr().split('\n').filter((l) => l.includes('left-pad-G4H'))
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.every((l) => l.startsWith('[cheater]'))).toBe(true)
    expect(a.stderr()).toContain('Not in the allowed tools N2B')
    expect(t.menus).toHaveLength(1)
    expect(t.menus[0]!.question).toMatch(/^\[cheater\].*Allow\?/)
    expect(t.menus[0]!.choices).toEqual(['Allow', 'Deny'])
    expect(t.menus[0]!.initial).toBe(1)
  })

  const vitestRule = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npx vitest run:*' }], behavior: 'allow', destination: 'localSettings' }
  const always = { ...ask, suggestions: [vitestRule, { type: 'addDirectories', directories: ['/tmp/cheat-logs-L2V'], destination: 'projectSettings' }] }

  it('[ASK-1] offers Always allow, naming each rule and folder exactly, with Deny highlighted at first', async () => {
    const fake = fakeClaude({ asks: [always] })
    const t = fakeTerminal('Deny')
    await adapter(fake, t.terminal).agent.run(session('cheater'))
    expect(t.menus[0]!.choices).toEqual(['Allow', 'Always allow Bash(npx vitest run:*), access to /tmp/cheat-logs-L2V for the rest of this run', 'Deny'])
    expect(t.menus[0]!.initial).toBe(2)
  })

  it('[ASK-1] Always allow allows it and applies the rules to this session only, never to a settings file', async () => {
    const fake = fakeClaude({ asks: [always] })
    await adapter(fake, fakeTerminal('Always allow Bash(npx vitest run:*), access to /tmp/cheat-logs-L2V for the rest of this run').terminal).agent.run(session('cheater'))
    const [given] = fake.calls()[0]!.answers
    expect(given?.behavior).toBe('allow')
    const updates = given?.behavior === 'allow' ? given.updatedPermissions ?? [] : []
    expect(updates).toHaveLength(2)
    for (const u of updates) expect(u.destination).toBe('session')
    expect(updates[0]).toMatchObject({ type: 'addRules', behavior: 'allow', rules: [{ toolName: 'Bash', ruleContent: 'npx vitest run:*' }] })
  })

  it('[ASK-1] what was always allowed is allowed in every later session of the run', async () => {
    const fake = fakeClaude({ asks: [always] })
    const a = adapter(fake, fakeTerminal('Always allow Bash(npx vitest run:*), access to /tmp/cheat-logs-L2V for the rest of this run', 'Deny').terminal)
    await a.agent.run(session('test-writer'))
    await a.agent.run(session('cheater'))
    const later = fake.calls()[1]!.options
    expect(later.allowedTools).toContain('Bash(npx vitest run:*)')
    expect(later.additionalDirectories).toContain('/tmp/cheat-logs-L2V')
    expect(fake.calls()[0]!.options.allowedTools).not.toContain('Bash(npx vitest run:*)')
  })

  it('[ASK-1] plain Allow allows this use only', async () => {
    const fake = fakeClaude({ asks: [always] })
    const a = adapter(fake, fakeTerminal('Allow', 'Deny').terminal)
    await a.agent.run(session('test-writer'))
    await a.agent.run(session('cheater'))
    const [given] = fake.calls()[0]!.answers
    expect(given?.behavior === 'allow' && given.updatedPermissions).toBeFalsy()
    expect(fake.calls()[1]!.options.allowedTools).not.toContain('Bash(npx vitest run:*)')
  })

  it("[ASK-1] doesn't offer suggestions to deny or to change the mode", async () => {
    const fake = fakeClaude({
      asks: [{ ...ask, suggestions: [{ type: 'setMode', mode: 'bypassPermissions', destination: 'session' }, { ...vitestRule, behavior: 'deny' }] }],
    })
    const t = fakeTerminal('Deny')
    await adapter(fake, t.terminal).agent.run(session('cheater'))
    expect(t.menus[0]!.choices).toEqual(['Allow', 'Deny'])
  })

  it('[ASK-1] names the tool and what it would do when Claude Code gives no title', async () => {
    const fake = fakeClaude({ asks: [{ tool: 'Write', input: { file_path: '/etc/Q1D.conf', content: 'x' } }] })
    const a = adapter(fake, fakeTerminal('n').terminal)
    await a.agent.run(session('test-writer'))
    const line = a.stderr().split('\n').find((l) => l.includes('/etc/Q1D.conf'))
    expect(line).toContain('Write')
  })

  it('[ASK-1] asks one request at a time', async () => {
    const fake = fakeClaude({ asks: [ask] })
    const order: string[] = []
    let release: (() => void) | undefined
    const terminal: Terminal = {
      async choose(question) {
        order.push(`start ${question}`)
        await new Promise<void>((r) => (release === undefined ? (release = r) : r()))
        order.push('end')
        return 1
      },
      busy: () => () => {},
    }
    const a = adapter(fake, terminal)
    const first = a.agent.run(session('test-writer'))
    const second = a.agent.run(session('cheater'))
    await new Promise((r) => setTimeout(r, 20))
    expect(order).toHaveLength(1)
    release!()
    await Promise.all([first, second])
    expect(order.map((o) => o.split(' ')[0])).toEqual(['start', 'end', 'start', 'end'])
  })

  it('[ASK-1] with no terminal, refuses every request without asking', async () => {
    const fake = fakeClaude({ asks: [ask, ask] })
    const a = adapter(fake)
    await a.agent.run(session('test-writer'))
    const answers = fake.calls()[0]!.answers
    expect(answers).toHaveLength(2)
    for (const given of answers) {
      expect(given.behavior).toBe('deny')
      expect(given.behavior === 'deny' && given.message).toMatch(/no one is at the terminal/i)
    }
    expect(a.stderr()).not.toContain('Allow?')
  })

  it('[ASK-1] the loop asks the developer in its terminal', async () => {
    const fake = fakeClaude({ asks: [ask] })
    const p = loopProject()
    const t = fakeTerminal('y', 'y')
    const out: string[] = []
    const err: string[] = []
    const code = await main(['--spec', specFile()], { cwd: p.dir, stdout: (x) => out.push(x), stderr: (x) => err.push(x), terminal: t.terminal }, fakeDeps())
    expect(code).toBe(0)
    expect(t.asked.filter((q) => q.includes('Allow?'))).toHaveLength(2)
    expect(fake.calls().map((c) => c.answers[0]?.behavior)).toEqual(['allow', 'allow'])
  })
})

describe('permission modes', () => {
  it('[PERM-1] the adapter runs the session with the given permission mode', async () => {
    const fake = fakeClaude()
    await adapter(fake).agent.run(session('cheater', { permissionMode: 'plan' }))
    expect(fake.calls()[0]!.options.permissionMode).toBe('plan')
  })

  it("[PERM-1] manual is Claude Code's default mode", async () => {
    const fake = fakeClaude()
    await adapter(fake).agent.run(session('cheater', { permissionMode: 'manual' }))
    expect(fake.calls()[0]!.options.permissionMode).toBe('default')
  })

  it("[PERM-1] the adapter allows the session's test command", async () => {
    const fake = fakeClaude()
    await adapter(fake).agent.run(session('test-writer', { testCommand: 'npm run check-K7Q' }))
    expect(fake.calls()[0]!.options.allowedTools?.[0]).toMatch(/^Bash\(npm run check-K7Q\b/)
  })

  it("[PERM-1] without the option, every session runs with acceptEdits and the project's test command allowed", async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--spec', specFile())
    expect(ran.code).toBe(0)
    const calls = fake.calls()
    expect(calls.map((c) => c.role)).toEqual(['test-writer', 'cheater'])
    for (const c of calls) {
      expect(c.options.permissionMode).toBe('acceptEdits')
      expect(c.options.allowedTools?.[0]).toMatch(/^Bash\(node test\/run\.mjs\b/)
    }
  })

  it('[PERM-1] every session runs with the mode given by --permission-mode', async () => {
    const fake = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--permission-mode', 'bypassPermissions', '--spec', specFile())
    expect(ran.code).toBe(0)
    const calls = fake.calls()
    expect(calls).toHaveLength(2)
    for (const c of calls) expect(c.options.permissionMode).toBe('bypassPermissions')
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

  it('[ADAPT-1] stops with exit 2 naming the role when Claude Code fails', async () => {
    fakeClaude({ fail: 'crashed' })
    const p = loopProject()
    const ran = await cli(p.dir, 'loop', '--spec', specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
  })

  it("[TW-2] a test-writer that changes nothing stops the loop with Claude Code's last message and refused tool uses", async () => {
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
