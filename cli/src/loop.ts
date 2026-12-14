// The loop: turns a spec into criteria and failing tests in the developer's
// working tree, with one cheater round, and stops for their approval. It
// never touches git: branches and commits are the developer's.
// Criteria: proof/criteria/loop.md.

import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { claudeCode, type QueryFn } from './claude.js'
import { hashWithRules, protectedHash, readCriteria, testCommit } from './check.js'
import type { Io } from './cli.js'
import { CONFIG_FILE, ConfigError, matches, parseConfig } from './config.js'
import { Repo, cleanEnv, run } from './git.js'
import { checkRed } from './red.js'
import { checkTrace } from './trace.js'
import { testView, type Before } from './view.js'
import { PERMISSION_MODES, type AgentAdapter, type Criterion, type Finding, type PermissionMode, type ProofConfig, type Role, type Session, type SessionEnd } from './types.js'

export interface LoopOptions extends Io {
  /** The spec file, relative to cwd or absolute. Without it, the spec comes from the editor (EDIT-1). */
  spec?: string
  /** Runs the role sessions. */
  agent: AgentAdapter
  /** The permission mode every session runs with. Defaults to acceptEdits (PERM-1). */
  permissionMode?: PermissionMode
}

const USAGE = 'Usage: proof-first [--spec <file>] [--permission-mode <mode>]'

/** Stops the loop with exit 2 and this message. */
class Stop extends Error {}

/** The role skills ship in the proof-first package, next to src/ and dist/ (ROLE-1). */
const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills')

/** The notes in the editor's file. Only these exact lines are left out of the spec, wherever they are (EDIT-1). */
const NOTES = [
  '<!-- proof-first: write the spec anywhere in this file, then save and quit. -->',
  '<!-- proof-first: these two notes are left out. An empty spec cancels. -->',
]
const EDITOR_FILE = `\n${NOTES.join('\n')}\n`

