// The Io for the process proof-first runs as, with its terminal when it runs
// in one. Criteria: proof/criteria/loop.md, TERM-1.

import type { Io, ProcessStreams } from './types.js'

/** The Io for this process: its folder, its output, and its terminal when stdin and stderr are both terminals. */
export function processIo(proc: ProcessStreams): Io {
  void proc
  throw new Error('proof-first: not implemented')
}
