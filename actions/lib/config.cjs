// Reads and checks proof.config.json, the one file each project fills in.
//
// Every shared check reads its settings from here, so a project never edits
// the checks themselves. The checks read the copy on the pull request's BASE
// commit, so a pull request can't loosen the rules that judge it; and the
// file is always protected, so any change to it needs the owner's approval.

'use strict'

const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const CONFIG_FILE = 'proof.config.json'

/**
 * Paths protected in every project, whatever the config says. They hold the
 * checks, the rules for agents and the config itself.
 */
const ALWAYS_PROTECTED = ['.github/', '.claude/', 'CLAUDE.md', 'AGENTS.md', CONFIG_FILE]

const DEFAULTS = {
  defaultBranch: 'main',
  protectedPaths: [],
  tests: { paths: ['tests/'], specs: ['tests/**'], ignore: ['**/package.json', '**/package-lock.json'] },
  adversary: { reports: 'docs/adversary/', minAttempts: 1 },
  mutation: null,
  renovate: null,
}

/** Converts a glob (`*` within a folder, `**` across folders, trailing `/` for a whole folder) to an anchored RegExp. */
function globToRegExp(glob) {
  const pattern = glob.endsWith('/') ? `${glob}**` : glob
  let out = ''
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*') {
      if (pattern[i + 2] === '/') {
        out += '(?:.*/)?' // `**/`: zero or more folders
        i += 2
      } else {
        out += '.*' // `**` at the end: anything below
        i += 1
      }
    } else if (c === '*') {
      out += '[^/]*'
    } else if (c === '?') {
      out += '[^/]'
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${out}$`)
}

/** A predicate that is true when a path matches any of the globs. */
function matcher(globs) {
  const regexes = globs.map(globToRegExp)
  return (path) => regexes.some((r) => r.test(path))
}

function fail(problem) {
  throw new Error(`${CONFIG_FILE}: ${problem}`)
}

const isStringList = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string' && s.trim() !== '')

/** Checks the parsed config and fills in defaults. Throws with a plain explanation on anything it can't use. */
function normalize(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('must be a JSON object.')
  const known = new Set([...Object.keys(DEFAULTS), '$comment'])
  const unknown = Object.keys(raw).filter((k) => !known.has(k))
  if (unknown.length > 0) fail(`unknown setting(s): ${unknown.join(', ')}.`)

  const cfg = { ...DEFAULTS, ...raw }
  if (typeof cfg.defaultBranch !== 'string' || !/^[\w./-]+$/.test(cfg.defaultBranch)) fail('"defaultBranch" must be a branch name.')
  if (!isStringList(cfg.protectedPaths)) fail('"protectedPaths" must be a list of globs.')

  const tests = { ...DEFAULTS.tests, ...(raw.tests ?? {}) }
  for (const key of ['paths', 'specs', 'ignore']) {
    if (!Array.isArray(tests[key]) || !tests[key].every((s) => typeof s === 'string' && s.trim() !== '')) fail(`"tests.${key}" must be a list of globs.`)
  }
  if (tests.paths.length === 0) fail('"tests.paths" must name at least one folder or glob: the tests the owner approves.')
  if (tests.specs.length === 0) fail('"tests.specs" must name at least one glob.')
  cfg.tests = tests

  const adversary = { ...DEFAULTS.adversary, ...(raw.adversary ?? {}) }
  if (typeof adversary.reports !== 'string' || !adversary.reports.endsWith('/')) fail('"adversary.reports" must be a folder ending in "/".')
  if (!Number.isInteger(adversary.minAttempts) || adversary.minAttempts < 1) fail('"adversary.minAttempts" must be a whole number, at least 1.')
  cfg.adversary = adversary

  if (cfg.mutation !== null) {
    const m = cfg.mutation
    if (typeof m !== 'object' || Array.isArray(m)) fail('"mutation" must be an object or null.')
    if (typeof m.report !== 'string' || m.report.trim() === '') fail('"mutation.report" must name the mutation-testing JSON report.')
    if (typeof m.threshold !== 'number' || m.threshold < 0 || m.threshold > 100) fail('"mutation.threshold" must be a number from 0 to 100.')
  }
  if (cfg.renovate !== null) {
    const r = cfg.renovate
    if (typeof r !== 'object' || typeof r.autoBranchPrefix !== 'string' || !r.autoBranchPrefix.endsWith('/')) {
      fail('"renovate" must be null or { "autoBranchPrefix": "renovate/auto/" }.')
    }
  }
  return cfg
}

/** Every protected glob: the fixed ones, the project's own, and the approved tests. */
function protectedGlobs(cfg) {
  return [...new Set([...ALWAYS_PROTECTED, ...cfg.protectedPaths, ...cfg.tests.paths, cfg.adversary.reports])]
}

function parse(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch (e) {
    fail(`isn't valid JSON (${e.message}).`)
  }
  return normalize(raw)
}

/** Loads the config from a file in the working tree. */
function loadFile(file = CONFIG_FILE) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    fail(`not found at ${file}. Every project using these checks needs one at its root.`)
  }
  return parse(text)
}

/** Loads the config as it is at a git commit (the pull request's base, so a PR can't change the rules that judge it). */
function loadAtCommit(ref, cwd = process.cwd()) {
  let text
  try {
    text = execFileSync('git', ['show', `${ref}:${CONFIG_FILE}`], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    fail(`not found at commit ${ref}. Add it to the default branch first, in a pull request of its own.`)
  }
  return parse(text)
}

module.exports = { CONFIG_FILE, ALWAYS_PROTECTED, DEFAULTS, globToRegExp, matcher, normalize, parse, protectedGlobs, loadFile, loadAtCommit }
