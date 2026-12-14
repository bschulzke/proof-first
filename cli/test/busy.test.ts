// The spinner that shows while proof-first works without printing. The
// process's streams are fakes, read back through a small terminal emulator,
// and time is faked. Written from proof/criteria/loop.md, BUSY-1.

import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main } from '../src/cli.js'
import { processIo } from '../src/terminal.js'
import type { AgentAdapter, ProcessStreams } from '../src/types.js'
import { fakeClaude, fakeDeps } from './helpers/claude.js'
import { type Play, fakeAgent, fakeTerminal, firstTestWriter, gapsFound, fixingTestWriter, loopProject, loopWith, nothingFound, specFile, tempDir } from './helpers/loop.js'

const SPIN = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏']

/** What a terminal shows after this output: its lines, where the cursor is, and whether it's hidden. */
interface Screen {
  lines: string[]
  row: number
  col: number
  cursorHidden: boolean
}

/**
 * A small terminal: printable characters, carriage return, newline, and the
 * usual ANSI sequences for moving the cursor, erasing, colours and hiding
 * the cursor. Any other escape sequence fails the test, naming it.
 */
function screen(output: string): Screen {
  const rows: string[][] = [[]]
  let row = 0
  let col = 0
  let cursorHidden = false
  const line = () => {
    while (rows.length <= row) rows.push([])
    return rows[row]!
  }
  const chars = [...output]
  for (let i = 0; i < chars.length; ) {
    const ch = chars[i]!
    if (ch === '\x1b') {
      const rest = chars.slice(i, i + 16).join('')
      const m = /^\x1b\[(\?)?([0-9;]*)([A-Za-z])/.exec(rest)
      if (!m) throw new Error(`The terminal got an escape sequence it doesn't know: ${JSON.stringify(rest)}`)
      i += [...m[0]].length
      const [, private_, params, cmd] = m
      const n = params === '' ? null : Number(params!.split(';')[0])
      if (private_) {
        if (params === '25' && cmd === 'l') cursorHidden = true
        else if (params === '25' && cmd === 'h') cursorHidden = false
        else throw new Error(`The terminal got an escape sequence it doesn't know: ${JSON.stringify(m[0])}`)
        continue
      }
      switch (cmd) {
        case 'A':
          row = Math.max(0, row - (n ?? 1))
          break
        case 'B':
          row += n ?? 1
          line()
          break
        case 'C':
          col += n ?? 1
          break
        case 'D':
          col = Math.max(0, col - (n ?? 1))
          break
        case 'G':
          col = Math.max(0, (n ?? 1) - 1)
          break
        case 'K': {
          const l = line()
          if ((n ?? 0) === 0) l.length = Math.min(l.length, col)
          else if (n === 1) for (let c = 0; c <= col && c < l.length; c++) l[c] = ' '
          else rows[row] = []
          break
        }
        case 'J': {
          if ((n ?? 0) === 0) {
            line().length = Math.min(line().length, col)
            rows.length = row + 1
          } else rows.splice(0, rows.length, ...rows.map(() => []))
          break
        }
        case 'm':
          break
        default:
          throw new Error(`The terminal got an escape sequence it doesn't know: ${JSON.stringify(m[0])}`)
      }
      continue
    }
    if (ch === '\r') col = 0
    else if (ch === '\n') {
      row++
      col = 0
      line()
    } else {
      const l = line()
      while (l.length < col) l.push(' ')
      l[col] = ch
      col++
    }
    i++
  }
  line()
  return { lines: rows.map((l) => l.join('').trimEnd()), row, col, cursorHidden }
}

const hasSpinner = (text: string) => SPIN.some((c) => text.includes(c))

/** A process whose standard error is a terminal, with everything written to stdout and stderr kept in order. */
function term(options: { choose?: (question: string, choices: string[], initial: number) => Promise<number | null> } = {}) {
  let log = ''
  let stdoutLog = ''
  const writable = (isTTY: boolean, own?: (text: string) => void) => ({
    isTTY,
    columns: 80,
    rows: 24,
    write(chunk: unknown, ...rest: unknown[]) {
      const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('utf8')
      log += text
      own?.(text)
      const done = rest.find((r) => typeof r === 'function') as (() => void) | undefined
      done?.()
      return true
    },
  })
  const stdin = Object.assign(new PassThrough(), { isTTY: true })
  const proc = { cwd: () => '/projects/spin-S1', stdin, stdout: writable(false, (text) => (stdoutLog += text)), stderr: writable(true) } as unknown as ProcessStreams
  const io = options.choose ? processIo(proc, options.choose) : processIo(proc)
  return { io, log: () => log, stdoutLog: () => stdoutLog, screen: () => screen(log) }
}

/** The spinner character at the start of the given line, or "" when there's none. */
const spinnerAt = (s: Screen, line: number) => {
  const first = (s.lines[line] ?? '').charAt(0)
  return SPIN.includes(first) ? first : ''
}

describe('the spinner', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('[BUSY-1] shows on the line below the last output within a second of quiet, and not before busy starts', () => {
    const t = term()
    t.io.stderr('proof-first: the test-writer is writing criteria and tests…\n')
    vi.advanceTimersByTime(3000)
    expect(t.log()).toBe('proof-first: the test-writer is writing criteria and tests…\n')
    const stop = t.io.terminal!.busy()
    vi.advanceTimersByTime(1000)
    const s = t.screen()
    expect(s.lines[0]).toBe('proof-first: the test-writer is writing criteria and tests…')
    expect(SPIN).toContain(spinnerAt(s, 1))
    stop()
  })

  it('[BUSY-1] turns to the next character in order, at least every quarter of a second', () => {
    const t = term()
    t.io.stderr('working\n')
    const stop = t.io.terminal!.busy()
    const changes: { at: number; ch: string }[] = []
    let last = ''
    for (let at = 10; at <= 3000; at += 10) {
      vi.advanceTimersByTime(10)
      const ch = spinnerAt(t.screen(), 1)
      if (ch !== last) {
        changes.push({ at, ch })
        last = ch
      }
    }
    stop()
    expect(changes.length).toBeGreaterThan(8)
    expect(changes[0]!.at).toBeLessThanOrEqual(1000)
    for (let i = 1; i < changes.length; i++) {
      expect(changes[i]!.ch).toBe(SPIN[(SPIN.indexOf(changes[i - 1]!.ch) + 1) % SPIN.length])
      expect(changes[i]!.at - changes[i - 1]!.at).toBeLessThanOrEqual(250)
    }
    expect(3000 - changes[changes.length - 1]!.at).toBeLessThanOrEqual(250)
  })

  it('[BUSY-1] is erased before output, so each line written starts a line of its own and no spinner is left', () => {
    const t = term()
    t.io.stderr('first line\n')
    const stop = t.io.terminal!.busy()
    vi.advanceTimersByTime(1500)
    expect(SPIN).toContain(spinnerAt(t.screen(), 1))
    t.io.stderr('[test-writer] > Read src/add.ts\n')
    let s = t.screen()
    expect(s.lines.filter((l) => l !== '')).toEqual(['first line', '[test-writer] > Read src/add.ts'])
    expect(s.cursorHidden).toBe(false)
    vi.advanceTimersByTime(1500)
    expect(SPIN).toContain(spinnerAt(t.screen(), 2))
    t.io.stdout('Criteria and tests for your approval are in the working tree.\n')
    s = t.screen()
    expect(s.lines.filter((l) => l !== '')).toEqual(['first line', '[test-writer] > Read src/add.ts', 'Criteria and tests for your approval are in the working tree.'])
    expect(s.cursorHidden).toBe(false)
    stop()
  })

  it('[BUSY-1] never mixes with output written at any moment', () => {
    const t = term()
    const stop = t.io.terminal!.busy()
    const written: string[] = []
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(37 + ((i * 53) % 700))
      const text = `[cheater] line ${i} of the session`
      written.push(text)
      if (i % 3 === 0) t.io.stdout(`${text}\n`)
      else t.io.stderr(`${text}\n`)
      const s = t.screen()
      expect(s.lines.filter((l) => l !== '')).toEqual(written)
    }
    vi.advanceTimersByTime(2000)
    expect(t.screen().lines.slice(0, 30)).toEqual(written)
    expect(SPIN).toContain(spinnerAt(t.screen(), 30))
    stop()
  })

  it('[BUSY-1] does not show while a question is open, and comes back after', async () => {
    let atQuestion: Screen | null = null
    let release: (() => void) | undefined
    let t: ReturnType<typeof term> | undefined
    t = term({
      choose: () => {
        atQuestion = t!.screen()
        return new Promise<number | null>((done) => (release = () => done(0)))
      },
    })
    t.io.stderr('[test-writer] Write to /etc/Q1D.conf\n')
    const stop = t.io.terminal!.busy()
    await vi.advanceTimersByTimeAsync(1500)
    expect(SPIN).toContain(spinnerAt(t.screen(), 1))
    const answer = t.io.terminal!.choose('[test-writer] Allow?', ['Allow', 'Deny'], 1)
    await vi.advanceTimersByTimeAsync(0)
    expect(atQuestion).not.toBeNull()
    expect(hasSpinner(atQuestion!.lines.join('\n'))).toBe(false)
    expect(atQuestion!.cursorHidden).toBe(false)
    expect(atQuestion!.col).toBe(0)
    const before = t.log()
    await vi.advanceTimersByTimeAsync(3000)
    expect(t.log()).toBe(before)
    release!()
    expect(await answer).toBe(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(hasSpinner(t.screen().lines.join('\n'))).toBe(true)
    stop()
  })

  it('[BUSY-1] draws only on standard error, so standard output gets just what is written to it', () => {
    const t = term()
    const stop = t.io.terminal!.busy()
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(1500)
      t.io.stdout(`summary line ${i}\n`)
      t.io.stderr(`progress line ${i}\n`)
    }
    vi.advanceTimersByTime(1500)
    expect(hasSpinner(t.log())).toBe(true)
    stop()
    expect(t.stdoutLog()).toBe([0, 1, 2, 3, 4].map((i) => `summary line ${i}\n`).join(''))
  })

  it('[BUSY-1] waits while the last output does not end its line, and leaves that text as it is', () => {
    const t = term()
    t.io.stderr('first line\n')
    const stop = t.io.terminal!.busy()
    t.io.stderr('[test-writer] thinking')
    vi.advanceTimersByTime(3000)
    expect(t.screen().lines.filter((l) => l !== '')).toEqual(['first line', '[test-writer] thinking'])
    expect(hasSpinner(t.log())).toBe(false)
    t.io.stderr(' done\n')
    vi.advanceTimersByTime(1500)
    const s = t.screen()
    expect(s.lines.slice(0, 2)).toEqual(['first line', '[test-writer] thinking done'])
    expect(SPIN).toContain(spinnerAt(s, 2))
    stop()
    expect(t.screen().lines.filter((l) => l !== '')).toEqual(['first line', '[test-writer] thinking done'])
  })

  it('[BUSY-1] never hides the cursor; is erased when stopped and draws nothing more', () => {
    const t = term()
    t.io.stderr('done soon\n')
    const stop = t.io.terminal!.busy()
    vi.advanceTimersByTime(1500)
    expect(SPIN).toContain(spinnerAt(t.screen(), 1))
    expect(t.log()).not.toContain('\x1b[?25l')
    stop()
    const s = t.screen()
    expect(hasSpinner(s.lines.join('\n'))).toBe(false)
    expect(t.log()).not.toContain('\x1b[?25l')
    expect(s.row).toBe(1)
    expect(s.col).toBe(0)
    const after = t.log()
    vi.advanceTimersByTime(3000)
    expect(t.log()).toBe(after)
  })
})

