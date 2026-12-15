// "proof-first update": brings a project set up by an older proof-first up
// to what this version's init writes. Criteria: proof/criteria/update.md.

import type { Io } from './cli.js'

/**
 * Runs "proof-first update <options>" in the git repository at io.cwd.
 * Resolves to the exit code: 0 when it's up to date, 2 when it was refused or
 * cancelled and nothing was written.
 */
export async function update(_argv: string[], _io: Io): Promise<number> {
  throw new Error('proof-first: not implemented')
}
