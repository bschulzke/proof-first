import type { Finding, ProofConfig, TestResult } from './types.js'

/** RED findings for a test run against the approved commit. */
export function checkRed(results: TestResult[], red: ProofConfig['red']): Finding[] {
  const findings: Finding[] = []
  for (const result of results) {
    if (result.status === 'passed') {
      findings.push({ rule: 'RED-1', message: `The test "${result.name}" passes before the code is written` })
    } else if (result.status === 'skipped') {
      findings.push({ rule: 'RED-1', message: `The test "${result.name}" is skipped before the code is written, so it doesn't fail` })
    } else if (!failsForTheRightReason(result, red)) {
      const why = [result.type, result.message].filter((x) => x !== undefined && x !== '').join(': ') || 'no type or message'
      findings.push({ rule: 'RED-2', message: `The test "${result.name}" fails for the wrong reason before the code is written (${why})` })
    }
  }
  return findings
}

function failsForTheRightReason(result: TestResult, red: ProofConfig['red']): boolean {
  if (result.type !== undefined && red.failureTypes.includes(result.type)) return true
  return red.stubMarker !== '' && result.message !== undefined && result.message.includes(red.stubMarker)
}
