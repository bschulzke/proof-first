import { isAbsolute, posix, relative } from 'node:path'
import type { MutationResult } from './types.js'

const CAUGHT = new Set(['Killed', 'Timeout'])
const MISSED = new Set(['Survived', 'NoCoverage'])

/** MUT findings for a mutation-testing-elements report and the files a change touched. */
export function checkMutation(report: unknown, changedFiles: string[], threshold: number): MutationResult {
  const files = readFiles(report)
  if (!files) {
    return {
      findings: [{ rule: 'MUT-1', message: "The mutation report can't be read: it isn't a mutation-testing-elements report with a files list" }],
      skipped: false,
      score: null,
    }
  }
  const root = isRecord(report) && typeof report.projectRoot === 'string' ? report.projectRoot : null
  const changed = new Set(changedFiles)

  let caught = 0
  let missed = 0
  let appeared = 0
  for (const [path, file] of Object.entries(files)) {
    if (!changed.has(normalize(path, root))) continue
    appeared++
    const mutants = isRecord(file) && Array.isArray(file.mutants) ? file.mutants : []
    for (const mutant of mutants) {
      const status = isRecord(mutant) ? mutant.status : undefined
      if (typeof status !== 'string') continue
      if (CAUGHT.has(status)) caught++
      else if (MISSED.has(status)) missed++
    }
  }

  if (appeared === 0) return { findings: [], skipped: true, score: null }
  if (caught + missed === 0) {
    return {
      findings: [{ rule: 'MUT-2', message: 'Mutation testing proved nothing: no mutant in the changed files was caught or missed' }],
      skipped: false,
      score: null,
    }
  }
  const score = (caught / (caught + missed)) * 100
  const findings =
    score < threshold
      ? [{ rule: 'MUT-1', message: `The mutation score on changed files is ${show(score)}%, below the threshold of ${show(threshold)}% (${caught} caught, ${missed} missed)` }]
      : []
  return { findings, skipped: false, score }
}

function readFiles(report: unknown): Record<string, unknown> | null {
  if (!isRecord(report) || !isRecord(report.files)) return null
  return report.files
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A report path as a path from the repository root. */
function normalize(path: string, root: string | null): string {
  let p = path.replace(/\\/g, '/')
  if (root !== null && isAbsolute(p)) p = relative(root.replace(/\\/g, '/'), p).replace(/\\/g, '/')
  p = posix.normalize(p)
  return p.startsWith('./') ? p.slice(2) : p
}

function show(n: number): string {
  return String(Math.floor(n * 100) / 100)
}
