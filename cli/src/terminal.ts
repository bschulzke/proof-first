// The Io for the process proof-first runs as, with its terminal when it runs
// in one. Criteria: proof/criteria/loop.md, TERM-1.

import type { Io, ProcessStreams, Terminal } from './types.js'

/** The Io for this process: its folder, its output, and its terminal when stdin and stderr are both terminals. */
export function processIo(proc: ProcessStreams): Io {
  const io: Io = {
    cwd: proc.cwd(),
    stdout: (text) => void proc.stdout.write(text),
    stderr: (text) => void proc.stderr.write(text),
  }
  if (proc.stdin.isTTY && proc.stderr.isTTY) io.terminal = terminal(proc)
  return io
}

function terminal(proc: ProcessStreams): Terminal {
  const stdin = proc.stdin
  let ended = false
  return {
    ask(question) {
      proc.stderr.write(question)
      if (ended) return Promise.resolve(null)
      return new Promise((answer) => {
        const parts: Buffer[] = []
        const stop = () => {
          stdin.off('data', onData)
          stdin.off('end', onEnd)
          // Stop reading, so the editor gets the terminal.
          stdin.pause()
        }
        const onData = (chunk: Buffer | string) => {
          const bytes = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
          const newline = bytes.indexOf(0x0a)
          if (newline === -1) return void parts.push(bytes)
          parts.push(bytes.subarray(0, newline))
          stop()
          // Whatever came after the line stays unread.
          const rest = bytes.subarray(newline + 1)
          if (rest.length > 0) stdin.unshift(rest)
          answer(Buffer.concat(parts).toString('utf8').replace(/\r$/, ''))
        }
        const onEnd = () => {
          ended = true
          stop()
          answer(null)
        }
        stdin.on('data', onData)
        stdin.on('end', onEnd)
        stdin.resume()
      })
    },
  }
}
