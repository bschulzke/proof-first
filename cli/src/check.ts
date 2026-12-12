import type { CheckReport } from './types.js'

/** Thrown when the check can't run at all, such as a missing ref or unreadable settings. */
export class CheckError extends Error {
  override name = 'CheckError'
}

export interface CheckOptions {
  /** The repository's root folder. */
  repo: string
  base: string
  /** Defaults to "HEAD". */
  head?: string
}

/** Runs every check on the change from base to head. Throws CheckError. */
export async function runCheck(options: CheckOptions): Promise<CheckReport> {
  throw new Error('proof-first: not implemented')
}

/** The approval hash of the protected files at a commit. Throws CheckError. */
export async function hashAt(repo: string, ref?: string): Promise<string> {
  throw new Error('proof-first: not implemented')
}
