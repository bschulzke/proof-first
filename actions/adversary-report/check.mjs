// Adversary report check.
//
// A pull request that changes the owner-approved tests needs a current
// adversary report at <adversary.reports>pr-<number>.md: a fresh session
// tried, criterion by criterion, to write a wrong implementation that still
// passes. This check fails when:
//
// - the PR changes tests and has no report;
// - the report was written for other tests: its `Tests hash` isn't the hash
//   of the PR's own test changes now (any later test change makes it stale);
// - the report is empty, boilerplate or malformed (see validateReport);
// - the report still lists a gap: a criterion the tests don't hold.
//
// Which files count as tests comes from the project's proof.config.json
// (`tests.paths`, `tests.specs`, `tests.ignore`), read at the PR's base
// commit so a PR can't move its own tests out of scope.
//
// The tests hash covers the PR's own changes only, like the verification
// guard's approval: every test file the PR adds, changes or deletes, with its
// exact content (the git blob SHA) at the PR's head, compared against the
// merge base. Updating the branch from the default branch doesn't change it.
//
// Usage (from the project's root):
//   node <this file> hash  [--base <ref>] [--head <ref>]
//   node <this file> check --pr <number> [--base <ref>] [--head <ref>]
// --base defaults to origin/<defaultBranch> and --head to HEAD.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

const config = createRequire(import.meta.url)('../lib/config.cjs')

const MIN_ATTEMPT_CHARS = 30
const MIN_GAP_CODE_LINES = 3

/** The parts of the config this check uses, as predicates. */
export function rules(cfg) {
  const inTests = config.matcher(cfg.tests.paths)
  const ignored = config.matcher(cfg.tests.ignore)
  const isSpec = config.matcher(cfg.tests.specs)
  const isTestPath = (path) => inTests(path) && !ignored(path)
  return {
    isTestPath,
    isSpecPath: (path) => isTestPath(path) && isSpec(path),
    reportPath: (pr) => `${cfg.adversary.reports}pr-${pr}.md`,
    minAttempts: cfg.adversary.minAttempts,
  }
}

/** Parses `git diff --no-renames --name-status` output into the PR's test changes. */
export function testChanges(nameStatus, isTestPath) {
  return nameStatus
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [status, path] = line.split('\t')
      return { status: status[0], path }
    })
    .filter((c) => isTestPath(c.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/** The tests hash: SHA-256 over each changed test file's path and blob SHA (or `deleted`), sorted by path. */
export function hashChanges(changes) {
  const lines = [...changes]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((c) => `${c.path}\t${c.blob ?? 'deleted'}\n`)
  return createHash('sha256').update(lines.join('')).digest('hex')
}

/** Removes fenced code blocks, for checks that apply to prose only. */
function proseOnly(text) {
  return text.replace(/```[\s\S]*?```/g, '')
}

/** Backticked paths in a line. */
function codePaths(line) {
  return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1].trim())
}

/**
 * Parses a report. The format (docs/verification.md, section 1):
 *
 *   # Adversary report: PR #<number>
 *   Tests hash: <64 hex>
 *   ## C<n>: <the criterion, as the PR states it>
 *   Tests: `<spec file>`, …
 *   Verdict: Held | Gap
 *   (Held)  - Attempt: <the cheat>. Caught by `<test file>`: <test title>
 *   (Gap)   Passes despite: <what the cheat breaks>
 *           Shown by: <the run that shows it passing>
 *           a fenced code block with the cheating code
 */