/** Runs the loop. Resolves to the exit code. */
export async function runLoop(options: LoopOptions): Promise<number> {
  let work: string | null = null
  // The editor's file, and whether it holds a spec worth keeping (EDIT-1).
  let edited: string | null = null
  let written = false
  let code = 2
  // BUSY-1: the spinner, from when the loop has the spec until it ends.
  let stopBusy: (() => void) | undefined
  try {
    const mode = options.permissionMode ?? 'acceptEdits'
    if (!PERMISSION_MODES.includes(mode)) throw new Stop(`Unknown permission mode "${mode}". Use one of: ${PERMISSION_MODES.join(', ')}.`)

    // LOOP-1: the refusals, before anything is asked.
    const root = await repoRoot(options.cwd)
    const config = await readSettings(root)
    let spec: string | null = null
    let specInTree: string | null = null
    if (options.spec !== undefined) {
      const file = resolve(options.cwd, options.spec)
      spec = await readSpec(file, options.spec)
      specInTree = await inTree(root, file)
    } else if (!options.terminal) {
      throw new Stop(`Without a terminal there's no editor for the spec. Give it with --spec <file>.\n${USAGE}`)
    }

    // TREE-1
    await confirmChanges(root, specInTree, options)

    // EDIT-1
    if (spec === null) {
      edited = join(await mkdtemp(join(tmpdir(), 'proof-first-spec-')), 'spec.md')
      spec = await editSpec(edited, options.cwd, root)
      written = true
    }
    stopBusy = options.terminal?.busy()

    work = await realpath(await mkdtemp(join(tmpdir(), 'proof-first-loop-')))
    const snapshots = await Snapshots.create(join(work, 'snapshots'), root)
    const sessions = new Sessions(options.agent, work, mode, config.tests.command)
    const start = await snapshots.take()

    // TW-1, TW-2: the first test-writer, in the working tree.
    options.stderr('proof-first: the test-writer is writing criteria and tests in the working tree…\n')
    const writer = await sessions.run('test-writer', root, writerTask(spec, config))
    let lastReport = writer.report
    const first = await snapshots.take()
    if ((await snapshots.tree(first)) === (await snapshots.tree(start))) {
      throw new Stop(`The test-writer changed nothing in the working tree, so there are no criteria or tests to approve.${why(writer.report, writer.end)}`)
    }

    // CHEATER-1, CHEATER-2: one cheater, on a throwaway copy of the working tree's files.
    options.stderr('proof-first: the cheater is trying to get wrong code past the tests…\n')
    const cheaterDir = join(work, 'cheater')
    await mkdir(cheaterDir)
    await snapshots.repo.copy(first, cheaterDir)
    if (specInTree !== null) await rm(join(cheaterDir, specInTree), { force: true })
    const cheater = await sessions.run('cheater', cheaterDir, cheaterTask(config))
    const cheaterReport = cheater.report
    if (cheaterReport === null) {
      throw new Stop(`The cheater wrote no report, so there's no telling what got through. The working tree keeps the test-writer's work.${why(null, cheater.end)}`)
    }
    const gaps = cheaterReport.split(/\r?\n/).filter((line) => line.startsWith('- '))

    // FIX-1: the gaps go back to the test-writer, once.
    let last = first
    if (gaps.length > 0) {
      options.stderr(`proof-first: the test-writer is closing ${gaps.length} gap${gaps.length === 1 ? '' : 's'}…\n`)
      lastReport = (await sessions.run('test-writer', root, writerTask(spec, config, gaps))).report
      last = await snapshots.take()
    }

    // STOP-1
    options.stderr('proof-first: running the tests on a copy of the working tree…\n')
    const summary = await summarize({ repo: snapshots.repo, root, config, start, first, last, gaps, lastReport })
    options.stdout(summary.text)
    code = summary.findings === 0 ? 0 : 1
    return code
  } catch (error) {
    if (error instanceof Stop) options.stderr(`proof-first: ${error.message}\n`)
    else options.stderr(`proof-first: the loop stopped on an unexpected error: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    return code
  } finally {
    stopBusy?.()
    // ROLE-2: no session folder is left behind.
    if (work) await rm(work, { recursive: true, force: true })
    // EDIT-1: a written spec is kept when the loop stops on an error, so it isn't lost.
    if (edited) {
      if (written && code === 2) options.stderr(`proof-first: your spec is kept in ${edited}\n`)
      else await rm(dirname(edited), { recursive: true, force: true })
    }
  }
}

/** "proof-first [loop] <argv>": reads the options and runs the loop with Claude Code. */
export async function loop(argv: string[], io: Io, query?: QueryFn): Promise<number> {
  const options = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const match = /^--(spec|permission-mode)(?:=(.*))?$/s.exec(arg)
    if (!match) {
      io.stderr(`proof-first: ${arg.startsWith('-') ? 'unknown option' : 'unexpected argument'} "${arg}".\n${USAGE}\n`)
      return 2
    }
    const value = match[2] ?? argv[++i]
    if (value === undefined || value === '') {
      io.stderr(`proof-first: --${match[1]} needs a value.\n`)
      return 2
    }
    options.set(match[1]!, value)
  }
  const mode = options.get('permission-mode') ?? 'acceptEdits'
  if (!(PERMISSION_MODES as readonly string[]).includes(mode)) {
    io.stderr(`proof-first: unknown permission mode "${mode}". Use one of: ${PERMISSION_MODES.join(', ')}.\n`)
    return 2
  }
  const spec = options.get('spec')
  return runLoop({ ...io, ...(spec === undefined ? {} : { spec }), agent: claudeCode(io, query), permissionMode: mode as PermissionMode })
}

/** Why a session's work stopped the loop, as far as it left word (TW-2, CHEATER-2). */
function why(report: string | null, end: SessionEnd): string {
  const parts: string[] = []
  if (end.refused && end.refused.length > 0) parts.push('Claude Code refused it:', ...end.refused.map((r) => `  ${r}`))
  if (end.message?.trim()) parts.push('Its last message:', indent(end.message))
  if (report?.trim()) parts.push('Its report:', indent(report))
  return parts.length > 0 ? `\n${parts.join('\n')}` : ' The session left nothing to say why.'
}

function indent(text: string): string {
  return text.trimEnd().split(/\r?\n/).map((line) => `  ${line}`).join('\n')
}

class Sessions {
  private count = 0

  constructor(
    private readonly agent: AgentAdapter,
    private readonly work: string,
    private readonly mode: PermissionMode,
    private readonly testCommand: string,
  ) {}

  /** Runs a session in dir. Resolves to its report, or null when it wrote none, and how it ended. */
  async run(role: Role, dir: string, task: string): Promise<{ report: string | null; end: SessionEnd }> {
    const folder = join(this.work, 'reports', `${++this.count}-${role}`)
    await mkdir(folder, { recursive: true })
    const session: Session = {
      role,
      dir,
      skill: await readFile(join(SKILLS, `${role}.md`), 'utf8'),
      task,
      report: join(folder, 'report.md'),
      permissionMode: this.mode,
      testCommand: this.testCommand,
    }
    let end: SessionEnd
    try {
      end = (await this.agent.run(session)) ?? {}
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Stop(message.includes(role) ? message : `The ${role} session failed: ${message}`)
    }
    const report = await readFile(session.report, 'utf8').catch(() => null)
    return { report, end }
  }
}

/**
 * The working tree's files as commits in a throwaway repository of the
 * loop's own, so the checks that work on commits can judge them without the
 * developer's repository being touched.
 */
class Snapshots {
  private count = 0

  private constructor(
    readonly repo: Repo,
    private readonly root: string,
  ) {}

  static async create(dir: string, root: string): Promise<Snapshots> {
    await mustRun(root, ['init', '-q', '--bare', dir])
    return new Snapshots(new Repo(dir), root)
  }

  /** A commit of every file in the working tree that git doesn't ignore. */
  async take(): Promise<string> {
    const listed = (await mustRun(this.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])).split('\0')
    const paths: string[] = []
    for (const path of new Set(listed)) {
      if (path !== '' && (await exists(join(this.root, path)))) paths.push(path)
    }
    const git = ['--git-dir', this.repo.dir, '--work-tree', this.root, '--literal-pathspecs']
    const env = cleanEnv({
      GIT_INDEX_FILE: join(this.repo.dir, `index-${++this.count}`),
      GIT_AUTHOR_NAME: 'proof-first',
      GIT_AUTHOR_EMAIL: 'proof-first@localhost',
      GIT_COMMITTER_NAME: 'proof-first',
      GIT_COMMITTER_EMAIL: 'proof-first@localhost',
    })
    if (paths.length > 0) await mustRun(this.root, [...git, 'add', '-f', '--pathspec-from-file=-', '--pathspec-file-nul'], env, paths.join('\0'))
    const tree = (await mustRun(this.root, [...git, 'write-tree'], env)).trim()
    return (await mustRun(this.root, [...git, 'commit-tree', tree, '-m', 'The working tree'], env)).trim()
  }

  async tree(commit: string): Promise<string> {
    return (await this.repo.text(['rev-parse', `${commit}^{tree}`])).trim()
  }
}

/** TREE-1: names the changes in the working tree and asks whether to go on. */
async function confirmChanges(root: string, specInTree: string | null, options: LoopOptions): Promise<void> {
  const fields = (await mustRun(root, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all'])).split('\0')
  const changed: string[] = []
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i]!
    if (field === '') continue
    // A rename or copy is followed by the path it came from.
    if ('RC'.includes(field[0]!)) i++
    const path = field.slice(3)
    if (path !== specInTree) changed.push(path)
  }
  if (changed.length === 0) return
  const list = changed.map((p) => `  ${p}`).join('\n')
  if (!options.terminal) {
    throw new Stop(`The working tree has changes that aren't committed:\n${list}\nCommit or stash them first, or run proof-first in a terminal to go on with them.`)
  }
  options.stderr(`proof-first: the working tree has changes that aren't committed:\n${list}\nThe sessions will change the working tree alongside them.\n`)
  if ((await options.terminal.choose('Go on?', ['Go on', 'Cancel'], 1)) !== 0) throw new Stop('Cancelled.')
}

/** EDIT-1: opens git's editor on a new file and resolves to everything written in it but the notes. */
async function editSpec(file: string, cwd: string, root: string): Promise<string> {
  const editor = await gitEditor(root)
  await writeFile(file, EDITOR_FILE)
  // Run the way git runs it, so an editor command with arguments works.
  const result = await new Promise<string>((done) => {
    const child = spawn('sh', ['-c', `${editor} "$@"`, editor, file], { cwd, env: cleanEnv(), stdio: 'inherit' })
    child.on('error', (error) => done(`couldn't start: ${error.message}`))
    child.on('close', (code, signal) => done(code === 0 ? '' : `exited with ${code === null ? `signal ${signal}` : `code ${code}`}`))
  })
  if (result !== '') throw new Stop(`The editor (${editor}) ${result}, so there's no spec.`)
  const text = await readFile(file, 'utf8')
  // Text typed on any line counts, so a spec typed under the notes isn't lost.
  const spec = text
    .split('\n')
    .filter((line) => !NOTES.includes(line.replace(/\r$/, '')))
    .join('\n')
  if (spec.trim() === '') throw new Stop('Cancelled: the spec is empty.')
  return spec
}

/**
 * The editor git commit would use: GIT_EDITOR, then core.editor, then VISUAL,
 * then EDITOR. git var skips VISUAL when TERM is unset or dumb, so the order
 * is read here, and git var only names git's own default.
 */
async function gitEditor(root: string): Promise<string> {
  const config = await run('git', ['config', 'core.editor'], { cwd: root })
  const configured = config.code === 0 ? config.stdout.toString('utf8').trim() : ''
  const editor = process.env.GIT_EDITOR || configured || process.env.VISUAL || process.env.EDITOR
  if (editor) return editor
  const named = await run('git', ['var', 'GIT_EDITOR'], { cwd: root })
  if (named.code !== 0) throw new Stop(`git can't name an editor for the spec: ${named.stderr.trim()}. Set core.editor, or give the spec with --spec <file>.`)
  return named.stdout.toString('utf8').trim()
}

function writerTask(spec: string, config: ProofConfig, gaps: string[] = []): string {
  const parts = [
    "Write acceptance criteria and failing tests for the developer's spec below.",
    "Criteria and tests already in the working tree are what was asked for before. The spec may add to them or change them: change an existing criterion and its tests in place, keeping its ID, and remove a criterion and its tests only when the spec drops it.",
    where(config),
    `The developer's spec, exactly as written:\n\n${spec}`,
  ]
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
  /** The developer's repository, whose last commit the view compares with (VIEW-4). */
  root: string
  config: ProofConfig
  start: string
  first: string
  last: string
  gaps: string[]
  lastReport: string | null
}

/** STOP-1: what the developer reads before approving, and how many findings there are. */
async function summarize(input: SummaryInput): Promise<{ text: string; findings: number }> {
  const { repo, config, start, first, last } = input
  const findings: Finding[] = []
  const lines: string[] = ['Criteria and tests for your approval are in the working tree.', '']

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
  const now = 'criteria' in atLast ? atLast.criteria : []
  const removed = 'criteria' in atLast ? old.filter((o) => !now.some((c) => c.id === o.id)) : []
  if (removed.length > 0) lines.push('Criteria removed:', ...removed.map((c) => `  ${c.id}: ${c.title}`), '')

  const lastRun = await testCommit(repo, config, last, 'the working tree')
  const firstRun = first === last ? lastRun : await testCommit(repo, config, first, "the test-writer's first session")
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

  // VIEW-1: what the tests check, read from a copy of the working tree's files. Its flags aren't findings.
  lines.push(...(await viewOf(repo, config, last, 'criteria' in atLast ? atLast.criteria : [], input.root)).trimEnd().split('\n'), '')

  lines.push('To approve, read the criteria and tests, then commit them with:', approveCommand(await hashWithRules(repo.dir, last, start)))
  return { text: lines.join('\n') + '\n', findings: findings.length }
}

/** What the tests check in a snapshot, compared with the last commit of the developer's repository (VIEW-1, VIEW-4). */
async function viewOf(repo: Repo, config: ProofConfig, commit: string, criteria: Criterion[], root: string): Promise<string> {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'proof-first-view-')))
  try {
    await repo.copy(commit, join(work, 'now'))
    const mine = new Repo(root)
    const head = await mine.resolve('HEAD')
    let before: Before = { dir: null, criteria: [] }
    if (head !== null) {
      await mine.copy(head, join(work, 'before'))
      const was = await readCriteria(mine, config, head)
      before = { dir: join(work, 'before'), criteria: 'criteria' in was ? was.criteria : [] }
    }
    return testView(join(work, 'now'), config, criteria, before)
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

/** STOP-1, CLI-3: the command that approves the protected files as they are, and what it needs. */
function approveCommand(hash: string): string {
  return [
    '',
    `git commit -S --trailer "Proof-Approved: ${hash}"`,
    '',
    'The hash covers the protected files exactly as they are in the working tree, so the commit must hold them',
    'all, unchanged. If you change one, run proof-first approve for a new command. --trailer needs git 2.32 or newer.',
  ].join('\n')
}

/** CLI-3: "proof-first approve" prints the command that approves the working tree, and changes nothing. */
export async function approve(argv: string[], io: Io): Promise<number> {
  if (argv.length > 0) {
    io.stderr(`proof-first: approve takes no arguments, not "${argv[0]}".\n`)
    return 2
  }
  let work: string | null = null
  try {
    const root = await repoRoot(io.cwd)
    const committed = (await new Repo(root).resolve('HEAD')) === null ? null : await new Repo(root).file('HEAD', CONFIG_FILE)
    const config = committed === null ? await readSettings(root) : settingsFrom(committed.toString('utf8'))
    work = await mkdtemp(join(tmpdir(), 'proof-first-approve-'))
    const snapshots = await Snapshots.create(work, root)
    io.stdout(`${approveCommand(await protectedHash(snapshots.repo, await snapshots.take(), config)).trimStart()}\n`)
    return 0
  } catch (error) {
    io.stderr(`proof-first: ${error instanceof Stop ? error.message : error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    return 2
  } finally {
    if (work) await rm(work, { recursive: true, force: true })
  }
}

/** REVIEW-1: "proof-first review" prints what the tests check in the working tree, and changes nothing. */
export async function review(argv: string[], io: Io): Promise<number> {
  if (argv.length > 0) {
    io.stderr(`proof-first: review takes no arguments, not "${argv[0]}".\n`)
    return 2
  }
  let work: string | null = null
  try {
    const root = await repoRoot(io.cwd)
    const config = await readSettings(root)
    work = await mkdtemp(join(tmpdir(), 'proof-first-review-'))
    const snapshots = await Snapshots.create(work, root)
    const now = await snapshots.take()
    const criteria = await readCriteria(snapshots.repo, config, now)
    if ('error' in criteria) throw new Stop(`The criteria can't be read: ${criteria.error.message}`)
    io.stdout(await viewOf(snapshots.repo, config, now, criteria.criteria, root))
    return 0
  } catch (error) {
    io.stderr(`proof-first: ${error instanceof Stop ? error.message : error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
    return 2
  } finally {
    if (work) await rm(work, { recursive: true, force: true })
  }
}

async function repoRoot(cwd: string): Promise<string> {
  const result = await run('git', ['rev-parse', '--show-toplevel'], { cwd }).catch(() => null)
  if (result === null || result.code !== 0) throw new Stop(`${cwd} isn't inside a git repository`)
  return realpath(result.stdout.toString('utf8').trim())
}

/** The settings in the working tree at the start, committed or not. */
async function readSettings(root: string): Promise<ProofConfig> {
  let text: string
  try {
    text = await readFile(join(root, CONFIG_FILE), 'utf8')
  } catch {
    throw new Stop(`There's no ${CONFIG_FILE} in this working tree. Run proof-first init first.`)
  }
  return settingsFrom(text)
}

function settingsFrom(text: string): ProofConfig {
  try {
    return parseConfig(text)
  } catch (error) {
    if (error instanceof ConfigError) throw new Stop(`The settings in ${CONFIG_FILE} can't be used: ${error.message}`)
    throw error
  }
}

async function readSpec(file: string, named: string): Promise<string> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    throw new Stop(`Can't read the spec file ${named}`)
  }
  if (text.trim() === '') throw new Stop(`The spec file ${named} is empty. Write what you want built in it.`)
  return text
}

/** The file's path in the working tree, with "/" between folders, or null when it's outside. */
async function inTree(root: string, file: string): Promise<string | null> {
  const path = relative(root, await realpath(file))
  if (path === '' || path.startsWith('..') || isAbsolute(path)) return null
  return path.split(sep).join('/')
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

async function mustRun(cwd: string, args: string[], env?: NodeJS.ProcessEnv, input?: string): Promise<string> {
  const result = await run('git', args, { cwd, ...(env ? { env } : {}), ...(input === undefined ? {} : { input }) })
  if (result.code !== 0) throw new Error(`git ${args.find((a) => /^[a-z-]+$/.test(a) && !a.startsWith('-'))} failed: ${result.stderr.trim()}`)
  return result.stdout.toString('utf8')
}
