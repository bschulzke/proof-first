// Mutation score check, for any tool that writes the mutation-testing-elements
// JSON report (StrykerJS, Stryker.NET, Stryker4s, Infection, mutmut via its
// converter and others).
//
// Mutation testing plants one small bug at a time and runs the tests against
// each. The score is the share of planted bugs the tests catch. This check
// fails when the score is below the project's threshold, so tests that run
// the code without really checking it can't pass as proof.
//
// The project runs its own mutation tool (that part is stack-specific); this
// check only reads the report. The report path and threshold come from
// proof.config.json (`mutation`), read at the PR's base commit when one is
// given, so a PR can't lower its own bar.
//
//   node score.mjs [--base <ref>] [--report <path>]

import fs from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const config = createRequire(import.meta.url)('../lib/config.cjs')

const DETECTED = new Set(['Killed', 'Timeout'])
const UNDETECTED = new Set(['Survived', 'NoCoverage'])

/** Detected / (detected + undetected), as Stryker counts it; null when nothing counts. */
export function score(mutants) {
  const detected = mutants.filter((m) => DETECTED.has(m.status)).length
  const undetected = mutants.filter((m) => UNDETECTED.has(m.status)).length
  return { detected, undetected, score: detected + undetected === 0 ? null : (100 * detected) / (detected + undetected) }
}

/** A report path relative to the project (tools often write absolute runner paths). */
export function displayPath(path, projectRoot) {
  const p = String(path).replace(/\\/g, '/')
  const root = projectRoot ? String(projectRoot).replace(/\\/g, '/').replace(/\/?$/, '/') : null
  return root && p.startsWith(root) ? p.slice(root.length) : p
}

/** Per-file scores, worst first, and the total. Files with nothing in scope are left out. */
export function summarize(report) {
  if (!report || typeof report.files !== 'object' || report.files === null) {
    throw new Error('The mutation report has no "files" object. Is it a mutation-testing-elements JSON report?')
  }
  const files = Object.entries(report.files)
    .map(([key, file]) => ({ path: displayPath(key, report.projectRoot), ...score(file.mutants ?? []) }))
    .filter((f) => f.detected + f.undetected > 0)
    .sort((a, b) => a.score - b.score || (a.path < b.path ? -1 : 1))
  return { files, total: score(Object.values(report.files).flatMap((f) => f.mutants ?? [])) }
}

/** The verdict: passes only with something in scope and a score at or above the threshold. */
export function verdict(summary, threshold) {
  const { score: s, detected, undetected } = summary.total
  if (s === null) return { ok: false, reason: 'The report has no planted bugs in scope, so it proves nothing. Check the mutation tool’s file list.' }
  const caught = `${detected} of ${detected + undetected} planted bugs caught`
  return s >= threshold
    ? { ok: true, reason: `Score ${s.toFixed(1)}% (${caught}), at or above the ${threshold}% threshold.` }
    : { ok: false, reason: `Score ${s.toFixed(1)}% (${caught}), below the ${threshold}% threshold.` }
}

export function renderMarkdown(summary, v) {
  return [
    `### ${v.ok ? '✅' : '⛔'} Mutation score`,
    '',
    v.reason,
    '',
    '| File | Score | Missed |',
    '| --- | --- | --- |',
    ...summary.files.slice(0, 50).map((f) => `| \`${f.path}\` | ${f.score.toFixed(1)}% | ${f.undetected} |`),
    ...(summary.files.length > 50 ? ['', `…and ${summary.files.length - 50} more files.`] : []),
    '',
  ].join('\n')
}

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i]
  return out
}

function main() {
  const opts = args(process.argv.slice(2))
  let cfg
  try {
    cfg = opts.base ? config.loadAtCommit(opts.base) : config.loadFile()
  } catch (e) {
    if (!opts.base || !/not found at commit/.test(e.message)) throw e
    cfg = config.loadFile()
  }
  if (!cfg.mutation) {
    console.error(`${config.CONFIG_FILE} has no "mutation" setting, so there is no threshold to check against.`)
    return 2
  }
  const reportPath = opts.report ?? cfg.mutation.report
  let report
  try {
    report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
  } catch (e) {
    console.error(`Couldn't read the mutation report at ${reportPath}: ${e.message}`)
    return 1
  }
  const summary = summarize(report)
  const v = verdict(summary, cfg.mutation.threshold)
  const md = renderMarkdown(summary, v)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md)
  console.log(md)
  return v.ok ? 0 : 1
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main()
