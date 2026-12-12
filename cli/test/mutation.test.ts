import { describe, expect, it } from 'vitest'
import { checkMutation } from '../src/mutation.js'

type Status = 'Killed' | 'Timeout' | 'Survived' | 'NoCoverage' | 'Ignored' | 'CompileError' | 'RuntimeError'
const mutants = (...statuses: Status[]) => statuses.map((status, i) => ({ id: String(i), mutatorName: 'x', status }))

const report = (files: Record<string, Status[]>, projectRoot?: string) => ({
  schemaVersion: '2',
  thresholds: { high: 80, low: 60 },
  ...(projectRoot ? { projectRoot } : {}),
  files: Object.fromEntries(Object.entries(files).map(([path, s]) => [path, { language: 'js', source: '', mutants: mutants(...s) }])),
})

describe('mutation score', () => {
  it('[MUT-1] passes at or above the threshold', () => {
    const result = checkMutation(report({ 'src/add.js': ['Killed', 'Killed', 'Timeout', 'Killed', 'Survived'] }), ['src/add.js'], 80)
    expect(result.findings).toEqual([])
    expect(result.score).toBe(80)
    expect(result.skipped).toBe(false)
  })

  it('[MUT-1] reports a score below the threshold, with the score', () => {
    const result = checkMutation(report({ 'src/add.js': ['Killed', 'Survived', 'NoCoverage', 'Killed'] }), ['src/add.js'], 80)
    expect(result.score).toBe(50)
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-1'])
    expect(result.findings[0]?.message).toContain('50')
  })

  it('[MUT-1] counts only files the change touched', () => {
    const result = checkMutation(
      report({ 'src/add.js': ['Killed', 'Killed'], 'src/old.js': ['Survived', 'Survived', 'Survived'] }),
      ['src/add.js'],
      80,
    )
    expect(result.score).toBe(100)
    expect(result.findings).toEqual([])
  })

  it('[MUT-1] leaves out mutants that are neither caught nor missed', () => {
    const result = checkMutation(report({ 'src/add.js': ['Killed', 'Ignored', 'CompileError', 'RuntimeError', 'Survived'] }), ['src/add.js'], 50)
    expect(result.score).toBe(50)
  })

  it('[MUT-1] matches absolute report paths to changed files through projectRoot', () => {
    const result = checkMutation(report({ '/runner/work/app/src/add.js': ['Survived'] }, '/runner/work/app'), ['src/add.js'], 80)
    expect(result.score).toBe(0)
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-1'])
  })

  it.each([null, 'not json', {}, { files: 'nope' }])('[MUT-1] reports an unreadable report: %j', (bad) => {
    const result = checkMutation(bad, ['src/add.js'], 80)
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-1'])
    expect(result.skipped).toBe(false)
  })

  it('[MUT-2] reports changed files whose mutants all go uncounted', () => {
    const result = checkMutation(report({ 'src/add.js': ['Ignored', 'CompileError'] }), ['src/add.js'], 80)
    expect(result.score).toBeNull()
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-2'])
  })

  it('[MUT-2] skips when no changed file is in the report', () => {
    const result = checkMutation(report({ 'src/old.js': ['Survived'] }), ['README.md'], 80)
    expect(result).toEqual({ findings: [], skipped: true, score: null })
  })

  it('[MUT-1] does not round the score before comparing it', () => {
    const statuses: Status[] = [...Array(199).fill('Killed'), ...Array(51).fill('Survived')]
    const result = checkMutation(report({ 'src/add.js': statuses }), ['src/add.js'], 80)
    expect(result.score).toBeCloseTo(79.6, 5)
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-1'])
  })

  it('[MUT-2] reports a changed file with no mutants at all', () => {
    const result = checkMutation(report({ 'src/add.js': [] }), ['src/add.js'], 80)
    expect(result.skipped).toBe(false)
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-2'])
  })

  it('[MUT-2] does not count runtime errors', () => {
    const result = checkMutation(report({ 'src/add.js': ['RuntimeError', 'RuntimeError'] }), ['src/add.js'], 80)
    expect(result.score).toBeNull()
    expect(result.findings.map((f) => f.rule)).toEqual(['MUT-2'])
  })
})
