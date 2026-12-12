// Running the loop without --spec in a terminal: it asks for the branch name,
// then opens git's editor for the spec. A fake terminal answers the
// questions, a fake editor stands in for the developer's, and a fake
// "claude" on PATH runs the sessions. Written from proof/criteria/loop.md.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, fstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import type { Terminal } from '../src/types.js'
import { fakeClaude } from './helpers/claude.js'
import { CONFIG, repoState, settings } from './helpers/fixture.js'
import { loopProject, specFile, tempDir } from './helpers/loop.js'

const SCISSORS = '# ------------------------ >8 ------------------------'
const TYPED = 'Add two numbers.\n\n# Negatives\n\nadd(-2, -3) is -5, and $HOME stays as written.\n'

// Git reads these, so the developer's own settings mustn't leak into the tests.
const ENV = ['GIT_EDITOR', 'VISUAL', 'EDITOR', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'] as const
let savedEnv: Partial<Record<(typeof ENV)[number], string>> = {}
beforeEach(() => {
  savedEnv = {}
  for (const name of ENV) {
    if (process.env[name] !== undefined) savedEnv[name] = process.env[name]
    delete process.env[name]
  }
  const global = join(tempDir('proof-first-home-'), '.gitconfig')
  writeFileSync(global, '')
  process.env.GIT_CONFIG_GLOBAL = global
  process.env.GIT_CONFIG_NOSYSTEM = '1'
})
afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
})

/** A terminal that gives these answers in turn, then reports that input ended. */
function fakeTerminal(...answers: (string | null)[]): { terminal: Terminal; asked: string[] } {
  const asked: string[] = []
  const left = [...answers]
  return {
    asked,
    terminal: {
      async ask(question) {
        asked.push(question)
        return left.length > 0 ? left.shift()! : null
      },
    },
  }
}

interface EditorCall {
  argv: string[]
  file: string
  before: string
  /** What the editor's stdin, stdout and stderr are, as device, inode and rdev. */
  stdio: (string | null)[]
}

/** What one of this process's standard streams is, as the fake editor records it. */
function identity(fd: number): string | null {
  try {
    const s = fstatSync(fd)
    return `${s.dev}:${s.ino}:${s.rdev}`
  } catch {
    return null
  }
}

/**
 * A fake editor. Its command runs it with node, and any extra arguments come
 * before the file, as git passes them. It records each call, then types the
 * text at the top of the file, or replaces the file, or exits with a code.
 */
function fakeEditor(options: { type?: string; replace?: string; exit?: number; args?: string } = {}): { command: string; calls: () => EditorCall[] } {
  const dir = tempDir('proof-first-editor-')
  const log = join(dir, 'calls.jsonl')
  const script = join(dir, 'editor.cjs')
  writeFileSync(
    script,
    `const fs = require('node:fs')
const file = process.argv[process.argv.length - 1]
const before = fs.readFileSync(file, 'utf8')
const stdio = [0, 1, 2].map((fd) => { try { const s = fs.fstatSync(fd); return s.dev + ':' + s.ino + ':' + s.rdev } catch { return null } })
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), file, before, stdio }) + '\\n')
const exit = ${options.exit ?? 0}
if (exit !== 0) process.exit(exit)
const replace = ${JSON.stringify(options.replace ?? null)}
fs.writeFileSync(file, replace !== null ? replace : ${JSON.stringify(options.type ?? TYPED)} + before)
`,
  )
  chmodSync(script, 0o755)
  return {
    command: `"${process.execPath}" "${script}"${options.args ? ` ${options.args}` : ''}`,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as EditorCall)
        : [],
  }
}

/** A project whose repository config names this editor, as core.editor. */
function project(editor: { command: string }, options: Parameters<typeof loopProject>[0] = {}) {
  const p = loopProject(options)
  p.git('config', 'core.editor', editor.command)
  return p
}

async function cli(cwd: string, terminal: Terminal | undefined, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) })
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

const branches = (p: ReturnType<typeof loopProject>) =>
  p
    .git('branch', '--list', 'proof-first/*', '--format=%(refname:short)')
    .split('\n')
    .filter(Boolean)

