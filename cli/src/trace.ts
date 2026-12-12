import type { Criterion, Finding, TestResult } from './types.js'

/** The criterion IDs a test names, like ["ADD-1"] for "[ADD-1] adds". */
export function criterionTags(testName: string): string[] {
  throw new Error('proof-first: not implemented')
}

/** TRACE findings: criteria without tests, tests without criteria, unknown criteria. */
export function checkTrace(criteria: Criterion[], results: TestResult[]): Finding[] {
  throw new Error('proof-first: not implemented')
}