export function parseReport(text) {
  const pr = /^# Adversary report: PR #(\d+)\s*$/m.exec(text)?.[1] ?? null
  const hash = /^Tests hash: ([0-9a-f]{64})\s*$/m.exec(text)?.[1] ?? null
  // Split on criterion headings, ignoring any inside code blocks.
  const fences = []
  const re = /```[\s\S]*?```/g
  let m
  while ((m = re.exec(text))) fences.push([m.index, m.index + m[0].length])
  const inFence = (i) => fences.some(([a, b]) => i >= a && i < b)
  const heads = [...text.matchAll(/^## (.*)$/gm)].filter((h) => !inFence(h.index))
  const criteria = heads.map((h, i) => {
    const body = text.slice(h.index + h[0].length, i + 1 < heads.length ? heads[i + 1].index : text.length)
    const title = /^C(\d+): (.+)$/.exec(h[1].trim())
    const prose = proseOnly(body)
    const lines = prose.split('\n').map((l) => l.trim())
    const field = (name) => lines.find((l) => l.startsWith(`${name}:`))?.slice(name.length + 1).trim() ?? null
    const code = [...body.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((c) => c[1])
    return {
      heading: h[1].trim(),
      n: title ? Number(title[1]) : null,
      text: title ? title[2].trim() : null,
      tests: codePaths(field('Tests') ?? ''),
      verdict: field('Verdict'),
      attempts: lines.filter((l) => l.startsWith('- Attempt:')).map((l) => l.slice('- Attempt:'.length).trim()),
      passesDespite: field('Passes despite'),
      shownBy: field('Shown by'),
      code,
    }
  })
  return { pr, hash, criteria }
}

/**
 * Checks a parsed report. Pure: no git or file access.
 *
 * - pr: this PR's number
 * - expectedHash: the tests hash now
 * - testFiles: every test path that exists at the PR's head
 * - changedSpecs: spec files the PR adds or changes
 *
 * Returns { problems, gaps }: problems make the report invalid; gaps are
 * criteria the adversary broke.
 */
export function validateReport({ text, pr, expectedHash, testFiles, changedSpecs, minAttempts = 1 }) {
  const problems = []
  const report = parseReport(text)
  const existing = new Set(testFiles)

  if (report.pr !== String(pr)) problems.push(`The first line must be "# Adversary report: PR #${pr}".`)
  if (!report.hash) problems.push('The report has no "Tests hash:" line with a 64-character hash.')
  else if (report.hash !== expectedHash) {
    problems.push(
      `The report is stale: it covers tests with hash ${report.hash}, but this PR's test changes now hash to ${expectedHash}. ` +
        'The tests changed after the report was written, so a new adversary session has to attack them again.',
    )
  }
  const placeholder = /\b(TODO|TBD|FIXME|lorem ipsum)\b|<[^>\n`]{1,40}>/i
  const prose = proseOnly(text).replace(/`[^`\n]*`/g, '')
  if (placeholder.test(prose)) problems.push(`The report contains placeholder text: "${placeholder.exec(prose)[0]}".`)

  if (report.criteria.length === 0) problems.push('The report has no criteria. Each acceptance criterion needs a "## C<n>: …" section.')
  const seenAttempts = new Map()
  const covered = new Set()
  const gaps = []
  report.criteria.forEach((c, i) => {
    const where = c.n ? `C${c.n}` : `"${c.heading}"`
    if (c.n !== i + 1) problems.push(`Section ${where}: criteria must be numbered C1, C2, … in order, with headings "## C<n>: <criterion>".`)
    if (c.n && (!c.text || c.text.length < 10)) problems.push(`${where}: the heading must state the criterion.`)
    if (c.tests.length === 0) problems.push(`${where}: needs a "Tests:" line naming the test files that check it, in backticks.`)
    for (const t of c.tests) {
      if (!existing.has(t)) problems.push(`${where}: "${t}" isn't a test file in this PR.`)
      covered.add(t)
    }
    if (c.verdict === 'Held') {
      if (c.attempts.length < minAttempts) {
        problems.push(`${where} is marked Held after ${c.attempts.length} attempt(s). Held needs at least ${minAttempts} cheat(s) the tests caught.`)
      }
      c.attempts.forEach((a, j) => {
        const label = `${where}, attempt ${j + 1}`
        const caught = /Caught by (`[^`]+`)/.exec(a)
        const cheat = a.slice(0, caught?.index ?? a.length).trim()
        if (!caught) problems.push(`${label}: must end with "Caught by \`<test file>\`: <test title>".`)
        else if (!existing.has(caught[1].slice(1, -1))) problems.push(`${label}: "${caught[1].slice(1, -1)}" isn't a test file in this PR.`)
        if (cheat.length < MIN_ATTEMPT_CHARS) problems.push(`${label}: describe the cheat in a full sentence.`)
        const key = cheat.toLowerCase().replace(/\s+/g, ' ')
        if (seenAttempts.has(key)) problems.push(`${label} repeats ${seenAttempts.get(key)}. Each attempt must be a different cheat.`)
        else seenAttempts.set(key, label)
      })
    } else if (c.verdict === 'Gap') {
      const codeLines = c.code.join('\n').split('\n').filter((l) => l.trim() !== '').length
      if (codeLines < MIN_GAP_CODE_LINES) problems.push(`${where} is a gap, so it needs the cheating code in a fenced code block.`)
      if (!c.passesDespite || c.passesDespite.length < MIN_ATTEMPT_CHARS) problems.push(`${where}: needs a "Passes despite:" line saying how the cheat breaks the criterion.`)
      if (!c.shownBy) problems.push(`${where}: needs a "Shown by:" line naming the run where the tests passed with the cheat.`)
      gaps.push(where)
    } else {
      problems.push(`${where}: needs "Verdict: Held" or "Verdict: Gap".`)
    }
  })
  const uncovered = changedSpecs.filter((s) => !covered.has(s))
  if (report.criteria.length > 0 && uncovered.length > 0) {
    problems.push(`These spec files changed in this PR but no criterion names them: ${uncovered.join(', ')}.`)
  }
  return { problems, gaps }
}

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
}

/** The PR's own test changes, with each file's blob SHA at head. */
export function collectChanges(base, head, isTestPath) {
  let mergeBase
  try {
    mergeBase = git(['merge-base', base, head]).trim()
  } catch {
    throw new Error(`No merge base between ${base} and ${head}. Fetch more history (for example: git fetch --unshallow origin, or check out with fetch-depth: 0).`)
  }
  const changes = testChanges(git(['diff', '--no-renames', '--name-status', mergeBase, head]), isTestPath)
  for (const c of changes) c.blob = c.status === 'D' ? null : git(['rev-parse', `${head}:${c.path}`]).trim()
  return { mergeBase, changes }
}

/** Problems with the commit that last wrote the report: it must change the report and nothing else. */
function reportCommitProblems(mergeBase, head, path) {
  const sha = git(['log', '--format=%H', '-1', `${mergeBase}..${head}`, '--', path]).trim()
  if (!sha) return []
  const parents = git(['show', '-s', '--format=%P', sha]).trim().split(' ')
  if (parents.length > 1) return [`The report was last changed in merge commit ${sha}. Write the report in a commit of its own.`]
  const files = git(['show', '--format=', '--name-only', sha]).split('\n').filter(Boolean)
  const others = files.filter((f) => f !== path)
  return others.length > 0
    ? [`Commit ${sha} changes the report and also ${others.join(', ')}. The adversary commits its report alone, and never touches tests.`]
    : []
}

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i]
  return out
}

function summary(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  console.log(lines.join('\n'))
}

/**
 * The config the check runs under: the base commit's, so a PR can't change
 * the rules that judge it. A PR that adds the config for the first time is
 * judged by its own copy, since there is nothing older to go by.
 */
function loadConfig(base) {
  try {
    return { cfg: config.loadAtCommit(base), note: null }
  } catch (e) {
    if (!/not found at commit/.test(e.message)) throw e
    return { cfg: config.loadFile(), note: `The base commit has no ${config.CONFIG_FILE}, so this PR's own copy was used.` }
  }
}

function main() {
  const [command, ...rest] = process.argv.slice(2)
  const opts = args(rest)
  const base = opts.base ?? `origin/${config.loadFile().defaultBranch}`
  const head = opts.head ?? 'HEAD'
  const { cfg, note } = loadConfig(base)
  const r = rules(cfg)
  const { mergeBase, changes } = collectChanges(base, head, r.isTestPath)
  const hash = hashChanges(changes)
  const notes = note ? ['', note] : []

  if (command === 'hash') {
    console.log(`Tests hash: ${hash}`)
    console.error(changes.length ? changes.map((c) => `  ${c.status} ${c.path}`).join('\n') : '  (no test changes)')
    return 0
  }
  if (command !== 'check' || !/^\d+$/.test(opts.pr ?? '')) {
    console.error('Usage: check.mjs hash [--base REF] [--head REF] | check --pr NUMBER [--base REF] [--head REF]')
    return 2
  }

  const path = r.reportPath(opts.pr)
  if (changes.length === 0) {
    summary(['### ✅ Adversary report', '', 'This PR changes none of the approved tests, so no adversary report is needed.', ...notes])
    return 0
  }
  let text
  try {
    text = git(['show', `${head}:${path}`])
  } catch {
    summary([
      '### ⛔ Adversary report',
      '',
      `This PR changes tests but has no adversary report at \`${path}\`. Run an adversary session (\`.claude/skills/adversary\`) against tests hash \`${hash}\`.`,
      ...notes,
    ])
    return 1
  }
  const testFiles = git(['ls-tree', '-r', '--name-only', head]).split('\n').filter(r.isTestPath)
  const changedSpecs = changes.filter((c) => c.status !== 'D' && r.isSpecPath(c.path)).map((c) => c.path)
  const { problems, gaps } = validateReport({ text, pr: opts.pr, expectedHash: hash, testFiles, changedSpecs, minAttempts: r.minAttempts })
  problems.push(...reportCommitProblems(mergeBase, head, path))

  if (problems.length > 0) {
    summary(['### ⛔ Adversary report', '', `\`${path}\` doesn't meet the report rules:`, '', ...problems.map((p) => `- ${p}`), ...notes])
    return 1
  }
  if (gaps.length > 0) {
    summary([
      '### ⛔ Adversary report',
      '',
      `The adversary broke ${gaps.length} criterion(s): ${gaps.join(', ')}. A wrong implementation passes the tests for these, so they aren't proven yet.`,
      'A test-writer session closes the gaps; then a fresh adversary session writes a new report.',
      ...notes,
    ])
    return 1
  }
  const n = parseReport(text).criteria.length
  summary(['### ✅ Adversary report', '', `Current for tests hash \`${hash}\`. All ${n} criteria held against the adversary's attempts.`, ...notes])
  return 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main()
