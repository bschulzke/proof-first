import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve, sep, isAbsolute } from 'node:path'
import { approvalHash, approvalTrailer } from './approval.js'
import { checkCheatLayout, findCheats, isTriable, judgeCheatRun, patchedFiles } from './cheats.js'
import { CONFIG_FILE, ConfigError, isProtected, parseConfig } from './config.js'
import { CriteriaError, parseCriteria } from './criteria.js'
import { GitError, Repo, cleanEnv, run, type TreeEntry } from './git.js'
import { checkGreen } from './green.js'
import { JUnitError, parseJUnit } from './junit.js'
import { checkMutation } from './mutation.js'
import { checkRed } from './red.js'
import { checkTrace } from './trace.js'
import type { Cheat, CheatRun, CheckName, CheckReport, Criterion, Finding, ProofConfig, SourceFile, TestResult } from './types.js'

/** Thrown when the check can't run at all, such as a missing ref or unreadable settings. */
export class CheckError extends Error {
  override name = 'CheckError'
}

export interface CheckOptions {
  /** The repository's root folder. */
  repo: string
  base: string
  /** Defaults to "HEAD". */
  head?: string
}

/** How long one test or mutation command may run before it's stopped. */
const COMMAND_TIMEOUT_MS = 30 * 60 * 1000

/** Runs every check on the change from base to head. Throws CheckError. */
export async function runCheck(options: CheckOptions): Promise<CheckReport> {
  try {
    return await check(options)
  } catch (error) {
    if (error instanceof GitError) throw new CheckError(error.message)
    throw error
  }
}

/** The approval hash of the protected files at a commit. Throws CheckError. */
export async function hashAt(repo: string, ref?: string): Promise<string> {
  return hashWithRules(repo, ref ?? 'HEAD')
}

/**
 * The approval hash of the protected files at a commit, with the settings
 * from rulesRef. The check reads its rules from the base commit, so a change
 * that edits the settings needs the hash under the base's settings.
 */
export async function hashWithRules(repoDir: string, ref: string, rulesRef: string = ref): Promise<string> {
  try {
    const repo = new Repo(repoDir)
    const commit = await mustResolve(repo, ref)
    const rulesCommit = await mustResolve(repo, rulesRef)
    const text = await repo.file(rulesCommit, CONFIG_FILE)
    if (text === null) throw new CheckError(`There's no ${CONFIG_FILE} at ${rulesRef}`)
    const config = readSettings(text, rulesRef)
    return await protectedHash(repo, commit, config)
  } catch (error) {
    if (error instanceof GitError) throw new CheckError(error.message)
    throw error
  }
}

