import type { TestResult } from './types.js'

/** Thrown for text that isn't JUnit XML. */
export class JUnitError extends Error {
  override name = 'JUnitError'
}

/** Every test case in a JUnit XML report. Throws JUnitError. */
export function parseJUnit(xml: string): TestResult[] {
  throw new Error('proof-first: not implemented')
}
