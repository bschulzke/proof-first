// The Io proof-first builds from its process, and the terminal in it.
// Fake streams stand in for the process's. Written from proof/criteria/loop.md.

import { closeSync, openSync, readSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { processIo, readLine } from '../src/terminal.js'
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

/** A terminal on lines given in turn; null stands for input ending. */
function lines(...given: (string | null)[]) {
  const left = [...given]
  let reads = 0
  return { read: async () => (reads++, left.length > 0 ? left.shift()! : null), reads: () => reads }
}

describe('the terminal', () => {
  it('[TERM-1] writes the question to stderr, not stdout, and resolves to the line typed', async () => {
    const p = proc()
    const answer = processIo(p.process, lines('add-numbers').read).terminal!.ask('Branch name for the K8L spec: ')
    await expect(answer).resolves.toBe('add-numbers')
    await settle()
    expect(p.written.stderr).toContain('Branch name for the K8L spec: ')
    expect(p.written.stdout).toBe('')
  })

  it('[TERM-1] drops a Windows line ending too', async () => {
    const answer = processIo(proc().process, lines('add-numbers\r').read).terminal!.ask('Branch? ')
    await expect(answer).resolves.toBe('add-numbers')
  })

  it('[TERM-1] asks again and reads the next line', async () => {
    const p = proc()
    const terminal = processIo(p.process, lines('bad..name', 'add-numbers').read).terminal!
    await expect(terminal.ask('Branch? ')).resolves.toBe('bad..name')
    await expect(terminal.ask('Branch again? ')).resolves.toBe('add-numbers')
    await settle()
    expect(p.written.stderr).toContain('Branch again? ')
  })

  it('[TERM-1] once input has ended, later questions are no answer without reading again', async () => {
    const reader = lines(null)
    const terminal = processIo(proc().process, reader.read).terminal!
    await expect(terminal.ask('Branch? ')).resolves.toBeNull()
    await expect(terminal.ask('Branch again? ')).resolves.toBeNull()
    expect(reader.reads()).toBe(1)
  })

  it("[TERM-1] never reads the process's stdin stream itself", async () => {
    const p = proc()
    await processIo(p.process, lines('y').read).terminal!.ask('Go on? ')
    expect(p.stdin.listenerCount('data')).toBe(0)
    expect(p.stdin.listenerCount('readable')).toBe(0)
    expect(p.stdin.readableFlowing).not.toBe(true)
  })
})

describe('reading a line from standard input', () => {
  /** Standard input from a file holding this text, and what is left of it after the read. */
  async function readFrom(text: string) {
    const file = join(tempDir(), 'stdin.txt')
    writeFileSync(file, text)
    const fd = openSync(file, 'r')
    try {
      const line = await readLine(fd)
      const rest = Buffer.alloc(1024)
      const n = readSync(fd, rest, 0, rest.length, null)
      return { line, rest: rest.subarray(0, n).toString('utf8') }
    } finally {
      closeSync(fd)
    }
  }

  it('[TERM-1] resolves to the line, without its line ending', async () => {
    expect((await readFrom('add-numbers\n')).line).toBe('add-numbers')
  })

  it('[TERM-1] resolves to an empty answer for an empty line', async () => {
    expect((await readFrom('\n')).line).toBe('')
  })

  it('[TERM-1] keeps accents and symbols', async () => {
    expect((await readFrom('café ✓ $HOME\n')).line).toBe('café ✓ $HOME')
  })

  it('[TERM-1] resolves to no answer when input ends first', async () => {
    expect((await readFrom('')).line).toBeNull()
  })

  it('[TERM-1] a line that ends partway, with no line ending, is no answer', async () => {
    expect((await readFrom('add')).line).toBeNull()
  })

  it('[TERM-1] never reads past the end of the line, so what is typed next is left for the editor', async () => {
    const read = await readFrom('y\ntyped in the editor\n')
    expect(read.line).toBe('y')
    expect(read.rest).toBe('typed in the editor\n')
  })
})
