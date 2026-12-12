import type { Criterion, Finding, TestResult } from './types.js'

/** The criterion IDs a test names, like ["ADD-1"] for "[ADD-1] adds". */
export function criterionTags(testName: string): string[] {
  const tags: string[] = []
  for (const match of testName.matchAll(/\[([A-Z][A-Z0-9]*-[0-9]+)\]/g)) {
    if (!tags.includes(match[1]!)) tags.push(match[1]!)
  }
  return tags
}

/** TRACE findings: criteria without tests, tests without criteria, unknown criteria. */
export function checkTrace(criteria: Criterion[], results: TestResult[]): Finding[] {
  const known = new Set(criteria.map((c) => c.id))
  const tested = new Set<string>()
  const findings: Finding[] = []

  for (const result of results) {
    const tags = criterionTags(result.name)
    if (tags.length === 0) {
      findings.push({ rule: 'TRACE-2', message: `The test "${result.name}" doesn't name a criterion. Add a tag like [ADD-1].` })
    }
    for (const tag of tags) {
      if (known.has(tag)) tested.add(tag)
      else findings.push({ rule: 'TRACE-3', message: `The test "${result.name}" names ${tag}, which isn't a criterion` })
    }
  }
  for (const criterion of criteria) {
    if (!tested.has(criterion.id)) {
      findings.push({ rule: 'TRACE-1', message: `No test names the criterion ${criterion.id} (${criterion.title})` })
    }
  }
  return findings
}
