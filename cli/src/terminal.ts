// The Io for the process proof-first runs as, with its terminal when it runs
// in one. Criteria: proof/criteria/loop.md, TERM-1.

import { spawn } from 'node:child_process'
import type { Io, ProcessStreams, Terminal } from './types.js'

/** Reads one line of the developer's answer, without its line ending, or null when input ends first. */
export type LineReader = () => Promise<string | null>

/** The Io for this process: its folder, its output, and its terminal when stdin and stderr are both terminals. */
export function processIo(proc: ProcessStreams, read: LineReader = () => readLine('inherit')): Io {
  const io: Io = {
    cwd: proc.cwd(),
    stdout: (text) => void proc.stdout.write(text),
    stderr: (text) => void proc.stderr.write(text),
  }
  if (proc.stdin.isTTY && proc.stderr.isTTY) io.terminal = terminal(proc, read)
  return io
}

function terminal(proc: ProcessStreams, read: LineReader): Terminal {
  let ended = false
  return {
    async ask(question) {
      proc.stderr.write(question)
      if (ended) return null
      const line = await read()
      if (line === null) ended = true
      return line === null ? null : line.replace(/\r$/, '')
    },
  }
}

// Reads a byte at a time, so it never takes anything typed after the line,
// and exits once it has the line, so nothing is left reading the terminal.
const READER = `
const fs = require('node:fs')
const byte = Buffer.alloc(1)
const line = []
const pause = new Int32Array(new SharedArrayBuffer(4))
for (;;) {
  let n
  try {
    n = fs.readSync(0, byte, 0, 1, null)
  } catch (error) {
    if (error.code === 'EAGAIN') { Atomics.wait(pause, 0, 0, 20); continue }
    if (error.code === 'EOF') n = 0
    else throw error
  }
  if (n === 0) process.exit(3)
  if (byte[0] === 0x0a) break
  line.push(byte[0])
}
process.stdout.write(Buffer.from(line), () => process.exit(0))
`

/**
 * Reads one line from standard input in a short-lived child process, so
 * proof-first itself never reads the terminal. On Windows a read that
 * proof-first stopped could still take keys meant for the editor.
 */
export function readLine(input: 'inherit' | number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-e', READER], { stdio: [input, 'pipe', 'inherit'] })
    const out: Buffer[] = []
    child.stdout!.on('data', (chunk: Buffer) => out.push(chunk))
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString('utf8'))
      else if (code === 3) resolve(null)
      else reject(new Error(`Couldn't read the answer from the terminal (exit ${code}).`))
    })
  })
}
