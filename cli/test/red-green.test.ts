import { describe, expect, it } from 'vitest'
import { checkGreen } from '../src/green.js'
import { checkRed } from '../src/red.js'
import type { TestResult } from '../src/types.js'

const red = { failureTypes: ['AssertionError'], stubMarker: 'proof-first: not implemented' }

describe('before implementation', () => {
  it('[RED-1] passes when every test fails for an allowed reason', () => {
    const results: TestResult[] = [
      { name: '[A-1] asserts', status: 'failed', type: 'AssertionError', message: 'expected 5, got undefined' },
      { name: '[A-1] stub', status: 'failed', type: 'Error', message: 'proof-first: not implemented' },
      { name: '[A-1] stub errored', status: 'errored', type: 'Error', message: 'Error: proof-first: not implemented (src/add.ts:3)' },
    ]
    expect(checkRed(results, red)).toEqual([])
  })

  it('[RED-1] reports a test that passes before implementation', () => {
    const findings = checkRed(
      [
        { name: '[A-1] fails', status: 'failed', type: 'AssertionError', message: 'x' },
        { name: '[A-1] already passes', status: 'passed' },
      ],
      red,
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('RED-1')
    expect(findings[0]?.message).toContain('[A-1] already passes')
  })

  it('[RED-1] reports a skipped test', () => {
    const findings = checkRed([{ name: '[A-1] later', status: 'skipped' }], red)
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('RED-1')
    expect(findings[0]?.message).toContain('[A-1] later')
  })

  it('[RED-2] reports a test that fails for the wrong reason', () => {
    const findings = checkRed(
      [{ name: '[A-1] loads', status: 'errored', type: 'Error', message: "Cannot find module './add'" }],
      red,
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('RED-2')
    expect(findings[0]?.message).toContain('[A-1] loads')
  })

  it('[RED-2] reports a failure with no type or message', () => {
    const findings = checkRed([{ name: '[A-1] blank', status: 'failed' }], red)
    expect(findings.map((f) => f.rule)).toEqual(['RED-2'])
  })

  it('[RED-2] goes by the configured failure types and stub marker', () => {
    const custom = { failureTypes: ['ExpectationFailed'], stubMarker: 'TODO: build me' }
    expect(checkRed([{ name: '[A-1] a', status: 'failed', type: 'ExpectationFailed', message: 'no' }], custom)).toEqual([])
    expect(checkRed([{ name: '[A-1] b', status: 'failed', type: 'Error', message: 'TODO: build me' }], custom)).toEqual([])
    expect(checkRed([{ name: '[A-1] c', status: 'failed', type: 'AssertionError', message: 'no' }], custom).map((f) => f.rule)).toEqual([
      'RED-2',
    ])
  })
})

describe('after implementation', () => {
  it('[GREEN-1] passes when every test passes', () => {
    expect(checkGreen([{ name: '[A-1] a', status: 'passed' }, { name: '[A-1] b', status: 'passed' }])).toEqual([])
  })

  it.each(['failed', 'errored', 'skipped'] as const)('[GREEN-1] reports a %s test by name', (status) => {
    const findings = checkGreen([
      { name: '[A-1] fine', status: 'passed' },
      { name: '[A-1] broken', status },
    ])
    expect(findings).toHaveLength(1)
    expect(findings[0]?.rule).toBe('GREEN-1')
    expect(findings[0]?.message).toContain('[A-1] broken')
  })

  it('[GREEN-1] reports a run with no tests', () => {
    expect(checkGreen([]).map((f) => f.rule)).toEqual(['GREEN-1'])
  })

  it('[GREEN-1] reports a failing test with no criterion tag', () => {
    const findings = checkGreen([{ name: '[A-1] fine', status: 'passed' }, { name: 'untagged', status: 'failed' }])
    expect(findings.map((f) => f.rule)).toEqual(['GREEN-1'])
    expect(findings[0]?.message).toContain('untagged')
  })

  it('[GREEN-1] judges tests that share a name one by one', () => {
    const findings = checkGreen([
      { name: '[A-1] same', status: 'passed' },
      { name: '[A-1] same', status: 'failed', type: 'AssertionError', message: 'no' },
    ])
    expect(findings.map((f) => f.rule)).toEqual(['GREEN-1'])
  })

  it('[GREEN-1] reports every bad test', () => {
    const findings = checkGreen([
      { name: '[A-1] one', status: 'failed' },
      { name: '[A-1] two', status: 'errored' },
    ])
    expect(findings).toHaveLength(2)
  })
})

describe('before implementation, more', () => {
  it('[RED-2] accepts a message that contains the stub marker', () => {
    expect(
      checkRed([{ name: '[A-1] stub', status: 'errored', type: 'Error', message: 'Error: proof-first: not implemented (src/add.ts:3)' }], red),
    ).toEqual([])
  })

  it('[RED-2] reports every test that fails for the wrong reason', () => {
    const findings = checkRed(
      [
        { name: '[A-1] one', status: 'errored', type: 'Error', message: "Cannot find module './add'" },
        { name: '[A-1] two', status: 'failed', type: 'TypeError', message: 'add is not a function' },
      ],
      red,
    )
    expect(findings.map((f) => f.rule)).toEqual(['RED-2', 'RED-2'])
    expect(findings.map((f) => f.message).join(' ')).toContain('[A-1] two')
  })

  it('[RED-2] counts only the configured types when the list is empty', () => {
    const markerOnly = { failureTypes: [], stubMarker: 'proof-first: not implemented' }
    expect(checkRed([{ name: '[A-1] a', status: 'failed', type: 'AssertionError', message: 'no' }], markerOnly).map((f) => f.rule)).toEqual(['RED-2'])
  })

  it('[RED-1] reports every test that passes', () => {
    const findings = checkRed([{ name: '[A-1] one', status: 'passed' }, { name: '[A-1] two', status: 'passed' }], red)
    expect(findings.map((f) => f.rule)).toEqual(['RED-1', 'RED-1'])
  })
})