/** The test-writer's prompt, as the fake claude received it. */
const testWriterPrompt = (claude: ReturnType<typeof fakeClaude>) => {
  const call = claude.calls().find((c) => c.role === 'test-writer')
  return call ? call.argv.join('\n') + '\n' + call.stdin : ''
}

describe('running with no command', () => {
  it('[LOOP-1][ASK-1][ASK-2] asks for the branch name, opens the editor and runs the loop', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal('add-numbers')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(1)
    expect(editor.calls()).toHaveLength(1)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
    expect(claude.calls().map((c) => c.role)).toEqual(['test-writer', 'cheater'])
    expect(ran.stdout).toMatch(/^Proof-Approved: [0-9a-f]{64}$/m)
  })

  it('[LOOP-1] runs the same way after the loop command', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal, 'loop')
    expect(ran.code).toBe(0)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
  })

  it('[LOOP-1] takes --spec and --permission-mode with no command', async () => {
    const claude = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, undefined, '--spec', specFile(), '--permission-mode', 'plan')
    expect(ran.code).toBe(0)
    expect(branches(p)).toEqual(['proof-first/add'])
    for (const c of claude.calls()) expect(c.argv[c.argv.indexOf('--permission-mode') + 1]).toBe('plan')
  })

  it('[LOOP-1] with no command and no terminal, is refused saying it needs --spec', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, undefined)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--spec')
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
    expect(branches(p)).toEqual([])
  })

  it('[ASK-1] with --spec, asks nothing and opens no editor, even in a terminal', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal('other-name')
    const ran = await cli(p.dir, t.terminal, '--spec', specFile())
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual([])
    expect(editor.calls()).toEqual([])
    expect(branches(p)).toEqual(['proof-first/add'])
  })

  it('[LOOP-2][ASK-2] leaves the checkout as it was', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.write({ 'src/other.js': 'export const other = 2\n', 'notes.txt': 'not committed\n' })
    const before = repoState(p)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    const after = repoState(p)
    expect({ ...after, refs: undefined }).toEqual({ ...before, refs: undefined })
  })
})

