// Running the loop without --spec in a terminal: it opens git's editor for
// the spec, after asking whether to go on when the working tree has changes.
// A fake terminal answers, a fake editor stands in for the developer's, and a
// fake "claude" on PATH runs the sessions. Written from proof/criteria/loop.md.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, fstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import type { Terminal } from '../src/types.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import { CRITERIA, repoState } from './helpers/fixture.js'
import { fakeTerminal, filesIn, loopProject, specFile, tempDir } from './helpers/loop.js'

const NOTES = [
  '<!-- proof-first: write the spec anywhere in this file, then save and quit. -->',
  '<!-- proof-first: these two notes are left out. An empty spec cancels. -->',
]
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
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) }, fakeDeps())
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/** The test-writer's prompt, as the fake claude received it. */
const testWriterPrompt = (claude: ReturnType<typeof fakeClaude>) => {
  const call = claude.calls().find((c) => c.role === 'test-writer')
  return call ? call.prompt : ''
}

describe('running with no command', () => {
  it('[LOOP-1][EDIT-1] opens the editor and runs the loop in the working tree', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal()
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
    expect(editor.calls()).toHaveLength(1)
    expect(claude.calls().map((c) => c.role)).toEqual(['test-writer', 'cheater'])
    expect(filesIn(p.dir)['proof/criteria/add.md']).toBe(CRITERIA)
    expect(ran.stdout).toMatch(/^git commit -S --trailer "Proof-Approved: [0-9a-f]{64}"$/m)
  })

  it('[LOOP-1] runs the same way after the loop command', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal, 'loop')
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    expect(filesIn(p.dir)['proof/criteria/add.md']).toBe(CRITERIA)
  })

  it('[LOOP-1] takes --spec and --permission-mode with no command', async () => {
    const claude = fakeClaude()
    const p = loopProject()
    const ran = await cli(p.dir, undefined, '--spec', specFile(), '--permission-mode', 'plan')
    expect(ran.code).toBe(0)
    expect(filesIn(p.dir)['proof/criteria/add.md']).toBe(CRITERIA)
    expect(claude.calls()).toHaveLength(2)
    for (const c of claude.calls()) expect(c.options.permissionMode).toBe('plan')
  })

  it('[LOOP-1] with no command and no terminal, is refused saying it needs --spec', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const before = filesIn(p.dir)
    const ran = await cli(p.dir, undefined)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('--spec')
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[EDIT-1] with --spec, opens no editor, even in a terminal', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const t = fakeTerminal('Quit')
    const ran = await cli(p.dir, t.terminal, '--spec', specFile())
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
    expect(editor.calls()).toEqual([])
  })

  it('[LOOP-2] leaves git as it was, with changes there at the start', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.write({ 'src/other.js': 'export const other = 2\n', 'notes.txt': 'not committed\n' })
    p.git('add', 'notes.txt')
    const gitOnly = (s: ReturnType<typeof repoState>) => ({ ...s, status: undefined, unstaged: undefined })
    const before = gitOnly(repoState(p))
    const ran = await cli(p.dir, fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(gitOnly(repoState(p))).toEqual(before)
    expect(filesIn(p.dir)['notes.txt']).toBe('not committed\n')
    expect(filesIn(p.dir)['src/other.js']).toBe('export const other = 2\n')
  })
})

