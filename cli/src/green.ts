import type { Finding, TestResult } from './types.js'

/** GREEN findings for a test run at head. */
export function checkGreen(results: TestResult[]): Finding[] {
  if (results.length === 0) return [{ rule: 'GREEN-1', message: 'The test run at head ran no tests' }]
  const findings: Finding[] = []
  for (const result of results) {
    if (result.status === 'passed') continue
    const detail = result.message ? `: ${result.message}` : ''
    findings.push({ rule: 'GREEN-1', message: `The test "${result.name}" ${describe(result.status)} at head${detail}` })
  }
  return findings
}

/**
 * GREEN-2: every test that ran on the approved commit still runs at head, so
 * leaving a test out can't make a change pass. Skipped tests still run (GREEN-1).
 */
export function checkStillRunning(approved: TestResult[], head: TestResult[]): Finding[] {
  const atHead = new Set(head.map((result) => result.name))
  const missing = [...new Set(approved.map((result) => result.name))].filter((name) => !atHead.has(name))
  return missing.map((name) => ({
    rule: 'GREEN-2',
    message: `The test "${name}" ran on the approved commit but doesn't run at head`,
  }))
}

function describe(status: TestResult['status']): string {
  if (status === 'failed') return 'fails'
  if (status === 'errored') return 'errors'
  return 'is skipped'
}
