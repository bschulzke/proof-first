import type { SourceFile } from './types.js'

/** The approval hash of the protected files, as APPROVE-2 defines it. */
export function approvalHash(files: SourceFile[]): string {
  throw new Error('proof-first: not implemented')
}

/** The hash on a commit message's "Proof-Approved:" line, or null. */
export function approvalTrailer(message: string): string | null {
  throw new Error('proof-first: not implemented')
}