async function check(options: CheckOptions): Promise<CheckReport> {
  const repo = new Repo(options.repo)
  const base = await mustResolve(repo, options.base)
  const head = await mustResolve(repo, options.head ?? 'HEAD')
  const report: CheckReport = { findings: [], skipped: [], notes: [] }
  const config = await loadRules(repo, base, head, report.notes)
  const protect = (path: string) => isProtected(config, path)
  const findings = report.findings
  const skip = (check: CheckName, reason: string) => report.skipped.push({ check, reason })

  const work = await realpath(await mkdtemp(join(tmpdir(), 'proof-first-')))
  let runs = 0
  const runner = (label: string) => new TestRunner(repo, config, join(work, `run-${++runs}`), label)

  try {
    const changed = await changedFiles(repo, base, head)
    const protectedChanged = changed.filter(protect)
    let redResults: TestResult[] | null = null

    if (protectedChanged.length === 0) {
      const reason = 'No protected file changed between base and head'
      skip('approval', reason)
      skip('red', reason)
      skip('cheats', reason)
    } else {
      const approval = await findApproval(repo, base, head)
      if (config.approvers.length === 0) {
        findings.push({
          rule: 'APPROVE-4',
          message: `No approvers are set in ${CONFIG_FILE} at base, so no approval can count. Add the developer's SSH public key to approvers.`,
        })
      }
      if (!approval) {
        findings.push({
          rule: 'APPROVE-4',
          message: `Protected files changed (${list(protectedChanged)}), but there's no approval commit after base. Approve with a commit signed by an approver whose message has a line "Proof-Approved: <hash>"; "proof-first hash" prints the hash.`,
        })
        const reason = 'There is no approval commit, so there is no approved commit to check'
        skip('red', reason)
        skip('cheats', reason)
      } else {
        report.notes.push(`The approval commit is ${approval.sha}.`)
        findings.push(...(await checkApproval(repo, config, base, head, approval, work)))

        const red = await runner('the approved commit').run(approval.sha)
        if ('error' in red) findings.push(red.error)
        else {
          redResults = red.results
          findings.push(...checkRed(red.results, config.red))
        }

        findings.push(...(await checkCheats(repo, config, approval.sha, runner)))
      }
    }

    const headRun = await runner('head').run(head)
    if ('error' in headRun) findings.push(headRun.error)
    else {
      if (redResults) findings.push(...missingFromRed(redResults, headRun.results))
      const criteria = await readCriteria(repo, config, head)
      if ('error' in criteria) findings.push(criteria.error)
      else findings.push(...checkTrace(criteria.criteria, headRun.results))
      findings.push(...checkGreen(headRun.results))
    }

    if (!config.mutation) skip('mutation', "Mutation testing isn't set up in the settings")
    else {
      const mutation = await runMutation(repo, config.mutation, head, changed, join(work, 'mutation'))
      findings.push(...mutation.findings)
      if (mutation.skipped) skip('mutation', 'No file changed between base and head appears in the mutation report')
    }
    return report
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

async function mustResolve(repo: Repo, ref: string): Promise<string> {
  const sha = await repo.resolve(ref)
  if (!sha) throw new CheckError(`Can't find the commit ${ref}`)
  return sha
}

function readSettings(text: Buffer, where: string): ProofConfig {
  try {
    return parseConfig(text.toString('utf8'))
  } catch (error) {
    if (error instanceof ConfigError) throw new CheckError(`The settings in ${CONFIG_FILE} at ${where} can't be used: ${error.message}`)
    throw error
  }
}

/** BASE-1: the settings at base, or at head when base has none. */
async function loadRules(repo: Repo, base: string, head: string, notes: string[]): Promise<ProofConfig> {
  const atBase = await repo.file(base, CONFIG_FILE)
  if (atBase !== null) return readSettings(atBase, `the base commit ${short(base)}`)
  const atHead = await repo.file(head, CONFIG_FILE)
  if (atHead === null) throw new CheckError(`There's no ${CONFIG_FILE} at the base commit or at head`)
  notes.push(`There's no ${CONFIG_FILE} at the base commit, so the settings at head were used. From the next change on, the rules come from the base.`)
  return readSettings(atHead, `head (${short(head)})`)
}

/** Every file changed between base and head, in any commit along the way. */
async function changedFiles(repo: Repo, base: string, head: string): Promise<string[]> {
  const names = new Set<string>()
  const add = (out: string) => {
    for (const name of out.split('\0')) {
      const trimmed = name.replace(/^\n+/, '')
      if (trimmed !== '') names.add(trimmed)
    }
  }
  add(await repo.text(['diff', '--name-only', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', base, head, '--']))
  add(await repo.text(['log', '--format=', '--name-only', '-z', '--no-renames', '--no-merges', `${base}..${head}`, '--']))
  return [...names].sort()
}

interface Approval {
  sha: string
  hash: string
}

/** APPROVE-1: the most recent approval commit after base, up to and including head. */
async function findApproval(repo: Repo, base: string, head: string): Promise<Approval | null> {
  const out = await repo.text(['log', '-z', '--topo-order', '--format=%H%n%B', `${base}..${head}`, '--'])
  for (const record of out.split('\0')) {
    const newline = record.indexOf('\n')
    if (newline < 0) continue
    const sha = record.slice(0, newline).trim()
    const hash = approvalTrailer(record.slice(newline + 1))
    if (hash) return { sha, hash }
  }
  return null
}

async function checkApproval(repo: Repo, config: ProofConfig, base: string, head: string, approval: Approval, work: string): Promise<Finding[]> {
  const findings: Finding[] = []

  const signature = await verifySignature(repo, approval.sha, config.approvers, work)
  if (signature !== null) {
    findings.push({ rule: 'APPROVE-1', message: `The approval commit ${approval.sha} doesn't count: ${signature}` })
  }

  const expected = await protectedHash(repo, approval.sha, config)
  if (approval.hash !== expected) {
    findings.push({
      rule: 'APPROVE-2',
      message: `The approval commit ${approval.sha} says Proof-Approved: ${approval.hash}, but the protected files there hash to ${expected}. Run "proof-first hash --base ${short(base)}" at the commit you approve.`,
    })
  }

  const before = protectedEntries(await repo.tree(approval.sha), config)
  const after = protectedEntries(await repo.tree(head), config)
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const was = before.get(path)
    const now = after.get(path)
    if (was === now) continue
    const what = was === undefined ? 'added' : now === undefined ? 'removed' : 'changed'
    findings.push({ rule: 'APPROVE-3', message: `The protected file ${path} was ${what} after the approval commit ${short(approval.sha)}` })
  }
  return findings
}

function protectedEntries(entries: TreeEntry[], config: ProofConfig): Map<string, string> {
  const map = new Map<string, string>()
  for (const entry of entries) {
    if (entry.type !== 'tree' && isProtected(config, entry.path)) map.set(entry.path, `${entry.mode} ${entry.sha}`)
  }
  return map
}

async function protectedHash(repo: Repo, commit: string, config: ProofConfig): Promise<string> {
  const entries = (await repo.tree(commit)).filter((e) => e.type !== 'tree' && isProtected(config, e.path))
  const blobs = await repo.blobs(entries.filter((e) => e.type === 'blob').map((e) => e.sha))
  const files: SourceFile[] = entries.map((e) => ({ path: e.path, content: e.type === 'blob' ? blobs.get(e.sha)! : e.sha }))
  return approvalHash(files)
}

const KEY_TYPES = new Set([
  'ssh-ed25519',
  'ssh-rsa',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com',
])

/** Null when the commit is signed with an SSH key in approvers; otherwise why not. */
async function verifySignature(repo: Repo, sha: string, approvers: string[], work: string): Promise<string | null> {
  const raw = (await repo.text(['cat-file', 'commit', sha])).split('\n\n')[0] ?? ''
  if (!/^gpgsig /m.test(raw)) return "it isn't signed"
  if (!/^gpgsig -----BEGIN SSH SIGNATURE-----$/m.test(raw)) return "it isn't signed with an SSH key"

  const keys = approvers.flatMap((entry) => {
    const [type, key] = entry.trim().split(/\s+/)
    return type && key && KEY_TYPES.has(type) && /^[A-Za-z0-9+/]+={0,3}$/.test(key) ? [`${type} ${key}`] : []
  })
  if (keys.length === 0) return 'no SSH public key is listed in approvers'

  const signers = join(work, `allowed-signers-${sha}`)
  await writeFile(signers, keys.map((k, i) => `approver-${i + 1} namespaces="git" ${k}\n`).join(''))
  const result = await run(
    'git',
    ['-c', 'gpg.format=ssh', '-c', 'gpg.ssh.program=ssh-keygen', '-c', `gpg.ssh.allowedSignersFile=${signers}`, 'verify-commit', '--raw', sha],
    { cwd: repo.dir },
  )
  if (result.code === 0 && /Good "git" signature/.test(result.stderr)) return null
  const key = /with \S+ key (SHA256:\S+)/.exec(result.stderr)?.[1]
  if (/No principal matched/.test(result.stderr)) return `it's signed with a key that isn't listed in approvers${key ? ` (${key})` : ''}`
  const detail = result.stderr.trim().split('\n').filter((l) => l.trim() !== '').pop()
  return `its signature doesn't verify against the keys in approvers${detail ? ` (${detail})` : ''}`
}

async function readCriteria(repo: Repo, config: ProofConfig, commit: string): Promise<{ criteria: Criterion[] } | { error: Finding }> {
  const entries = (await repo.tree(commit)).filter((e) => e.type === 'blob' && e.path.startsWith(config.criteria) && e.path.endsWith('.md'))
  const blobs = await repo.blobs(entries.map((e) => e.sha))
  try {
    return { criteria: parseCriteria(entries.map((e) => ({ path: e.path, content: blobs.get(e.sha)! }))) }
  } catch (error) {
    if (error instanceof CriteriaError) return { error: { rule: error.rule, message: error.message } }
    throw error
  }
}

async function checkCheats(repo: Repo, config: ProofConfig, approval: string, runner: (label: string) => TestRunner): Promise<Finding[]> {
  const criteria = await readCriteria(repo, config, approval)
  if ('error' in criteria) return [criteria.error]
  const entries = await repo.tree(approval)
  const cheats = findCheats(
    entries.filter((e) => e.type === 'blob').map((e) => e.path),
    config.cheats,
  )
  const findings = checkCheatLayout(criteria.criteria, cheats, config.cheatsPerCriterion)
  const shaOf = new Map(entries.map((e) => [e.path, e.sha]))
  const patches = await repo.blobs(cheats.map((c) => shaOf.get(c.path)!))
  for (const cheat of cheats) {
    if (!isTriable(criteria.criteria, cheat)) continue
    const tried = await runner(`the cheat ${cheat.path}`).tryCheat(approval, cheat, patches.get(shaOf.get(cheat.path)!)!)
    if (tried.error) findings.push(tried.error)
    findings.push(...judgeCheatRun(cheat, tried.run))
  }
  return findings
}

/** RED-1: a test that only shows up at head was never seen failing. */
function missingFromRed(red: TestResult[], head: TestResult[]): Finding[] {
  const before = new Set(red.map((r) => r.name))
  const reported = new Set<string>()
  const findings: Finding[] = []
  for (const result of head) {
    if (before.has(result.name) || reported.has(result.name)) continue
    reported.add(result.name)
    findings.push({ rule: 'RED-1', message: `The test "${result.name}" runs at head but not on the approved commit, so it was never seen failing` })
  }
  return findings
}

type Outcome = { results: TestResult[] } | { error: Finding }

/** Runs the test command on a copy of one commit, outside the repository. */
class TestRunner {
  constructor(
    private readonly repo: Repo,
    private readonly config: ProofConfig,
    private readonly dir: string,
    private readonly label: string,
  ) {}

  private get copy() {
    return join(this.dir, 'repo')
  }

  private async prepare(commit: string) {
    await mkdir(join(this.dir, 'results'), { recursive: true })
    await mkdir(this.copy)
    await this.repo.copy(commit, this.copy)
  }

  async run(commit: string): Promise<Outcome> {
    await this.prepare(commit)
    return this.test()
  }

  private async test(): Promise<Outcome> {
    const results = join(this.dir, 'results', 'junit.xml')
    const ran = await shell(this.config.tests.command, this.copy, cleanEnv({ PROOF_FIRST_JUNIT: results }))
    const where = `The test run on ${this.label}`
    if (ran.timedOut) return { error: { rule: 'JUNIT-2', message: `${where} was stopped after ${COMMAND_TIMEOUT_MS / 60000} minutes${tail(ran.output)}` } }
    let xml: string
    try {
      xml = await readFile(results, 'utf8')
    } catch {
      return { error: { rule: 'JUNIT-2', message: `${where} wrote no results to $PROOF_FIRST_JUNIT (exit code ${ran.code})${tail(ran.output)}` } }
    }
    try {
      return { results: parseJUnit(xml) }
    } catch (error) {
      if (error instanceof JUnitError) return { error: { rule: 'JUNIT-2', message: `${where} wrote results that can't be read: ${error.message}` } }
      throw error
    }
  }

  async tryCheat(commit: string, cheat: Cheat, patch: Buffer): Promise<{ run: CheatRun; error?: Finding }> {
    await this.prepare(commit)
    const file = join(this.dir, 'cheat.patch')
    await writeFile(file, patch)
    // Outside any repository, "git apply" works on plain files, and refuses paths outside the copy.
    const env = cleanEnv({ GIT_CEILING_DIRECTORIES: this.dir })
    const apply = (...args: string[]) => run('git', ['apply', '--whitespace=nowarn', ...args, file], { cwd: this.copy, env })

    if ((await apply('--check')).code !== 0) return { run: { applied: false } }
    const numstat = await apply('--numstat', '-z')
    const paths = new Set([...patchedFiles(patch.toString('utf8')), ...numstatPaths(numstat.stdout.toString('utf8'))])
    const protectedTouched = [...paths].filter((p) => isProtected(this.config, p)).sort()
    if (protectedTouched.length > 0) return { run: { applied: true, protectedTouched, results: [] } }
    if ((await apply()).code !== 0) return { run: { applied: false } }

    const outcome = await this.test()
    if ('error' in outcome) return { run: { applied: true, protectedTouched: [], results: [] }, error: outcome.error }
    return { run: { applied: true, protectedTouched: [], results: outcome.results } }
  }
}

function numstatPaths(out: string): string[] {
  const parts = out.split('\0')
  const paths: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const record = parts[i]!
    if (record === '') continue
    const fields = record.split('\t')
    if (fields.length < 3) continue
    if (fields[2] === '') {
      // A rename: the old and new paths follow as their own records.
      if (parts[i + 1]) paths.push(parts[i + 1]!)
      if (parts[i + 2]) paths.push(parts[i + 2]!)
      i += 2
    } else paths.push(fields.slice(2).join('\t'))
  }
  return paths
}

async function runMutation(repo: Repo, mutation: NonNullable<ProofConfig['mutation']>, head: string, changed: string[], dir: string) {
  const copy = join(dir, 'repo')
  await mkdir(copy, { recursive: true })
  await repo.copy(head, copy)
  const reportPath = resolve(copy, mutation.report)
  const inside = relative(copy, reportPath)
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside) || !reportPath.startsWith(copy + sep)) {
    return { findings: [{ rule: 'MUT-1', message: `The mutation report path ${mutation.report} isn't inside the project` }], skipped: false }
  }
  // Only a report the command writes counts, never one committed to the repository.
  await rm(reportPath, { force: true, recursive: true })
  const ran = await shell(mutation.command, copy, cleanEnv())
  if (ran.timedOut) {
    return { findings: [{ rule: 'MUT-1', message: `Mutation testing was stopped after ${COMMAND_TIMEOUT_MS / 60000} minutes` }], skipped: false }
  }
  let text: string
  try {
    text = await readFile(reportPath, 'utf8')
  } catch {
    return {
      findings: [{ rule: 'MUT-1', message: `The mutation command wrote no report at ${mutation.report} (exit code ${ran.code})${tail(ran.output)}` }],
      skipped: false,
    }
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { findings: [{ rule: 'MUT-1', message: `The mutation report at ${mutation.report} isn't JSON` }], skipped: false }
  }
  return checkMutation(json, changed, mutation.threshold)
}

interface ShellResult {
  code: number | null
  output: string
  timedOut: boolean
}

/** Runs a shell command, keeping the end of its output for messages. */
function shell(command: string, cwd: string, env: NodeJS.ProcessEnv): Promise<ShellResult> {
  return new Promise((done, failed) => {
    const child = spawn(command, { cwd, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
    let output = ''
    const keep = (b: Buffer) => {
      output = (output + b.toString('utf8')).slice(-4000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        if (child.pid !== undefined && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
        else child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
    }, COMMAND_TIMEOUT_MS)
    child.on('error', (error) => {
      clearTimeout(timer)
      failed(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      done({ code, output, timedOut })
    })
  })
}

function tail(output: string): string {
  const lines = output.trimEnd().split('\n').slice(-5).join('\n')
  return lines ? `. Its output ended with:\n${lines}` : ''
}

function short(sha: string): string {
  return sha.slice(0, 12)
}

function list(paths: string[]): string {
  return paths.length <= 5 ? paths.join(', ') : `${paths.slice(0, 5).join(', ')} and ${paths.length - 5} more`
}
