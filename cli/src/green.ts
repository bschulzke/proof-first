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

function describe(status: TestResult['status']): string {
  if (status === 'failed') return 'fails'
  if (status === 'errored') return 'errors'
  return 'is skipped'
}
