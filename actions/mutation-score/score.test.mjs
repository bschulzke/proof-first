import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayPath, summarize, verdict } from './score.mjs'

const mutants = (...statuses) => statuses.map((status, i) => ({ id: String(i), status }))
const report = (files, projectRoot) => ({ schemaVersion: '2', thresholds: { high: 80, low: 60 }, projectRoot, files })

test('counts killed and timed-out bugs as caught, survived and uncovered as missed, and ignores the rest', () => {
  const s = summarize(report({ 'src/a.ts': { mutants: mutants('Killed', 'Timeout', 'Survived', 'NoCoverage', 'Ignored', 'CompileError') } }))
  assert.deepEqual([s.total.detected, s.total.undetected, s.total.score], [2, 2, 50])
})

test('passes at the threshold and fails just below it', () => {
  const at = summarize(report({ 'a.cs': { mutants: mutants('Killed', 'Killed', 'Killed', 'Killed', 'Survived') } }))
  assert.equal(verdict(at, 80).ok, true)
  assert.equal(verdict(at, 80.1).ok, false)
})

test('a report with nothing in scope fails: it proves nothing', () => {
  const v = verdict(summarize(report({ 'a.ts': { mutants: mutants('Ignored') } })), 0)
  assert.equal(v.ok, false)
  assert.match(v.reason, /proves nothing/)
})

test('lists files worst first, leaves out files with nothing in scope, and shows paths relative to the project', () => {
  const s = summarize(
    report(
      {
        '/home/runner/work/p/p/src/good.ts': { mutants: mutants('Killed') },
        '/home/runner/work/p/p/src/bad.ts': { mutants: mutants('Survived') },
        '/home/runner/work/p/p/src/skip.ts': { mutants: mutants('Ignored') },
      },
      '/home/runner/work/p/p',
    ),
  )
  assert.deepEqual(s.files.map((f) => f.path), ['src/bad.ts', 'src/good.ts'])
  assert.equal(displayPath('C:\\a\\b\\x.cs', 'C:\\a'), 'b/x.cs')
})

test('rejects something that isn’t a mutation report', () => {
  assert.throws(() => summarize({ results: [] }), /no "files" object/)
})
