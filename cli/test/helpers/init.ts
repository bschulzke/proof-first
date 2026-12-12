// Helpers for the init tests: a plain project to set up, a way to run
// "proof-first init" in it, and readers for what it wrote.
//
// Written from the criteria in proof/criteria/init.md, not from the code under test.

import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach } from 'vitest'
import { parse } from 'yaml'
import { main } from '../../src/cli.js'
import { createFixture, type Fixture, key } from './fixture.js'

export const SETTINGS = 'proof-first.config.json'
export const WORKFLOW = '.github/workflows/proof-first.yml'
export const START = '<!-- proof-first:start -->'
export const END = '<!-- proof-first:end -->'
/** A pin of bschulzke/proof-first. Init can't check it exists, only its form. */
export const REF = '3f1c2a9d8b7e6f5a4c3b2a1908f7e6d5c4b3a291'
export const OTHER_REF = '0a1b2c3d4e5f60718293a4b5c6d7e8f901234567'
export const BASE_SHA = /\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/
export const HEAD_SHA = /\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/

const made: string[] = []

/** A temporary folder, removed after the test. */
export function tempDir(prefix = 'proof-first-init-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/**
 * Gives every test its own empty home folder and global git settings, so a
 * signing key in the developer's own git settings never leaks into a test.
 */
export function isolateHome(): { home: () => string } {
  let saved: Record<string, string | undefined> = {}
  let home = ''
  beforeEach(() => {
    saved = { HOME: process.env.HOME, GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }
    home = tempDir('proof-first-home-')
    writeFileSync(join(home, '.gitconfig'), '')
    process.env.HOME = home
    process.env.GIT_CONFIG_GLOBAL = join(home, '.gitconfig')
    process.env.XDG_CONFIG_HOME = join(home, '.config')
  })
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  return { home: () => home }
}

/** A project with one commit: a README and a source file. */
export function project(files: Record<string, string> = {}): Fixture {
  const fixture = createFixture()
  made.push(fixture.dir)
  fixture.write({ 'README.md': '# Adding\n', 'src/add.js': 'export function add(a, b) {\n  return a + b\n}\n', ...files })
  fixture.commit('Start the project')
  return fixture
}

export interface Ran {
  code: number
  stdout: string
  stderr: string
  /** stdout and stderr together. */
  output: string
}

/** Runs "proof-first <argv>" in a folder. */
export async function cli(cwd: string, ...argv: string[]): Promise<Ran> {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) })
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/** Runs "proof-first init <argv>" in a folder. */
export function runInit(cwd: string, ...argv: string[]): Promise<Ran> {
  return cli(cwd, 'init', ...argv)
}

/** The public key file of a fixture key; its private key sits beside it. */
export function pubFile(name: 'approver' | 'stranger' = 'approver'): string {
  return `${key(name).file}.pub`
}

/** Options that make init succeed in a plain project. */
export function goodArgs(extra: string[] = []): string[] {
  return ['--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', REF, ...extra]
}

/** An SSH key pair made with a passphrase. Returns the private key's path. */
export function keyWithPassphrase(): string {
  const file = join(tempDir('proof-first-key-'), 'locked')
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', 'correct horse battery', '-C', 'locked', '-f', file])
  return file
}

/**
 * A new SSH key pair. Returns the private key's path; its .pub is beside it.
 * format is the private key's format as ssh-keygen -m names it.
 */
export function makeKey(options: { passphrase: string; comment: string; type?: 'ed25519' | 'ecdsa' | 'rsa'; format?: 'RFC4716' | 'PEM' | 'PKCS8' }): string {
  const file = join(tempDir('proof-first-key-'), 'id')
  const args = ['-q', '-t', options.type ?? 'ed25519', '-N', options.passphrase, '-C', options.comment, '-f', file]
  if (options.type === 'rsa') args.push('-b', '2048')
  if (options.format) args.push('-m', options.format)
  execFileSync('ssh-keygen', args)
  return file
}

/** Copies a public key to a folder of its own, with no private key beside it. */
export function lonePublicKey(name: 'approver' | 'stranger' = 'approver'): string {
  const file = join(tempDir('proof-first-pub-'), `${name}.pub`)
  copyFileSync(pubFile(name), file)
  return file
}

