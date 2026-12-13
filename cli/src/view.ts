// What the tests check: the view of the finished test files that the loop
// prints when it stops for approval. Read from the files alone, with
// TypeScript's parser and type checker; no model and no test runs.
// Criteria: proof/criteria/view.md.

import type { Criterion, ProofConfig } from './types.js'

/**
 * The view of the Vitest and Jest test files in dir, under config's test
 * paths, for these criteria, in their order (VIEW-1 to FLAG-3). dir holds
 * the project's files. Ends with a newline.
 */
export function testView(dir: string, config: ProofConfig, criteria: Criterion[]): string {
  void dir
  void config
  void criteria
  throw new Error('proof-first: not implemented')
}
