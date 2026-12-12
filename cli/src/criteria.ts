import type { Criterion, SourceFile } from './types.js'

/** Thrown for criteria files that can't be read. The message names the file. */
export class CriteriaError extends Error {
  override name = 'CriteriaError'
}

/** Every criterion in the given criteria files. Throws CriteriaError. */
export function parseCriteria(files: SourceFile[]): Criterion[] {
  throw new Error('proof-first: not implemented')
}
