import type { Io } from './cli.js'

/**
 * Runs "proof-first init <options>": sets up the git repository at io.cwd to
 * use proof-first. Resolves to the exit code: 0 when it's set up, 2 when it
 * was refused and nothing was written.
 */
export async function init(argv: string[], io: Io): Promise<number> {
  throw new Error('proof-first: not implemented')
}
