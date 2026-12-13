// The Io for the process proof-first runs as, with its terminal when it runs
// in one. Criteria: proof/criteria/loop.md, TERM-1.

import { spawn } from 'node:child_process'
import type { Io, ProcessStreams, Terminal } from './types.js'

/** Shows a menu and resolves to the index picked, or null when cancelled or input ends. */
export type Chooser = (question: string, choices: string[], initial: number) => Promise<number | null>

/** The Io for this process: its folder, its output, and its terminal when stdin and stderr are both terminals. */
export function processIo(proc: ProcessStreams, choose: Chooser = (q, c, i) => menu('inherit', q, c, i)): Io {
  const spinner = proc.stdin.isTTY && proc.stderr.isTTY ? new Spinner((text) => void proc.stderr.write(text)) : null
  const io: Io = {
    cwd: proc.cwd(),
    stdout: (text) => {
      spinner?.before(text)
      proc.stdout.write(text)
    },
    stderr: (text) => {
      spinner?.before(text)
      proc.stderr.write(text)
    },
  }
  if (spinner) io.terminal = terminal(choose, spinner)
  return io
}

function terminal(choose: Chooser, spinner: Spinner): Terminal {
  return {
    async choose(question, choices, initial) {
      spinner.pause()
      try {
        return await choose(question, choices, initial)
      } finally {
        spinner.resume()
      }
    },
    busy: () => spinner.start(),
  }
}

const FRAMES = [...'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏']
const TICK_MS = 100
/** Ticks of quiet before the spinner shows. */
const QUIET_TICKS = 5

/**
 * BUSY-1: a spinner at the start of the line below the last output, on
 * standard error. It's erased before anything is written, waits while the
 * last output doesn't end its line, and never hides the cursor.
 */
class Spinner {
  private timer: ReturnType<typeof setInterval> | null = null
  private drawn = false
  private lineOpen = false
  private paused = 0
  private quiet = 0
  private frame = 0

  constructor(private readonly write: (text: string) => void) {}

  /** Starts spinning. Returns the function that stops it and erases it. */
  start(): () => void {
    if (this.timer) return () => {}
    this.quiet = 0
    const timer = setInterval(() => this.tick(), TICK_MS)
    timer.unref?.()
    this.timer = timer
    return () => {
      if (this.timer !== timer) return
      clearInterval(timer)
      this.timer = null
      this.erase()
    }
  }

  /** Called before text is written to standard output or standard error. */
  before(text: string): void {
    if (text === '') return
    this.erase()
    this.lineOpen = !text.endsWith('\n')
    this.quiet = 0
  }

  /** No spinner while a question is open. */
  pause(): void {
    this.paused++
    this.erase()
  }

  resume(): void {
    this.paused--
    this.quiet = 0
  }

  private tick(): void {
    this.quiet++
    if (this.paused > 0 || this.lineOpen || this.quiet < QUIET_TICKS) return
    this.write(`\r${FRAMES[this.frame]}`)
    this.frame = (this.frame + 1) % FRAMES.length
    this.drawn = true
  }

  private erase(): void {
    if (!this.drawn) return
    this.write('\r\x1b[K')
    this.drawn = false
  }
}

/** Where the highlight is, and whether a choice was made. */
export interface MenuState {
  index: number
  count: number
  done?: 'pick' | 'cancel' | 'interrupt'
}

/**
 * The menu's keys, applied in order until a choice is made: up and down
 * (or left, right, k, j, Tab) move the highlight round the choices, Enter
 * picks the highlighted one, a number picks that choice, y picks the first
 * and n the last, Esc or Ctrl+D cancels, and Ctrl+C interrupts proof-first,
 * as it does anywhere else. Other keys do nothing.
 */
