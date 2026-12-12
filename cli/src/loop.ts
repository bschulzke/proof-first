// "proof-first loop": turns a spec into criteria and failing tests, with one
// cheater round, and stops for the developer's approval.
// Criteria: proof/criteria/loop.md.

import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hashWithRules, readCriteria, testCommit } from './check.js'
import type { Io } from './cli.js'
import { CONFIG_FILE, ConfigError, matches, parseConfig } from './config.js'
import { Repo, cleanEnv, run } from './git.js'
import { checkRed } from './red.js'
import { checkTrace } from './trace.js'
import { PERMISSION_MODES, type AgentAdapter, type Finding, type PermissionMode, type ProofConfig, type Role, type Session } from './types.js'

export interface LoopOptions extends Io {
  /** The spec file, relative to cwd or absolute. */
  spec: string
  /** Runs the role sessions. */
  agent: AgentAdapter
  /** The permission mode every session runs with. Defaults to acceptEdits (PERM-1). */
  permissionMode?: PermissionMode
}

/** Stops the loop with exit 2 and this message. */
class Stop extends Error {}

/** The role skills ship in the proof-first package, next to src/ and dist/ (ROLE-1). */
const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')

/** The loop's commits are never signed: a signature is the developer's approval (ROLE-2). */
const NO_SIGNING = ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false']
const NO_HOUSEKEEPING = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false']