describe('the spinner in the loop', () => {
  /** Plays that note whether the spinner was on when each session ran. */
  const noting = (on: () => boolean, seen: boolean[], play?: Play): Play => (dir, session) => {
    seen.push(on())
    play?.(dir, session)
  }

  it('[BUSY-1] runs through every session and is stopped when the loop ends', async () => {
    const p = loopProject()
    const t = fakeTerminal()
    const seen: boolean[] = []
    const on = () => t.spinner.on()
    const fake = fakeAgent({ 'test-writer': [noting(on, seen, firstTestWriter), noting(on, seen, fixingTestWriter)], cheater: [noting(on, seen, gapsFound)] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), t.terminal)
    expect(ran.code).toBe(0)
    expect(seen).toEqual([true, true, true])
    expect(t.spinner.on()).toBe(false)
    expect(t.spinner.events.filter((e) => e.kind === 'start').length).toBeGreaterThan(0)
  })

  it('[BUSY-1] is stopped when the loop stops with exit 2', async () => {
    const p = loopProject()
    const t = fakeTerminal()
    const seen: boolean[] = []
    const fake = fakeAgent({ 'test-writer': [noting(() => t.spinner.on(), seen)], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), t.terminal)
    expect(ran.code).toBe(2)
    expect(seen).toEqual([true])
    expect(t.spinner.on()).toBe(false)
  })

  it('[BUSY-1] is stopped when the loop stops on an unexpected error', async () => {
    const p = loopProject()
    const t = fakeTerminal()
    let onWhenRun = false
    const agent: AgentAdapter = {
      async run() {
        onWhenRun = t.spinner.on()
        throw new Error('the disk is full (R7T)')
      },
    }
    const ran = await loopWith(agent, p.dir, specFile(), t.terminal)
    expect(ran.code).toBe(2)
    expect(onWhenRun).toBe(true)
    expect(t.spinner.on()).toBe(false)
  })

  it('[BUSY-1] spins only with a terminal', async () => {
    const agent: AgentAdapter = {
      async run(session) {
        await new Promise((done) => setTimeout(done, 1500))
        if (session.role === 'test-writer') firstTestWriter(session.dir, session)
        else writeFileSync(session.report, 'Nothing got through.\n')
      },
    }
    const without = await loopWith(agent, loopProject().dir, specFile())
    expect(without.code).toBe(0)
    expect(hasSpinner(without.output)).toBe(false)
    const t = fakeTerminal()
    const withTerminal = await loopWith(agent, loopProject().dir, specFile(), t.terminal)
    expect(withTerminal.code).toBe(0)
    expect(t.spinner.events.map((e) => e.kind)).toContain('start')
  })

  describe('with the editor', () => {
    let saved: string | undefined
    beforeEach(() => {
      saved = process.env.GIT_EDITOR
      delete process.env.GIT_EDITOR
    })
    afterEach(() => {
      if (saved === undefined) delete process.env.GIT_EDITOR
      else process.env.GIT_EDITOR = saved
    })

    it('[BUSY-1] starts only after the question and the editor are done', async () => {
      fakeClaude()
      const dir = tempDir('proof-first-editor-')
      const script = join(dir, 'editor.cjs')
      const closed = join(dir, 'closed-at')
      writeFileSync(
        script,
        `const fs = require('node:fs')
const file = process.argv[process.argv.length - 1]
fs.writeFileSync(file, 'Add two numbers.\\n' + fs.readFileSync(file, 'utf8'))
fs.writeFileSync(${JSON.stringify(closed)}, String(Date.now()))
`,
      )
      chmodSync(script, 0o755)
      const p = loopProject()
      p.git('config', 'core.editor', `"${process.execPath}" "${script}"`)
      p.write({ 'scratch-B2.txt': 'mine\n' })
      const t = fakeTerminal('Go on')
      const code = await main([], { cwd: p.dir, stdout: () => {}, stderr: () => {}, terminal: t.terminal }, fakeDeps())
      expect(code).toBe(0)
      expect(t.menus).toHaveLength(2)
      expect(t.menus[0]!.spinner).toBe(false)
      const starts = t.spinner.events.filter((e) => e.kind === 'start')
      expect(starts.length).toBeGreaterThan(0)
      expect(starts[0]!.at).toBeGreaterThanOrEqual(Number(readFileSync(closed, 'utf8')))
      expect(t.spinner.on()).toBe(false)
    })
  })
})