export function press(state: MenuState, input: string): MenuState {
  let { index } = state
  const count = state.count
  for (let at = 0; at < input.length; ) {
    let key = input[at]!
    if (key === '\x1b' && (input[at + 1] === '[' || input[at + 1] === 'O') && at + 2 < input.length) key = input.slice(at, at + 3)
    at += key.length
    if (['\x1b[A', '\x1bOA', '\x1b[D', '\x1bOD', 'k'].includes(key)) index = (index + count - 1) % count
    else if (['\x1b[B', '\x1bOB', '\x1b[C', '\x1bOC', 'j', '\t'].includes(key)) index = (index + 1) % count
    else if (key === '\r' || key === '\n') return { index, count, done: 'pick' }
    else if (key === '\x03') return { index, count, done: 'interrupt' }
    else if (key === '\x04' || key === '\x1b') return { index, count, done: 'cancel' }
    else if (key === 'y' || key === 'Y') return { index: 0, count, done: 'pick' }
    else if (key === 'n' || key === 'N') return { index: count - 1, count, done: 'pick' }
    else if (key >= '1' && key <= '9' && Number(key) <= count) return { index: Number(key) - 1, count, done: 'pick' }
  }
  return { index, count }
}

// Runs in a short-lived child process, so proof-first itself never reads the
// terminal: on Windows a read it had stopped could still take keys meant for
// the editor. It draws the menu on stderr and prints the index picked.
function child(question: string, choices: string[], initial: number): void {
  const fs = require('node:fs') as typeof import('node:fs')
  const out = (text: string) => fs.writeSync(2, text)
  let state: MenuState = { index: initial, count: choices.length }
  // A long choice wraps, so the menu can take more lines than it has choices.
  const rows = (text: string) => Math.max(1, Math.ceil(text.length / (process.stderr.columns || 80)))
  const menuRows = () => choices.reduce((sum, c) => sum + rows(`> ${c}`), 0)
  const finish = () => {
    const picked = state.done === 'pick' ? choices[state.index] : 'cancelled'
    // Hand the terminal back as it was: on Windows the console's input mode
    // is shared, and node doesn't restore it on exit, so the editor would
    // start in raw mode.
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
    if (process.stdin.isTTY) out(`\x1b[${rows(question) + menuRows()}A\r\x1b[0J`)
    out(`${question} \x1b[36m${picked}\x1b[0m\n\x1b[?25h`)
    if (state.done === 'pick') process.stdout.write(String(state.index), () => process.exit(0))
    else process.exit(state.done === 'interrupt' ? 130 : 3)
  }
  if (!process.stdin.isTTY) {
    // Not a terminal: read up to the end of a line, a byte at a time, and never past it.
    const byte = Buffer.alloc(1)
    const next = (): string => {
      let n: number
      try {
        n = fs.readSync(0, byte, 0, 1, null)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EOF') n = 0
        else throw error
      }
      if (n === 0) process.exit(3)
      return byte.toString('latin1')
    }
    for (;;) {
      let key = next()
      // An arrow key comes as Esc and two more bytes.
      if (key === '\x1b') {
        key += next()
        if (key === '\x1b[' || key === '\x1bO') key += next()
      }
      state = press(state, key)
      if (state.done) return finish()
    }
  }
  const draw = (again: boolean) => {
    if (again) out(`\x1b[${menuRows()}A\r\x1b[0J`)
    out(choices.map((c, i) => `\r${i === state.index ? `\x1b[36m> ${c}\x1b[0m` : `  ${c}`}\n`).join(''))
  }
  out(`\x1b[?25l${question}\n`)
  draw(false)
  process.stdin.setRawMode(true)
  process.stdin.on('data', (chunk: Buffer) => {
    state = press(state, chunk.toString('utf8'))
    if (state.done) return finish()
    draw(true)
  })
}

/** Shows the menu in a child process reading from input. Resolves to the index picked, or null when cancelled or input ends. */
export function menu(input: 'inherit' | number, question: string, choices: string[], initial: number): Promise<number | null> {
  const script = `${press.toString()}\n${child.toString()}\nchild(${JSON.stringify(question)}, ${JSON.stringify(choices)}, ${initial})\n`
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, ['-e', script], { stdio: [input, 'pipe', 'inherit'] })
    const out: Buffer[] = []
    proc.stdout!.on('data', (chunk: Buffer) => out.push(chunk))
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code === 0) resolve(Number(Buffer.concat(out).toString('utf8')))
      else if (code === 3) resolve(null)
      else if (code === 130) {
        // Ctrl+C in the menu stops proof-first, as it would at any other time.
        process.kill(process.pid, 'SIGINT')
        resolve(null)
      }
      else reject(new Error(`Couldn't read the answer from the terminal (exit ${code}).`))
    })
  })
}