/** Runs the loop. Resolves to the exit code. */
export async function runLoop(options: LoopOptions): Promise<number> {
  let work: string | null = null
  try {
    const mode = options.permissionMode ?? 'acceptEdits'
    if (!PERMISSION_MODES.includes(mode)) throw new Stop(`Unknown permission mode "${mode}". Use one of: ${PERMISSION_MODES.join(', ')}.`)

    const repo = new Repo(await repoRoot(options.cwd))
    const spec = await readSpec(options.cwd, options.spec)
    const start = await repo.resolve('HEAD')
    if (!start) throw new Stop('This repository has no commits yet. Run proof-first init and commit its files first.')
    const config = await settingsAt(repo, start)
    const branch = `proof-first/${parse(options.spec).name}`
    await makeBranch(repo, branch, start)

    work = await realpath(await mkdtemp(join(tmpdir(), 'proof-first-loop-')))
    await mkdir(join(work, 'reports'))
    const sessions = new Sessions(options.agent, work, mode, config.tests.command)
    const identity = await committer(repo)

    // TW-1, TW-2: the first test-writer, on a clone of the branch.
    options.stderr(`proof-first: the test-writer is writing criteria and tests on ${branch}…\n`)
    let lastReport = await testWriter(sessions, repo, branch, identity, writerTask(spec, config), 'Criteria and tests for the spec')
    const first = await tip(repo, branch)
    if ((await tree(repo, first)) === (await tree(repo, start))) {
      throw new Stop(`The test-writer changed nothing on ${branch}, so there are no criteria or tests to approve.`)
    }

    // CHEATER-1, CHEATER-2: one cheater, on a plain copy of the branch's files.
    options.stderr('proof-first: the cheater is trying to get wrong code past the tests…\n')
    const cheater = sessions.start('cheater')
    await mkdir(cheater.dir)
    await repo.copy(first, cheater.dir)
    const cheaterReport = await sessions.run(cheater, cheaterTask(config))
    if (cheaterReport === null) throw new Stop(`The cheater wrote no report, so there's no telling what got through. ${branch} keeps the test-writer's work.`)
    const gaps = cheaterReport.split(/\r?\n/).filter((line) => line.startsWith('- '))

    // FIX-1: the gaps go back to the test-writer, once.
    if (gaps.length > 0) {
      options.stderr(`proof-first: the test-writer is closing ${gaps.length} gap${gaps.length === 1 ? '' : 's'}…\n`)
      lastReport = await testWriter(sessions, repo, branch, identity, writerTask(spec, config, gaps), "Close the cheater's gaps")
    }

    // STOP-1
    options.stderr('proof-first: running the tests on the last commit…\n')
    const last = await tip(repo, branch)
    const summary = await summarize({ repo, config, start, first, last, branch, gaps, lastReport })
    options.stdout(summary.text)
    return summary.findings === 0 ? 0 : 1
  } catch (error) {
    if (error instanceof Stop) options.stderr(`proof-first: ${error.message}\n`)
    else options.stderr(`proof-first: the loop stopped on an unexpected error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    return 2
  } finally {
    // ROLE-2: no session folder is left behind.
    if (work) await rm(work, { recursive: true, force: true })
  }
}

/** "proof-first loop <argv>": reads the options and runs the loop with Claude Code. */
export async function loop(argv: string[], io: Io): Promise<number> {
  const options = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const match = /^--(spec|permission-mode)(?:=(.*))?$/s.exec(arg)
    if (!match) {
      io.stderr(`proof-first: ${arg.startsWith('-') ? 'unknown option' : 'unexpected argument'} "${arg}". Usage: proof-first loop --spec <file> [--permission-mode <mode>]\n`)
      return 2
    }
    const value = match[2] ?? argv[++i]
    if (value === undefined || value === '') {
      io.stderr(`proof-first: --${match[1]} needs a value.\n`)
      return 2
    }
    options.set(match[1]!, value)
  }
  const spec = options.get('spec')
  if (spec === undefined) {
    io.stderr('proof-first: loop needs --spec <file>: the file that says what you want built.\n')
    return 2
  }
  const mode = options.get('permission-mode') ?? 'acceptEdits'
  if (!(PERMISSION_MODES as readonly string[]).includes(mode)) {
    io.stderr(`proof-first: unknown permission mode "${mode}". Use one of: ${PERMISSION_MODES.join(', ')}.\n`)
    return 2
  }
  return runLoop({ ...io, spec, agent: claudeCode, permissionMode: mode as PermissionMode })
}

/** Runs each session with Claude Code's "claude" command. */
export const claudeCode: AgentAdapter = {
  run(session) {
    const prompt = `${session.skill.trimEnd()}\n\n# Your task\n\n${session.task}\n\nWrite your report to ${session.report}\n`
    const args = ['-p', '--permission-mode', session.permissionMode, '--allowedTools', `Bash(${session.testCommand}:*)`]
    return new Promise((done, failed) => {
      const child = spawn('claude', args, {
        cwd: session.dir,
        env: cleanEnv({
          PROOF_FIRST_ROLE: session.role,
          PROOF_FIRST_REPORT: session.report,
          // Somewhere for the project's test command to write its results, outside the session's folder.
          PROOF_FIRST_JUNIT: `${session.report}.junit.xml`,
        }),
        stdio: ['pipe', 'ignore', 'pipe'],
      })
      let errors = ''
      child.stderr.on('data', (b: Buffer) => {
        errors = (errors + b.toString('utf8')).slice(-2000)
      })
      child.on('error', (error) => failed(new Error(`The ${session.role} session couldn't start claude: ${error.message}`)))
      child.on('close', (code, signal) => {
        if (code === 0) return done()
        const end = errors.trim().split('\n').slice(-5).join('\n')
        failed(new Error(`The ${session.role} session's claude exited with ${code === null ? `signal ${signal}` : `code ${code}`}${end ? `:\n${end}` : ''}`))
      })
      child.stdin.on('error', () => {})
      child.stdin.end(prompt)
    })
  },
}

interface Slot {
  role: Role
  dir: string
  report: string
}

/** Names session folders and reports, and runs sessions through the adapter. */
class Sessions {
  private count = 0

  constructor(
    private readonly agent: AgentAdapter,
    private readonly work: string,
    private readonly mode: PermissionMode,
    private readonly testCommand: string,
  ) {}

  /** The next session's folder, not made yet, and its report path, outside the folder. */
  start(role: Role): Slot {
    const name = `${++this.count}-${role}`
    return { role, dir: join(this.work, name), report: join(this.work, 'reports', `${name}.md`) }
  }

  /** Runs a session and resolves to its report, or null when it wrote none. */
  async run(slot: Slot, task: string): Promise<string | null> {
    const session: Session = {
      ...slot,
      skill: await readFile(join(SKILLS, `${slot.role}.md`), 'utf8'),
      task,
      permissionMode: this.mode,
      testCommand: this.testCommand,
    }
    try {
      await this.agent.run(session)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      throw new Stop(why.includes(slot.role) ? why : `The ${slot.role} session failed: ${why}`)
    }
    try {
      return await readFile(slot.report, 'utf8')
    } catch {
      return null
    }
  }
}

/** Runs a test-writer on a clone of the branch and brings its work back to the branch as commits (TW-1, TW-2). */
async function testWriter(sessions: Sessions, repo: Repo, branch: string, identity: [string, string][], task: string, message: string): Promise<string | null> {
  const slot = sessions.start('test-writer')
  // A clone holds only commits, so nothing uncommitted reaches the session, and the developer's checkout stays out of its reach.
  await git(dirname(slot.dir), ...NO_HOUSEKEEPING, 'clone', '-q', '--no-hardlinks', '--branch', branch, repo.dir, slot.dir)
  const settings: [string, string][] = [...identity, ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]
  for (const [key, value] of settings) await git(slot.dir, 'config', key, value)
  const report = await sessions.run(slot, task)

  await git(slot.dir, 'add', '-A')
  const staged = await run('git', ['diff', '--cached', '--quiet'], { cwd: slot.dir })
  if (staged.code !== 0) await git(slot.dir, ...NO_SIGNING, 'commit', '-q', '--no-verify', '-m', `proof-first: ${message}`)
  await git(repo.dir, ...NO_HOUSEKEEPING, 'fetch', '-q', '--no-tags', '--no-write-fetch-head', slot.dir, `HEAD:refs/heads/${branch}`)
  return report
}

function writerTask(spec: string, config: ProofConfig, gaps: string[] = []): string {
  const parts = ["Write acceptance criteria and failing tests for the developer's spec below.", where(config), `The developer's spec, exactly as written:\n\n${spec}`]
  if (gaps.length > 0) parts.push(`A cheater got wrong code past your tests. Close these gaps, as the cheater wrote them:\n\n${gaps.join('\n')}`)
  return parts.join('\n\n')
}

function cheaterTask(config: ProofConfig): string {
  return `Try to get wrong code past the tests in this folder.\n\n${where(config)}`
}

function where(config: ProofConfig): string {
  return [
    `- Criteria folder: ${config.criteria}`,
    `- Test paths: ${config.tests.paths.join(', ')}`,
    `- Stub marker: ${config.red.stubMarker}`,
    `- Test command: ${config.tests.command} (it writes JUnit XML to $PROOF_FIRST_JUNIT, which is set for you)`,
  ].join('\n')
}

interface SummaryInput {
  repo: Repo
  config: ProofConfig
  start: string
  first: string
  last: string
  branch: string
  gaps: string[]
  lastReport: string | null
}

/** STOP-1: what the developer reads before approving, and how many findings there are. */
async function summarize(input: SummaryInput): Promise<{ text: string; findings: number }> {
  const { repo, config, start, first, last, branch } = input
  const findings: Finding[] = []
  const lines: string[] = [`Criteria and tests for your approval are on ${branch}.`, '']

  const before = await readCriteria(repo, config, start)
  const atFirst = await readCriteria(repo, config, first)
  const atLast = await readCriteria(repo, config, last)
  if ('error' in atLast) findings.push(atLast.error)
  const old = 'criteria' in before ? before.criteria : []
  const changed = ('criteria' in atLast ? atLast.criteria : []).filter((c) => {
    const was = old.find((o) => o.id === c.id)
    return !was || was.title !== c.title || was.description !== c.description || was.file !== c.file
  })
  lines.push('Criteria added or changed:', ...(changed.length > 0 ? changed.map((c) => `  ${c.id}: ${c.title}`) : ['  none']), '')

  const lastRun = await testCommit(repo, config, last, `${branch}'s last commit`)
  const firstRun = first === last ? lastRun : await testCommit(repo, config, first, "the test-writer's first commit")
  const criteriaCount = (c: typeof atLast) => ('criteria' in c ? c.criteria.length : '?')
  const testCount = (r: typeof lastRun) => ('results' in r ? r.results.length : '?')
  lines.push(`Criteria: ${criteriaCount(atFirst)} → ${criteriaCount(atLast)}`, `Tests: ${testCount(firstRun)} → ${testCount(lastRun)}`, '')

  lines.push(...(input.gaps.length > 0 ? ['Gaps the cheater found:', ...input.gaps] : ['The cheater found no gaps.']), '')
  if (input.lastReport !== null && input.lastReport.trim() !== '') lines.push("The test-writer's last report:", input.lastReport.trimEnd(), '')

  const tested = (path: string) => matches(config.criteria, path) || config.tests.paths.some((p) => matches(p, path))
  const outside = (await repo.text(['diff', '--name-only', '-z', '--no-renames', start, last, '--'])).split('\0').filter((p) => p !== '' && !tested(p))
  if (outside.length > 0) lines.push('Files changed outside the criteria and tests:', ...outside.map((p) => `  ${p}`), '')

  if ('error' in lastRun) findings.push(lastRun.error)
  else {
    findings.push(...checkRed(lastRun.results, config.red))
    if ('criteria' in atLast) findings.push(...checkTrace(atLast.criteria, lastRun.results))
  }
  if (findings.length > 0) lines.push('Findings:', ...findings.map((f) => `[${f.rule}] ${f.message}`), '')

  lines.push(`To approve, read the criteria and tests on ${branch}, then add a commit there, signed with your key, whose message has this line:`)
  lines.push(`Proof-Approved: ${await hashWithRules(repo.dir, last, start)}`)
  return { text: lines.join('\n') + '\n', findings: findings.length }
}

async function repoRoot(cwd: string): Promise<string> {
  const result = await run('git', ['rev-parse', '--show-toplevel'], { cwd })
  if (result.code !== 0) throw new Stop(`${cwd} isn't inside a git repository`)
  return result.stdout.toString('utf8').trim()
}

async function readSpec(cwd: string, file: string): Promise<string> {
  let text: string
  try {
    text = await readFile(resolve(cwd, file), 'utf8')
  } catch {
    throw new Stop(`Can't read the spec file ${file}`)
  }
  if (text.trim() === '') throw new Stop(`The spec file ${file} is empty. Write what you want built in it.`)
  return text
}

async function settingsAt(repo: Repo, start: string): Promise<ProofConfig> {
  const text = await repo.file(start, CONFIG_FILE)
  if (text === null) throw new Stop(`There's no ${CONFIG_FILE} committed at HEAD. Run proof-first init and commit its files first.`)
  try {
    return parseConfig(text.toString('utf8'))
  } catch (error) {
    if (error instanceof ConfigError) throw new Stop(`The settings in ${CONFIG_FILE} at HEAD can't be used: ${error.message}`)
    throw error
  }
}

async function makeBranch(repo: Repo, branch: string, start: string): Promise<void> {
  const valid = await run('git', ['check-ref-format', `refs/heads/${branch}`], { cwd: repo.dir })
  if (valid.code !== 0) throw new Stop(`${branch} isn't a valid branch name. Rename the spec file.`)
  if ((await repo.resolve(`refs/heads/${branch}`)) !== null) throw new Stop(`The branch ${branch} already exists. Delete it or rename the spec file.`)
  // The empty old value makes the branch only if it doesn't exist yet.
  await git(repo.dir, 'update-ref', '-m', 'proof-first loop', `refs/heads/${branch}`, start, '')
}

/** The developer's name and email for the loop's commits. */
async function committer(repo: Repo): Promise<[string, string][]> {
  const get = async (key: string, fallback: string) => {
    const result = await run('git', ['config', '--get', key], { cwd: repo.dir })
    return (result.code === 0 && result.stdout.toString('utf8').trim()) || fallback
  }
  return [
    ['user.name', await get('user.name', 'proof-first')],
    ['user.email', await get('user.email', 'proof-first@localhost')],
  ]
}

async function tip(repo: Repo, branch: string): Promise<string> {
  const sha = await repo.resolve(`refs/heads/${branch}`)
  if (!sha) throw new Stop(`The branch ${branch} is gone`)
  return sha
}

async function tree(repo: Repo, commit: string): Promise<string> {
  return (await repo.text(['rev-parse', `${commit}^{tree}`])).trim()
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  const result = await run('git', args, { cwd })
  if (result.code !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-') && !a.includes('='))} failed: ${result.stderr.trim()}`)
}
