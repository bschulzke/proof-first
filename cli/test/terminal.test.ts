// The Io proof-first builds from its process, and the terminal in it.
// Fake streams stand in for the process's. Written from proof/criteria/loop.md.

import { closeSync, openSync, readSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { menu, press, processIo } from '../src/terminal.js'
import { tempDir } from './helpers/loop.js'

function stream(isTTY: boolean): PassThrough & { isTTY: boolean } {
  return Object.assign(new PassThrough(), { isTTY })
}

function proc(tty: { stdin?: boolean; stderr?: boolean } = {}) {
  const stdin = stream(tty.stdin ?? true)
  const stdout = stream(false)
  const stderr = stream(tty.stderr ?? true)
  const written = { stdout: '', stderr: '' }
  stdout.on('data', (b: Buffer) => (written.stdout += b.toString('utf8')))
  stderr.on('data', (b: Buffer) => (written.stderr += b.toString('utf8')))
  return { process: { cwd: () => '/projects/adding-X3', stdin, stdout, stderr }, stdin, written }
}

/** Lets pending stream events run. */
const settle = () => new Promise((done) => setImmediate(done))

describe('the process Io', () => {
  it("[TERM-1] runs in the process's folder and writes to its output", async () => {
    const p = proc()
    const io = processIo(p.process)
    expect(io.cwd).toBe('/projects/adding-X3')
    io.stdout('out-Q1')
    io.stderr('err-Q2')
    await settle()
    expect(p.written.stdout).toBe('out-Q1')
    expect(p.written.stderr).toBe('err-Q2')
  })

  it('[TERM-1] has a terminal when stdin and stderr are both terminals', () => {
    expect(processIo(proc().process).terminal).toBeDefined()
  })

  it.each([
    ['stdin', { stdin: false }],
    ['stderr', { stderr: false }],
    ['either', { stdin: false, stderr: false }],
  ])('[TERM-1] has no terminal when %s is not a terminal', (_which, tty) => {
    expect(processIo(proc(tty).process).terminal).toBeUndefined()
  })
})

/** A chooser that gives these picks in turn; null stands for cancelling or input ending. */
function picks(...given: (number | null)[]) {
  const left = [...given]
  const shown: { question: string; choices: string[]; initial: number }[] = []
  return {
    choose: async (question: string, choices: string[], initial: number) => (shown.push({ question, choices, initial }), left.length > 0 ? left.shift()! : null),
    shown,
  }
}

describe('the terminal', () => {
  it('[TERM-1] shows the question and its choices and resolves to the index picked', async () => {
    const c = picks(1)
    const terminal = processIo(proc().process, c.choose).terminal!
    await expect(terminal.choose('Go on? K8L', ['Go on', 'Cancel'], 1)).resolves.toBe(1)
    expect(c.shown).toEqual([{ question: 'Go on? K8L', choices: ['Go on', 'Cancel'], initial: 1 }])
  })

  it('[TERM-1] asks again and gets the next pick', async () => {
    const terminal = processIo(proc().process, picks(0, 1).choose).terminal!
    await expect(terminal.choose('First?', ['A', 'B'], 1)).resolves.toBe(0)
    await expect(terminal.choose('Second?', ['A', 'B'], 1)).resolves.toBe(1)
  })

  it("[TERM-1] never reads the process's stdin stream itself", async () => {
    const p = proc()
    await processIo(p.process, picks(0).choose).terminal!.choose('Go on?', ['Go on', 'Cancel'], 1)
    expect(p.stdin.listenerCount('data')).toBe(0)
    expect(p.stdin.listenerCount('readable')).toBe(0)
    expect(p.stdin.readableFlowing).not.toBe(true)
  })
})

describe('the menu keys', () => {
  const at = (index: number, count = 3) => ({ index, count })
  const UP = '\x1b[A'
  const DOWN = '\x1b[B'

  it('[TERM-1] down and up move the highlight, wrapping round', () => {
    expect(press(at(0), DOWN)).toEqual(at(1))
    expect(press(at(2), DOWN)).toEqual(at(0))
    expect(press(at(0), UP)).toEqual(at(2))
    expect(press(at(1), UP)).toEqual(at(0))
  })

  it('[TERM-1] the arrow keys work in either form terminals send, and left and right move too', () => {
    expect(press(at(0), '\x1bOB')).toEqual(at(1))
    expect(press(at(1), '\x1bOA')).toEqual(at(0))
    expect(press(at(0), '\x1b[C')).toEqual(at(1))
    expect(press(at(1), '\x1b[D')).toEqual(at(0))
  })

  it('[TERM-1] Enter picks the highlighted choice', () => {
    expect(press(at(1), '\r')).toEqual({ ...at(1), done: 'pick' })
    expect(press(at(2), '\n')).toEqual({ ...at(2), done: 'pick' })
  })

  it('[TERM-1] keys arriving together are applied in order', () => {
    expect(press(at(0), `${DOWN}${DOWN}\r`)).toEqual({ ...at(2), done: 'pick' })
  })

  it('[TERM-1] a number picks that choice, y the first and n the last', () => {
    expect(press(at(0), '2')).toEqual({ ...at(1), done: 'pick' })
    expect(press(at(2), 'y')).toEqual({ ...at(0), done: 'pick' })
    expect(press(at(0), 'n')).toEqual({ ...at(2), done: 'pick' })
  })

  it.each([['Ctrl+D', '\x04'], ['Esc', '\x1b']])('[TERM-1] %s cancels', (_key, input) => {
    expect(press(at(1), input).done).toBe('cancel')
  })

  it('[TERM-1] Ctrl+C interrupts', () => {
    expect(press(at(1), '\x03').done).toBe('interrupt')
  })

  it('[TERM-1] other keys do nothing', () => {
    expect(press(at(1), 'x7 ')).toEqual(at(1))
  })
})

describe('the menu', () => {
  /** Shows the menu reading from a file holding this text, and what is left of it after. */
  async function menuOn(text: string, initial = 1) {
    const file = join(tempDir(), 'stdin.txt')
    writeFileSync(file, text)
    const fd = openSync(file, 'r')
    try {
      const picked = await menu(fd, 'Go on?', ['Go on', 'Cancel'], initial)
      const rest = Buffer.alloc(1024)
      const n = readSync(fd, rest, 0, rest.length, null)
      return { picked, rest: rest.subarray(0, n).toString('utf8') }
    } finally {
      closeSync(fd)
    }
  }

  it('[TERM-1] resolves to the choice picked', async () => {
    expect((await menuOn('\x1b[A\n')).picked).toBe(0)
    expect((await menuOn('2\n')).picked).toBe(1)
  })

  it('[TERM-1] Enter alone picks the choice highlighted at first', async () => {
    expect((await menuOn('\n', 1)).picked).toBe(1)
    expect((await menuOn('\n', 0)).picked).toBe(0)
  })

  it('[TERM-1] resolves to no answer when cancelled or when input ends first', async () => {
    expect((await menuOn('\x1b\x1b')).picked).toBeNull()
    expect((await menuOn('')).picked).toBeNull()
    expect((await menuOn('\x1b[A')).picked).toBeNull()
  })

  it('[TERM-1] never reads past the key that picked, so what is typed next is left for the editor', async () => {
    const read = await menuOn('y\ntyped in the editor\n')
    expect(read.picked).toBe(0)
    expect(read.rest).toBe('\ntyped in the editor\n')
  })
})
