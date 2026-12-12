import type { Finding, ProofConfig, TestResult } from './types.js'

/** RED findings for a test run against the approved commit. */
export function checkRed(results: TestResult[], red: ProofConfig['red']): Finding[] {
  throw new Error('proof-first: not implemented')
}