describe('a working tree with changes, from the command line', () => {
  it('[TREE-1] asks before the editor opens, and the editor opens after a yes', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.write({ 'scratch-P8.txt': 'mine\n' })
    let editorCallsWhenAsked = -1
    const asked: string[] = []
    const ran = await cli(p.dir, {
      async choose(question) {
        asked.push(question)
        // What next? is cancelled, which quits (PICK-1).
        if (question === 'What next?') return null
        editorCallsWhenAsked = editor.calls().length
        return 0
      },
      busy: () => () => {},
    })
    expect(ran.code).toBe(0)
    expect(asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
    expect(ran.stderr + asked.join('\n')).toContain('scratch-P8.txt')
    expect(editorCallsWhenAsked).toBe(0)
    expect(editor.calls()).toHaveLength(1)
  })

  it('[TREE-1] a no opens no editor and runs no session', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    p.write({ 'scratch-P8.txt': 'mine\n' })
    const before = filesIn(p.dir)
    const t = fakeTerminal('n')
    const ran = await cli(p.dir, t.terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/cancel/i)
    expect(t.asked).toHaveLength(1)
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[TREE-1] with --spec in a terminal, still asks', async () => {
    fakeClaude()
    const p = loopProject()
    p.write({ 'scratch-P8.txt': 'mine\n' })
    const t = fakeTerminal('y')
    const ran = await cli(p.dir, t.terminal, '--spec', specFile())
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
  })

  it.each([
    ['a missing settings file', ['init'], [] as string[]],
    ['an unknown option', ['--branch'], ['--branch', 'mine']],
    ['an unknown permission mode', ['yolo'], ['--permission-mode', 'yolo']],
  ])('[TREE-1][PERM-1] asks nothing when refused for %s', async (what, named, args) => {
    const claude = fakeClaude()
    const editor = fakeEditor()
    const p = project(editor, what === 'a missing settings file' ? { settings: null } : {})
    p.write({ 'scratch-P8.txt': 'mine\n' }) // a change that would be asked about
    const t = fakeTerminal('y')
    const ran = await cli(p.dir, t.terminal, ...args)
    expect(ran.code).toBe(2)
    for (const n of named) expect(ran.stderr).toContain(n)
    expect(t.asked).toEqual([])
    expect(editor.calls()).toEqual([])
    expect(claude.calls()).toEqual([])
  })
})