/** Every file in a folder except .git, with its contents. */
export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name)
      if (entry.name === '.git' && folder === dir) continue
      if (entry.isDirectory()) walk(full)
      else files[relative(dir, full)] = readFileSync(full).toString('base64')
    }
  }
  walk(dir)
  return files
}

export function read(dir: string, path: string): string {
  return readFileSync(join(dir, path), 'utf8')
}

/**
 * Everything git keeps for a repository: every file in .git, byte for byte,
 * except the index, whose bytes git may rewrite just by looking. The index is
 * compared by what it holds instead.
 */
export function gitState(fixture: Fixture): Record<string, string> {
  const files: Record<string, string> = {}
  const root = join(fixture.dir, '.git')
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name)
      const path = relative(root, full)
      if (path === 'index') continue
      if (entry.isDirectory()) walk(full)
      else files[path] = readFileSync(full).toString('base64')
    }
  }
  walk(root)
  files['(index entries)'] = fixture.git('ls-files', '--stage')
  return files
}

/** What init printed for each of its files, from its "Wrote", "Updated" and "Kept" lines. */
export function printed(ran: Ran): Record<string, string[]> {
  const found: Record<string, string[]> = {}
  for (const line of ran.stdout.split(/\r?\n/)) {
    const m = /^(Wrote|Updated|Kept) (.+)$/.exec(line)
    if (m) (found[m[2]!] ??= []).push(m[1]!)
  }
  return found
}

const CRITERIA_FILE = join(dirname(fileURLToPath(import.meta.url)), '../../proof/criteria/init.md')

/** The rules block, exactly as the AGENT-1 criterion gives it, with \n line endings. */
export function rulesBlock(): string {
  const text = readFileSync(CRITERIA_FILE, 'utf8').replace(/\r\n/g, '\n')
  const section = text.slice(text.indexOf('## AGENT-1'))
  const m = /```markdown\n([\s\S]*?)\n```/.exec(section)
  if (!m) throw new Error('The AGENT-1 criterion has no rules block')
  return m[1]!
}

// ---------- The workflow ----------

export type Map = Record<string, unknown>

export interface Step extends Map {
  uses?: string
  run?: string
  with?: Map
  env?: Map
}

export interface Job extends Map {
  steps?: Step[]
  env?: Map
  permissions?: unknown
}

export interface Workflow {
  text: string
  doc: Map & { jobs: Record<string, Job>; env?: Map; permissions?: unknown }
}

export function readWorkflow(dir: string): Workflow {
  const text = read(dir, WORKFLOW)
  const doc = parse(text) as Workflow['doc']
  if (typeof doc !== 'object' || doc === null || typeof doc.jobs !== 'object' || doc.jobs === null) {
    throw new Error('The workflow has no jobs')
  }
  return { text, doc }
}

/** The workflow's triggers as a map from event name to its filters (null when none). */
export function triggers(wf: Workflow): Map {
  const on = wf.doc.on ?? wf.doc.true
  if (typeof on === 'string') return { [on]: null }
  if (Array.isArray(on)) return Object.fromEntries(on.map((e) => [String(e), null]))
  if (typeof on === 'object' && on !== null) return on as Map
  return {}
}

export function allSteps(wf: Workflow): { jobName: string; job: Job; step: Step; index: number }[] {
  return Object.entries(wf.doc.jobs).flatMap(([jobName, job]) =>
    (job.steps ?? []).map((step, index) => ({ jobName, job, step, index })),
  )
}

/** The one job, or an error when there isn't exactly one. */
export function onlyJob(wf: Workflow): { name: string; job: Job; steps: Step[] } {
  const jobs = Object.entries(wf.doc.jobs)
  if (jobs.length !== 1) throw new Error(`The workflow has ${jobs.length} jobs`)
  const [name, job] = jobs[0]!
  if (!Array.isArray(job.steps)) throw new Error('The job has no steps')
  return { name, job, steps: job.steps }
}

/**
 * A step's script with its environment variables filled in from the
 * workflow's, the job's and the step's env, line continuations joined and
 * quotes dropped, so what each command line receives can be read.
 */
