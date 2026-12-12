import type { MutationResult } from './types.js'

/** MUT findings for a mutation-testing-elements report and the files a change touched. */
export function checkMutation(report: unknown, changedFiles: string[], threshold: number): MutationResult {
  throw new Error('proof-first: not implemented')
}
