import { describe, expect, it } from 'vitest'
import { JUnitError, parseJUnit } from '../src/junit.js'

describe('JUnit results', () => {
  it('[JUNIT-1] reads passed, failed, errored and skipped tests', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="add" tests="4">
    <testcase classname="add" name="[ADD-1] adds" time="0.001"></testcase>
    <testcase classname="add" name="[ADD-1] adds negatives"><failure type="AssertionError" message="expected 5">stack</failure></testcase>
    <testcase classname="add" name="[ADD-2] loads"><error type="Error" message="Cannot find module './add'"/></testcase>
    <testcase classname="add" name="[ADD-3] later"><skipped/></testcase>
  </testsuite>
</testsuites>`
    expect(parseJUnit(xml)).toEqual([
      { name: '[ADD-1] adds', status: 'passed' },
      { name: '[ADD-1] adds negatives', status: 'failed', type: 'AssertionError', message: 'expected 5' },
      { name: '[ADD-2] loads', status: 'errored', type: 'Error', message: "Cannot find module './add'" },
      { name: '[ADD-3] later', status: 'skipped' },
    ])
  })

  it('[JUNIT-1] reads self-closing test cases as passed', () => {
    expect(parseJUnit('<testsuite><testcase name="[A-1] a"/></testsuite>')).toEqual([{ name: '[A-1] a', status: 'passed' }])
  })

  it('[JUNIT-1] reads test cases in nested suites', () => {
    const xml = `<testsuites><testsuite name="outer"><testsuite name="inner">
      <testcase name="[A-1] one"/></testsuite><testcase name="[A-1] two"/></testsuite></testsuites>`
    expect(parseJUnit(xml).map((r) => r.name)).toEqual(['[A-1] one', '[A-1] two'])
  })

  it('[JUNIT-1] decodes XML escapes in names and messages', () => {
    const xml = `<testsuite><testcase name="[A-1] a &amp; b &lt;c&gt;"><failure type="AssertionError" message="expected &quot;x&quot; &apos;y&apos;"/></testcase></testsuite>`
    expect(parseJUnit(xml)).toEqual([
      { name: '[A-1] a & b <c>', status: 'failed', type: 'AssertionError', message: `expected "x" 'y'` },
    ])
  })

  it('[JUNIT-1] leaves out a type or message the report does not give', () => {
    const xml = '<testsuite><testcase name="[A-1] a"><failure>boom</failure></testcase></testsuite>'
    expect(parseJUnit(xml)).toEqual([{ name: '[A-1] a', status: 'failed' }])
  })

  it('[JUNIT-1] reads an empty suite as no tests', () => {
    expect(parseJUnit('<testsuites></testsuites>')).toEqual([])
  })

  it.each(['', 'all tests passed', '{"tests": []}', '<html><body>oops</body></html>'])(
    '[JUNIT-2] refuses text that is not JUnit XML: %j',
    (text) => {
      expect(() => parseJUnit(text)).toThrow(JUnitError)
    },
  )

  it('[JUNIT-1] reads the status whatever other children come first', () => {
    const xml = `<testsuite>
      <testcase name="[A-1] a"><system-out>log</system-out><failure type="AssertionError" message="no"/></testcase>
      <testcase name="[A-1] b"><system-err>log</system-err><properties/><error type="Error" message="boom"/></testcase>
      <testcase name="[A-1] c"><system-out>log</system-out><skipped/></testcase>
      <testcase name="[A-1] d"><system-out>only output</system-out></testcase>
    </testsuite>`
    expect(parseJUnit(xml).map((r) => [r.name, r.status])).toEqual([
      ['[A-1] a', 'failed'],
      ['[A-1] b', 'errored'],
      ['[A-1] c', 'skipped'],
      ['[A-1] d', 'passed'],
    ])
  })

  it('[JUNIT-1] reads single-quoted attributes', () => {
    const xml = `<testsuite><testcase name='[A-1] a "quoted"'><failure type='AssertionError' message='no'/></testcase></testsuite>`
    expect(parseJUnit(xml)).toEqual([{ name: '[A-1] a "quoted"', status: 'failed', type: 'AssertionError', message: 'no' }])
  })

  it('[JUNIT-1] decodes escapes once', () => {
    const xml = '<testsuite><testcase name="[A-1] a &amp;lt;b&amp;gt; &amp;amp;"/></testsuite>'
    expect(parseJUnit(xml)[0]?.name).toBe('[A-1] a &lt;b&gt; &amp;')
  })

  it.each([
    '<testsuites>',
    '<testsuites><testsuite name="a"><testcase name="[A-1] a"/>',
    '<testsuites><testsuite name="a"><testcase name="[A-1] a"/></testsuite>',
    '<testsuite><testcase name="[A-1] a></testsuite>',
  ])('[JUNIT-2] refuses XML that is cut off: %j', (text) => {
    expect(() => parseJUnit(text)).toThrow(JUnitError)
  })
})
