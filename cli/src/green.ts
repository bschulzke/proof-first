import type { Finding, TestResult } from './types.js'

/** GREEN findings for a test run at head. */
export function checkGreen(results: TestResult[]): Finding[] {
  throw new Error('proof-first: not implemented')
}