export function resolvedRun(wf: Workflow, job: Job, step: Step): string {
  if (typeof step.run !== 'string') return ''
  const env: Record<string, string> = {}
  for (const layer of [wf.doc.env, job.env, step.env]) {
    if (layer && typeof layer === 'object') for (const [k, v] of Object.entries(layer)) env[k] = String(v)
  }
  let script = step.run.replace(/\\\r?\n[ \t]*/g, ' ')
  for (const name of Object.keys(env).sort((a, b) => b.length - a.length)) {
    const pattern = new RegExp(`\\$\\{${name}\\}|\\$${name}(?![A-Za-z0-9_])`, 'g')
    script = script.replace(pattern, () => env[name]!)
  }
  return script.replace(/["']/g, '')
}

/** A script's lines that do something: not blank and not comments. */
export function commandLines(script: string): string[] {
  return script
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'))
}

const exact = (re: RegExp) => new RegExp(`^${re.source}$`)
export const isBase = (value: unknown) => typeof value === 'string' && exact(BASE_SHA).test(value.trim())
export const isHead = (value: unknown) => typeof value === 'string' && exact(HEAD_SHA).test(value.trim())

/** A folder path as written in the workflow, without a leading ./ or trailing /. */
export function folder(path: unknown): string {
  return String(path).trim().replace(/^\.\//, '').replace(/\/+$/, '')
}

/** npm ci and its options that only quiet npm or skip install scripts. */
export const NPM_CI_OK_FLAGS = [
  '--ignore-scripts',
  '--no-audit',
  '--audit=false',
  '--no-fund',
  '--fund=false',
  '--no-progress',
  '--progress=false',
  '--prefer-offline',
  '--no-update-notifier',
  '--update-notifier=false',
  '--foreground-scripts',
  '--silent',
  '-s',
  '--quiet',
  '-q',
]

/** Whether one command is "npm ci" or "npm clean-install" with only allowed options. */
export function isNpmCi(command: string): boolean {
  const words = command.trim().split(/\s+/)
  if (words[0] !== 'npm' || (words[1] !== 'ci' && words[1] !== 'clean-install')) return false
  return words.slice(2).every((w) => NPM_CI_OK_FLAGS.includes(w) || /^--loglevel=(silent|error|warn|notice|http|info|verbose|silly)$/.test(w))
}

export function isCheckout(step: Step): boolean {
  return typeof step.uses === 'string' && /^actions\/checkout@/.test(step.uses)
}

// ---------- Running a test command the way check does ----------

/**
 * Stand-ins for npm, npx and Vitest. npm ci "installs" a Vitest into
 * node_modules, but only when nothing asks it to leave part of the install
 * out; npx runs only an installed Vitest; Vitest writes JUnit XML only when
 * it runs once with the JUnit reporter writing to $PROOF_FIRST_JUNIT.
 * FAKE_NPM_FAIL makes npm ci install Vitest and then fail; FAKE_VITEST_FAIL
 * makes Vitest write its results and then fail. Every call is logged, in
 * order, to $FAKE_LOG.
 */
export function fakeTools(): { bin: string; log: string } {
  const bin = tempDir('proof-first-fake-bin-')
  const log = join(bin, 'calls.log')
  writeFileSync(log, '')
  const shim = (name: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\nexec node "${join(bin, `${name}.cjs`)}" "$@"\n`)
    chmodSync(join(bin, name), 0o755)
  }
  writeFileSync(
    join(bin, 'vitest.cjs'),
    `const fs = require('fs')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, 'vitest ' + JSON.stringify(args) + '\\n')
const positional = args.filter((a) => !a.startsWith('-'))
const once = positional[0] === 'run' || args.includes('--run')
if (!once || args.includes('--watch')) { console.error('vitest would watch'); process.exit(1) }
const values = (name) => {
  const found = []
  args.forEach((a, i) => {
    if (a === name) found.push(args[i + 1])
    else if (a.startsWith(name + '=')) found.push(a.slice(name.length + 1))
  })
  return found
}
const reporters = values('--reporter').flatMap((r) => String(r).split(','))
const outputs = [...values('--outputFile'), ...values('--outputFile.junit')]
const target = process.env.PROOF_FIRST_JUNIT
if (!reporters.includes('junit') || !outputs.includes(target)) { console.error('no junit report to ' + target); process.exit(1) }
fs.writeFileSync(target, '<?xml version="1.0"?><testsuites><testsuite name="fake"><testcase name="[FAKE-1] ran through vitest"/></testsuite></testsuites>')
process.exit(process.env.FAKE_VITEST_FAIL ? 1 : 0)
`,
  )
  writeFileSync(
    join(bin, 'npm.cjs'),
    `const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, 'npm ' + JSON.stringify(args) + '\\n')
const ok = ${JSON.stringify(NPM_CI_OK_FLAGS)}
const command = args[0]
if (command === 'ci' || command === 'clean-install') {
  if (!fs.existsSync('package-lock.json')) { console.error('npm ci needs package-lock.json'); process.exit(1) }
  const fine = args.slice(1).every((a) => ok.includes(a) || /^--loglevel=\\w+$/.test(a))
  const settings = Object.keys(process.env).filter((k) => /^npm_config_/i.test(k))
  // Like npm with --dry-run, --omit, --prefix or NODE_ENV=production: nothing lands in ./node_modules.
  if (!fine || settings.length > 0 || process.env.NODE_ENV === 'production') { console.error('installed nothing here'); process.exit(0) }
  fs.mkdirSync('node_modules/.bin', { recursive: true })
  fs.writeFileSync('node_modules/.bin/vitest', '#!/bin/sh\\nexec node "' + path.join(__dirname, 'vitest.cjs') + '" "$@"\\n', { mode: 0o755 })
  if (process.env.FAKE_NPM_FAIL) { console.error('npm ci failed part way'); process.exit(1) }
  process.exit(0)
}
if (command === 'exec' || command === 'x') {
  const rest = args.slice(1).filter((a) => a !== '--')
  const at = rest.findIndex((a) => !a.startsWith('-'))
  if (rest[at] !== 'vitest' || !fs.existsSync('node_modules/.bin/vitest')) process.exit(1)
  process.exit(spawnSync('node_modules/.bin/vitest', rest.slice(at + 1), { stdio: 'inherit' }).status ?? 1)
}
process.exit(1)
`,
  )
  writeFileSync(
    join(bin, 'npx.cjs'),
    `const fs = require('fs')
const { spawnSync } = require('child_process')
const args = process.argv.slice(2)
fs.appendFileSync(process.env.FAKE_LOG, 'npx ' + JSON.stringify(args) + '\\n')
const rest = args.filter((a) => a !== '--')
const at = rest.findIndex((a) => !a.startsWith('-'))
if (rest[at] !== 'vitest') process.exit(1)
// Without an installed Vitest a real npx would download whatever version is newest.
if (!fs.existsSync('node_modules/.bin/vitest')) { console.error('vitest is not installed'); process.exit(1) }
process.exit(spawnSync('node_modules/.bin/vitest', rest.slice(at + 1), { stdio: 'inherit' }).status ?? 1)
`,
  )
  for (const name of ['npm', 'npx', 'vitest']) shim(name)
  return { bin, log }
}

/** Writes exactly the files of a commit into a new folder, as check does. */
export function bareCopy(fixture: Fixture, ref = 'HEAD'): string {
  const copy = tempDir('proof-first-copy-')
  const archive = execFileSync('git', ['archive', '--format=tar', ref], { cwd: fixture.dir })
  execFileSync('tar', ['-x', '-C', copy], { input: archive })
  return copy
}

/**
 * Runs a test command in a folder the way check does: through the shell, with
 * $PROOF_FIRST_JUNIT set. npm's own settings and NODE_ENV from the test run
 * are left out, so only the command decides how npm behaves.
 */
export function runTestCommand(command: string, cwd: string, tools: { bin: string; log: string }, extraEnv: Record<string, string> = {}) {
  const outDir = join(tempDir('proof-first-results-'), 'results here')
  mkdirSync(outDir)
  const results = join(outDir, 'junit.xml')
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^npm_config_/i.test(k) && k !== 'NODE_ENV'))
  let status = 0
  try {
    execFileSync('sh', ['-c', command], {
      cwd,
      env: { ...env, PATH: `${tools.bin}:${process.env.PATH}`, PROOF_FIRST_JUNIT: results, FAKE_LOG: tools.log, ...extraEnv },
      stdio: 'pipe',
    })
  } catch (error) {
    status = (error as { status?: number }).status ?? 1
  }
  return {
    status,
    results: existsSync(results) ? readFileSync(results, 'utf8') : null,
    calls: readFileSync(tools.log, 'utf8').trim().split('\n').filter(Boolean),
  }
}