describe('the branch question', () => {
  it('[ASK-1] on the main branch there is no default: an empty answer asks again', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal('', 'add-numbers')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(2)
    expect(ran.stderr).toMatch(/name/i)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
  })

  it('[ASK-1] on another branch, the default is its name, shown in the question and taken by an empty answer', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.git('checkout', '-q', '-b', 'subtract-feature')
    const t = fakeTerminal('')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(1)
    expect(t.asked[0]).toContain('subtract-feature')
    expect(branches(p)).toEqual(['proof-first/subtract-feature'])
    expect(p.git('branch', '--show-current')).toBe('subtract-feature')
  })

  it("[ASK-1] a default whose branch already exists is named and asked again", async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.git('checkout', '-q', '-b', 'subtract-feature')
    p.git('branch', 'proof-first/subtract-feature')
    const t = fakeTerminal('', 'add-numbers')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(2)
    expect(ran.stderr).toContain('proof-first/subtract-feature')
    expect(branches(p)).toEqual(['proof-first/add-numbers', 'proof-first/subtract-feature'])
  })

  it("[ASK-1] on a proof-first branch, the default isn't prefixed again", async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.git('checkout', '-q', '-b', 'proof-first/add-numbers')
    const t = fakeTerminal('', null)
    const ran = await cli(p.dir, t.terminal)
    expect(t.asked.join('\n')).not.toContain('proof-first/proof-first')
    expect(ran.code).toBe(2)
    expect(t.asked).toHaveLength(2)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
    expect(claude.calls()).toEqual([])
  })

  it('[ASK-1] a typed name wins over the default', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.git('checkout', '-q', '-b', 'subtract-feature')
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
  })

  it.each([
    ['master', (p: ReturnType<typeof loopProject>) => p.git('branch', '-q', '-m', 'master')],
    [
      'the branch origin/HEAD points to',
      (p: ReturnType<typeof loopProject>) => {
        p.git('checkout', '-q', '-b', 'trunk')
        p.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD')
        p.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
      },
    ],
    ['a detached HEAD', (p: ReturnType<typeof loopProject>) => p.git('checkout', '-q', '--detach')],
  ])('[ASK-1] on %s there is no default', async (_where, setUp) => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    setUp(p)
    const t = fakeTerminal('', null)
    const ran = await cli(p.dir, t.terminal)
    expect(t.asked).toHaveLength(2)
    expect(ran.code).toBe(2)
    expect(branches(p)).toEqual([])
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
  })

  it.each([
    ['  add-numbers  ', 'proof-first/add-numbers'],
    ['proof-first/add-numbers', 'proof-first/add-numbers'],
    ['math/add', 'proof-first/math/add'],
  ])('[ASK-1] the answer %j gives %s', async (answer, branch) => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal(answer).terminal)
    expect(ran.code).toBe(0)
    expect(branches(p)).toEqual([branch])
  })

  it.each(['bad..name', 'has space', 'ends-with.lock', 'fix:colon', 'a~1', 'ask?'])("[ASK-1] a name git can't use (%s) is named and asked again", async (bad) => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal(bad, 'add-numbers')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(2)
    expect(ran.stderr).toContain(bad)
    expect(branches(p)).toEqual(['proof-first/add-numbers'])
  })

  it('[ASK-1] a name whose branch exists is named and asked again, and the branch is left alone', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.git('branch', 'proof-first/add-numbers')
    const was = p.git('rev-parse', 'proof-first/add-numbers')
    const t = fakeTerminal('add-numbers', 'add-more')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toHaveLength(2)
    expect(ran.stderr).toContain('proof-first/add-numbers')
    expect(p.git('rev-parse', 'proof-first/add-numbers')).toBe(was)
    expect(branches(p)).toEqual(['proof-first/add-more', 'proof-first/add-numbers'])
    expect(editor.calls()).toHaveLength(1)
  })

  it('[ASK-1] input that ends before an answer cancels the loop', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal(null).terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/cancel/i)
    expect(branches(p)).toEqual([])
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
  })

  it.each([
    ['a missing settings file', ['init'], [] as string[]],
    ['an unknown option', ['--branch'], ['--branch', 'mine']],
    ['an unknown permission mode', ['yolo'], ['--permission-mode', 'yolo']],
  ])('[ASK-1][PERM-1] asks nothing when refused for %s', async (what, named, args) => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor, what === 'a missing settings file' ? { settings: null } : {})
    if (what === 'a missing settings file') p.write({ [CONFIG]: JSON.stringify(settings()) }) // there, but not committed
    const t = fakeTerminal('add-numbers')
    const ran = await cli(p.dir, t.terminal, ...args)
    expect(ran.code).toBe(2)
    for (const n of named) expect(ran.stderr).toContain(n)
    expect(t.asked).toEqual([])
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
    expect(branches(p)).toEqual([])
  })
})

