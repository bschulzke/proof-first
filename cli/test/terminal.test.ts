// The Io proof-first builds from its process, and the terminal in it.
// Fake streams stand in for the process's. Written from proof/criteria/loop.md.

import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { processIo } from '../src/terminal.js'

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

describe('the terminal', () => {
  it('[TERM-1] writes the question to stderr, not stdout, and resolves to the line typed, without its line ending', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch name for the K8L spec: ')
    await settle()
    expect(p.written.stderr).toContain('Branch name for the K8L spec: ')
    expect(p.written.stdout).toBe('')
    p.stdin.write('add-numbers\n')
    await expect(answer).resolves.toBe('add-numbers')
  })

  it('[TERM-1] drops a Windows line ending too', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.write('add-numbers\r\n')
    await expect(answer).resolves.toBe('add-numbers')
  })

  it('[TERM-1] resolves to an empty answer for an empty line', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.write('\n')
    await expect(answer).resolves.toBe('')
  })

  it('[TERM-1] resolves to no answer when input ends first', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.end()
    await expect(answer).resolves.toBeNull()
  })

  it('[TERM-1] a line that ends partway, with no line ending, is no answer', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.write('add')
    await settle()
    p.stdin.end()
    await expect(answer).resolves.toBeNull()
  })

  it('[TERM-1] reads up to the end of a line that arrives in pieces', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.write('add-')
    await settle()
    p.stdin.write('num')
    await settle()
    p.stdin.write('bers\n')
    await expect(answer).resolves.toBe('add-numbers')
  })

  it('[TERM-1] asks again and reads the next line', async () => {
    const p = proc()
    const terminal = processIo(p.process).terminal!
    const first = terminal.ask('Branch? ')
    p.stdin.write('bad..name\n')
    await expect(first).resolves.toBe('bad..name')
    const second = terminal.ask('Branch again? ')
    await settle()
    expect(p.written.stderr).toContain('Branch again? ')
    p.stdin.write('add-numbers\n')
    await expect(second).resolves.toBe('add-numbers')
  })

  it('[TERM-1] stops reading stdin once a question is answered', async () => {
    const p = proc()
    const answer = processIo(p.process).terminal!.ask('Branch? ')
    p.stdin.write('add-numbers\n')
    await answer
    await settle()
    expect(p.stdin.listenerCount('data')).toBe(0)
    expect(p.stdin.listenerCount('readable')).toBe(0)
    expect(p.stdin.readableFlowing).not.toBe(true)
    p.stdin.write('typed in the editor\n')
    await settle()
    expect(p.stdin.read()?.toString('utf8')).toBe('typed in the editor\n')
  })
})