describe('the spec in the editor', () => {
  it('[EDIT-1] opens core.editor on a new .md file outside the working tree, holding an empty line and the two notes', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    await cli(p.dir, fakeTerminal().terminal)
    const calls = editor.calls()
    expect(calls).toHaveLength(1)
    const { file, before } = calls[0]!
    expect(file).toMatch(/\.md$/)
    expect(relative(p.dir, file).startsWith('..')).toBe(true)
    expect(before).toBe(`\n${NOTES.join('\n')}\n`)
  })

  it('[EDIT-1] GIT_EDITOR wins over core.editor', async () => {
    fakeClaude()
    const configured = fakeEditor()
    const chosen = fakeEditor()
    const p = project(configured)
    process.env.GIT_EDITOR = chosen.command
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(chosen.calls()).toHaveLength(1)
    expect(configured.calls()).toEqual([])
  })

  it('[EDIT-1] core.editor in the global git config counts', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = loopProject()
    execFileSync('git', ['config', '--file', process.env.GIT_CONFIG_GLOBAL!, 'core.editor', editor.command])
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
  })

  it('[EDIT-1] with no git setting, VISUAL wins over EDITOR', async () => {
    fakeClaude()
    const visual = fakeEditor()
    const plain = fakeEditor()
    const p = loopProject()
    process.env.VISUAL = visual.command
    process.env.EDITOR = plain.command
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(visual.calls()).toHaveLength(1)
    expect(plain.calls()).toEqual([])
  })

  it('[EDIT-1] core.editor wins over VISUAL and EDITOR', async () => {
    fakeClaude()
    const configured = fakeEditor()
    const visual = fakeEditor()
    const plain = fakeEditor()
    const p = project(configured)
    process.env.VISUAL = visual.command
    process.env.EDITOR = plain.command
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(configured.calls()).toHaveLength(1)
    expect(visual.calls()).toEqual([])
    expect(plain.calls()).toEqual([])
  })

  it('[EDIT-1] with only EDITOR set, uses it', async () => {
    fakeClaude()
    const plain = fakeEditor()
    const p = loopProject()
    process.env.EDITOR = plain.command
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(plain.calls()).toHaveLength(1)
  })

  it('[EDIT-1] runs an editor command with arguments, the way git does', async () => {
    fakeClaude()
    const editor = fakeEditor({ args: '--wait' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    const call = editor.calls()[0]!
    expect(call.argv[0]).toBe('--wait')
    expect(call.argv[call.argv.length - 1]).toBe(call.file)
  })

  it("[EDIT-1] the editor gets proof-first's own standard input, output and error", async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    expect(editor.calls()[0]!.stdio).toEqual([0, 1, 2].map(identity))
  })

  it('[EDIT-1] the spec is the text written, as written, headings included, without the notes', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ type: TYPED })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain(TYPED.trimEnd())
    expect(prompt).not.toContain('<!-- proof-first')
  })

  it('[EDIT-1] text typed between or under the notes counts too', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: `\n${NOTES[0]}\nBetween them K2P.\n${NOTES[1]}\nUnder them Z9Q.\n` })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain('Between them K2P.')
    expect(prompt).toContain('Under them Z9Q.')
    expect(prompt).not.toContain('<!-- proof-first')
  })

  it('[EDIT-1] the notes are left out with Windows line endings too', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: `Spec line R8W.\r\n${NOTES[0]}\r\n${NOTES[1]}\r\n` })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain('Spec line R8W.')
    expect(prompt).not.toContain('<!-- proof-first')
  })

  it('[EDIT-1] only lines that are exactly a note are left out', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: `Passwords need >8 characters, Q3T.\nQuote: ${NOTES[0]} G6H.\n${NOTES[1]}\n` })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    const prompt = testWriterPrompt(claude)
    expect(prompt).toContain('Passwords need >8 characters, Q3T.')
    expect(prompt).toContain('G6H.')
  })

  it('[EDIT-1] without the notes, the whole file is the spec', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ replace: '# Adding\n\nAll of this W4R stays.\n' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(testWriterPrompt(claude)).toContain('# Adding\n\nAll of this W4R stays.')
  })

  it.each([
    ['left as it opened', undefined],
    ['holding only whitespace besides the notes', `  \n\t\n${NOTES[0]}\n \n${NOTES[1]}\n`],
    ['emptied', ''],
  ])('[EDIT-1] a spec %s cancels the loop', async (_how, replace) => {
    const claude = fakeClaude()
    const editor = fakeEditor(replace === undefined ? { type: '' } : { replace })
    const p = project(editor)
    const before = filesIn(p.dir)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/cancel/i)
    expect(filesIn(p.dir)).toEqual(before)
    expect(claude.calls()).toEqual([])
    expect(editor.calls()).toHaveLength(1)
    expect(existsSync(editor.calls()[0]!.file)).toBe(false)
  })

  it('[EDIT-1] an editor that fails stops the loop with exit 2, naming the editor, and changes nothing', async () => {
    const claude = fakeClaude()
    const editor = fakeEditor({ exit: 1 })
    const p = project(editor)
    const before = filesIn(p.dir)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/editor/i)
    expect(filesIn(p.dir)).toEqual(before)
    expect(claude.calls()).toEqual([])
  })

  it('[EDIT-1] the file is removed when the loop reaches approval', async () => {
    fakeClaude()
    const editor = fakeEditor()
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(0)
    expect(editor.calls()).toHaveLength(1)
    expect(existsSync(editor.calls()[0]!.file)).toBe(false)
  })

  it('[EDIT-1] the file is kept, with its path printed, when the loop stops on an error after the spec was written', async () => {
    fakeClaude({ fail: 'crashed' })
    const editor = fakeEditor({ type: 'Keep this spec V7M.\n' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(2)
    expect(editor.calls()).toHaveLength(1)
    const file = editor.calls()[0]!.file
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('Keep this spec V7M.')
    expect(ran.output).toContain(file)
  })

  it('[EDIT-1] the file is kept, with its path printed, when the test-writer changes nothing', async () => {
    fakeClaude({ idle: true })
    const editor = fakeEditor({ type: 'Keep this spec too, D4N.\n' })
    const p = project(editor)
    const ran = await cli(p.dir, fakeTerminal().terminal)
    expect(ran.code).toBe(2)
    expect(editor.calls()).toHaveLength(1)
    const file = editor.calls()[0]!.file
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('Keep this spec too, D4N.')
    expect(ran.output).toContain(file)
  })

  it('[EDIT-1] each run writes a new file, so a spec kept from an earlier run is never overwritten', async () => {
    const editor = fakeEditor({ type: 'First spec J5D.\n' })
    const p = project(editor)
    fakeClaude({ fail: 'crashed' })
    expect((await cli(p.dir, fakeTerminal().terminal)).code).toBe(2)
    expect(editor.calls()).toHaveLength(1)
    const kept = editor.calls()[0]!.file
    fakeClaude()
    expect((await cli(p.dir, fakeTerminal().terminal)).code).toBe(0)
    const calls = editor.calls()
    expect(calls).toHaveLength(2)
    expect(calls[1]!.file).not.toBe(kept)
    expect(calls[1]!.before).not.toContain('J5D')
    expect(readFileSync(kept, 'utf8')).toContain('First spec J5D.')
  })
})

