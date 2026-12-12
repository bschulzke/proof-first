import { describe, expect, it } from 'vitest'
import { checkTrace, criterionTags } from '../src/trace.js'
import type { Criterion, TestResult } from '../src/types.js'

const criterion = (id: string): Criterion => ({ id, title: id, description: '', file: 'a.md' })
const test = (name: string): TestResult => ({ name, status: 'failed', type: 'AssertionError' })

describe('criterion tags', () => {
  it('[TRACE-2] reads one tag', () => {
    expect(criterionTags('[ADD-1] adds')).toEqual(['ADD-1'])
  })

  it('[TRACE-2] reads several tags anywhere in the name', () => {
    expect(criterionTags('[ADD-1][ADD-2] adds [V2-10]')).toEqual(['ADD-1', 'ADD-2', 'V2-10'])
  })

  it('[TRACE-2] reads no tags from plain brackets or none at all', () => {
    expect(criterionTags('adds')).toEqual([])
    expect(criterionTags('adds [1, 2] and [x]')).toEqual([])
  })
})

describe('traceability', () => {
  it('[TRACE-1] passes when every criterion has a test and every test names one', () => {
    expect(checkTrace([criterion('ADD-1'), criterion('ADD-2')], [test('[ADD-1] adds'), test('[ADD-2] negatives')])).toEqual([])
  })

  it('[TRACE-1] reports a criterion with no test', () => {
    const findings = checkTrace([criterion('ADD-1'), criterion('ADD-2')], [test('[ADD-1] adds')])
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('TRACE-1')
    expect(findings[0]?.message).toContain('ADD-2')
  })

  it('[TRACE-1] counts a test that names several criteria for each of them', () => {
    expect(checkTrace([criterion('ADD-1'), criterion('ADD-2')], [test('[ADD-1][ADD-2] adds')])).toEqual([])
  })

  it('[TRACE-2] reports a test that names no criterion', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-1] adds'), test('adds quickly')])
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('TRACE-2')
    expect(findings[0]?.message).toContain('adds quickly')
  })

  it('[TRACE-3] reports a test that names an unknown criterion', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-1] adds'), test('[ADD-9] adds')])
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('TRACE-3')
    expect(findings[0]?.message).toContain('ADD-9')
  })

  it('[TRACE-1] reports every gap, not only the first', () => {
    const findings = checkTrace(
      [criterion('A-1'), criterion('A-2'), criterion('A-3')],
      [test('[A-1] one'), test('two'), test('[A-9] nine')],
    )
    expect(findings.map((f) => f.rule).sort()).toEqual(['TRACE-1', 'TRACE-1', 'TRACE-2', 'TRACE-3'])
  })

  it('[TRACE-1] matches tags to IDs exactly', () => {
    const findings = checkTrace([criterion('ADD-1'), criterion('ADD-10')], [test('[ADD-10] tenth')])
    expect(findings.map((f) => f.rule)).toEqual(['TRACE-1'])
    expect(findings[0]?.message).toContain('ADD-1')
    expect(findings[0]?.message).not.toContain('ADD-10')
  })

  it('[TRACE-1] does not count a longer tag for a shorter ID', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-10] tenth')])
    expect(findings.map((f) => f.rule).sort()).toEqual(['TRACE-1', 'TRACE-3'])
  })

  it('[TRACE-2] reports every test that names no criterion', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-1] adds'), test('adds quickly'), test('adds slowly')])
    expect(findings.map((f) => f.rule)).toEqual(['TRACE-2', 'TRACE-2'])
    expect(findings.map((f) => f.message).join(' ')).toContain('adds quickly')
    expect(findings.map((f) => f.message).join(' ')).toContain('adds slowly')
  })

  it('[TRACE-3] reports an unknown tag beside a known one', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-1][ADD-9] adds')])
    expect(findings.map((f) => f.rule)).toEqual(['TRACE-3'])
    expect(findings[0]?.message).toContain('ADD-9')
  })

  it('[TRACE-3] reports an unknown tag that comes first', () => {
    const findings = checkTrace([criterion('ADD-1')], [test('[ADD-9][ADD-1] adds')])
    expect(findings.map((f) => f.rule)).toEqual(['TRACE-3'])
  })
})
