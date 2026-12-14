import { isAbsolute, posix, relative } from 'node:path'
import type { MutationResult } from './types.js'

const CAUGHT = new Set(['Killed', 'Timeout'])
const MISSED = new Set(['Survived', 'NoCoverage'])

/** A mutant that was missed, with the code it changes (MUT-3, REPAIR-1). */
export interface Survivor {
  file: string
  line: number
  mutator: string
  code: string
  replacement: string
}

/** An entry of accepted-mutants.json: a missed mutant the developer approved as a gap. No line, so it survives edits above it (MUT-3). */
export type AcceptedGap = Omit<Survivor, 'line'>

/** The file of accepted gaps, at the top of the criteria folder (MUT-3, REPAIR-3). */
export const ACCEPTED_FILE = 'accepted-mutants.json'

/** MUT findings for a mutation-testing-elements report and the files a change touched. Accepted gaps count as neither caught nor missed. */
export function checkMutation(report: unknown, changedFiles: string[], threshold: number, accepted: AcceptedGap[] = []): MutationResult {
  const files = changedMutants(report, changedFiles)
  if (!files) {
    return {
      findings: [{ rule: 'MUT-1', message: "The mutation report can't be read: it isn't a mutation-testing-elements report with a files list" }],
      skipped: false,
      score: null,
    }
  }
  if (files.appeared === 0) return { findings: [], skipped: true, score: null }

  let caught = 0
  let missed = 0
  for (const m of files.mutants) {
    if (CAUGHT.has(m.status)) caught++
    else if (MISSED.has(m.status) && !isAccepted(m, accepted)) missed++
  }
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

/** Every missed mutant in the changed files, in report order. */
export function survivors(report: unknown, changedFiles: string[]): Survivor[] {
  return (changedMutants(report, changedFiles)?.mutants ?? []).filter((m) => MISSED.has(m.status)).map(({ status: _, ...s }) => s)
}

/** Whether a missed mutant matches an accepted gap on everything but its line (MUT-3). */
export function isAccepted(s: AcceptedGap, accepted: AcceptedGap[]): boolean {
  return accepted.some((a) => a.file === s.file && a.mutator === s.mutator && a.code === s.code && a.replacement === s.replacement)
}

/** Reads accepted-mutants.json, a list of {file, mutator, code, replacement}. Null when it isn't one. */
export function parseAccepted(text: string): AcceptedGap[] | null {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return null
  }
  const fields = ['file', 'mutator', 'code', 'replacement'] as const
  if (!Array.isArray(json) || !json.every((e) => isRecord(e) && fields.every((f) => typeof e[f] === 'string'))) return null
  return json.map((e) => ({ file: e.file, mutator: e.mutator, code: e.code, replacement: e.replacement }))
}

/** A survivor as REPAIR-1 lists it: `<file>:<line> <mutator>: <code> → <replacement>`. */
export function describeSurvivor(s: Survivor): string {
  return `${s.file}:${s.line} ${s.mutator}: ${s.code} → ${s.replacement}`
}

/** A score as MUT-1 shows it: cut, not rounded, to two decimals. */
export function show(n: number): string {
  return String(Math.floor(n * 100) / 100)
}

/** The mutants of the report's files that the change touched, and how many such files appear. Null when it isn't a report. */
function changedMutants(report: unknown, changedFiles: string[]): { mutants: (Survivor & { status: string })[]; appeared: number } | null {
  if (!isRecord(report) || !isRecord(report.files)) return null
  const root = typeof report.projectRoot === 'string' ? report.projectRoot : null
  const changed = new Set(changedFiles)
  const mutants: (Survivor & { status: string })[] = []
  let appeared = 0
  for (const [name, file] of Object.entries(report.files)) {
    const path = normalize(name, root)
    if (!changed.has(path)) continue
    appeared++
    const source = isRecord(file) && typeof file.source === 'string' ? file.source : ''
    for (const mutant of isRecord(file) && Array.isArray(file.mutants) ? file.mutants : []) {
      if (isRecord(mutant) && typeof mutant.status === 'string') mutants.push({ ...located(path, source, mutant), status: mutant.status })
    }
  }
  return { mutants, appeared }
}

/** A mutant's file, line, mutator, replacement and the code at its location in the report's source. */
function located(file: string, source: string, mutant: Record<string, unknown>): Survivor {
  const location = isRecord(mutant.location) ? mutant.location : {}
  const start = point(location.start)
  const end = point(location.end)
  return {
    file,
    line: start?.line ?? 0,
    mutator: typeof mutant.mutatorName === 'string' ? mutant.mutatorName : '',
    code: start && end ? source.slice(offset(source, start), offset(source, end)) : '',
    replacement: typeof mutant.replacement === 'string' ? mutant.replacement : '',
  }
}

function point(value: unknown): { line: number; column: number } | null {
  if (!isRecord(value) || typeof value.line !== 'number' || typeof value.column !== 'number') return null
  return { line: value.line, column: value.column }
}

/** Where a 1-based line and column fall in the source. */
function offset(source: string, p: { line: number; column: number }): number {
  const lines = source.split('\n').slice(0, p.line - 1)
  return lines.reduce((at, line) => at + line.length + 1, 0) + p.column - 1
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