describe('the spec in the editor', () => {
  it("[ASK-2] opens core.editor on a new .md file outside the working tree, starting with an empty line, then the scissors line and the branch's name", async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    await cli(p.dir, fakeTerminal('add-numbers').terminal)
    const calls = editor.calls()
    expect(calls).toHaveLength(1)
    const { file, before } = calls[0]!
    expect(file).toMatch(/\.md$/)
    expect(relative(p.dir, file).startsWith('..')).toBe(true)
    expect(before.startsWith('\n')).toBe(true)
    const lines = before.split('\n')
    const at = lines.indexOf(SCISSORS)
    expect(at).toBeGreaterThan(0)
    expect(lines.slice(0, at).every((l) => l.trim() === '')).toBe(true)
    expect(lines.slice(at + 1).join('\n')).toContain('proof-first/add-numbers')
  })

  it('[ASK-2] GIT_EDITOR wins over core.editor', async () => {
    fakeClaude()
    const configured = fakeEditor()
    const chosen = fakeEditor()
    const p = project(configured)
    process.env.GIT_EDITOR = chosen.command
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(chosen.calls()).toHaveLength(1)
    expect(configured.calls()).toEqual([])
  })

  it('[ASK-2] core.editor in the global git config counts', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = loopProject()
    execFileSync('git', ['config', '--file', process.env.GIT_CONFIG_GLOBAL!, 'core.editor', editor.command])
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
  })

  it('[ASK-2] with no git setting, VISUAL wins over EDITOR', async () => {
    fakeClaude()
    const visual = fakeEditor()
    const plain = fakeEditor()
    const p = loopProject()
    process.env.VISUAL = visual.command
    process.env.EDITOR = plain.command
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(visual.calls()).toHaveLength(1)
    expect(plain.calls()).toEqual([])
  })

  it('[ASK-2] with only EDITOR set, uses it', async () => {
    fakeClaude()
    const plain = fakeEditor()
    const p = loopProject()
    process.env.EDITOR = plain.command
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(plain.calls()).toHaveLength(1)
  })

  it('[ASK-2] runs an editor command with arguments, the way git does', async () => {
    fakeClaude()
    const editor = fakeEditor({ args: '--wait' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    const call = editor.calls()[0]!
    expect(call.argv[0]).toBe('--wait')
    expect(call.argv[call.argv.length - 1]).toBe(call.file)
  })

  it("[ASK-2] the editor gets proof-first's own standard input, output and error", async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    expect(editor.calls()[0]!.stdio).toEqual([0, 1, 2].map(identity))
  })

  it('[ASK-2] the spec is the text above the scissors line, as written, headings included', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ type: TYPED })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain(TYPED.trimEnd())
    expect(prompt).not.toContain('>8')
  })

  it('[ASK-2] the scissors line and everything under it are left out, whatever is written there', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: `Spec line K2P.\n${SCISSORS}\nUnder the line Z9Q.\n` })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain('Spec line K2P.')
    expect(prompt).not.toContain('Z9Q')
    expect(prompt).not.toContain('>8')
  })

  it('[ASK-2] without the scissors line, the whole file is the spec', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: '# Adding\n\nAll of this W4R stays.\n' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(testWriterPrompt(claude)).toContain('# Adding\n\nAll of this W4R stays.')
  })

  it.each([
    ['left as it opened', undefined],
    ['holding only whitespace above the line', `  \n\t\n${SCISSORS}\nnote\n`],
    ['emptied', ''],
  ])('[ASK-2][ASK-1] a spec %s cancels the loop', async (_how, replace) => {
    const claude = fakeClaude()
    const editor = fakeEditor(replace === undefined ? { type: '' } : { replace })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/cancel/i)
    expect(branches(p)).toEqual([])
    expect(claude.calls()).toEqual([])
    expect(editor.calls()).toHaveLength(1)
    expect(existsSync(editor.calls()[0]!.file)).toBe(false)
  })

  it('[ASK-2] an editor that fails stops the loop with exit 2, naming the editor, before any branch', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ exit: 1 })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/editor/i)
    expect(branches(p)).toEqual([])
    expect(claude.calls()).toEqual([])
  })

  it('[ASK-2] the file is removed when the loop reaches approval', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    expect(existsSync(editor.calls()[0]!.file)).toBe(false)
  })

  it('[ASK-2] the file is kept, with its path printed, when the loop stops on an error after the spec was written', async () => {
    fakeClaude({ exit: 1 })
    const editor = fakeEditor({ type: 'Keep this spec V7M.\n' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal('add-numbers').terminal)
    expect(ran.code).toBe(2)
    expect(editor.calls()).toHaveLength(1)
    const file = editor.calls()[0]!.file
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('Keep this spec V7M.')
    expect(ran.output).toContain(file)
  })

  it('[ASK-2] each run writes a new file, so a spec kept from an earlier run is never overwritten', async () => {
    const editor = fakeEditor({ type: 'First spec J5D.\n' })
    const p = project(editor)
    fakeClaude({ exit: 1 })
    expect((await cli(p.dir, fakeTerminal('add-numbers').terminal)).code).toBe(2)
    expect(editor.calls()).toHaveLength(1)
    const kept = editor.calls()[0]!.file
    p.git('branch', '-D', 'proof-first/add-numbers')
    fakeClaude()
    expect((await cli(p.dir, fakeTerminal('add-numbers').terminal)).code).toBe(0)
    const calls = editor.calls()
    expect(calls).toHaveLength(2)
    expect(calls[1]!.file).not.toBe(kept)
    expect(calls[1]!.before).not.toContain('J5D')
    expect(readFileSync(kept, 'utf8')).toContain('First spec J5D.')
  })
})

