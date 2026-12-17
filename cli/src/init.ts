// "proof-first init": writes the settings file, the CI workflow and the
// agent rules into a project. It reads git but never writes to it.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Io } from './cli.js'
import { CONFIG_FILE } from './config.js'
import { Repo, run } from './git.js'

export const WORKFLOW_FILE = '.github/workflows/proof-first.yml'
export const AGENT_FILE = 'CLAUDE.md'
const RUNNER_FILES = [
  '**/vitest.config.*',
  '**/vitest.workspace.*',
  '**/vite.config.*',
  '**/jest.config.*',
  '**/vitest.setup.*',
  '**/jest.setup.*',
  '**/setupTests.*',
  // StrykerJS's settings decide which files mutation testing changes.
  '**/stryker.config.*',
  '**/stryker.conf.*',
  '**/.stryker.config.*',
  '**/.stryker.conf.*',
]
const OPTIONS = ['test-command', 'approver', 'ref']
/** The proof-first package folder that's running: cli/ in a checkout of bschulzke/proof-first. */
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const START = '<!-- proof-first:start -->'
const END = '<!-- proof-first:end -->'
const RULES = `${START}
## proof-first

This project is built with proof-first. The developer approves plain-language criteria and the tests that prove them, not the code.

- The protected files are listed in \`proof-first.config.json\`. Change one only when your task's role says you may.
- Approval commits, the ones with a \`Proof-Approved:\` line, are the developer's alone. Never write, sign or amend one.
- Never weaken a check to make it pass. If a check looks wrong, stop and say why.
${END}`

const VITEST_COMMAND = 'npm ci && npx vitest run --reporter=junit --outputFile="$PROOF_FIRST_JUNIT"'
/** SET-7: StrykerJS with its Vitest runner, writing its JSON report where that reporter does by default. */
const VITEST_MUTATION = {
  command: 'npm ci && npx --yes -p @stryker-mutator/core@9 -p @stryker-mutator/vitest-runner@9 stryker run --testRunner vitest --reporters json',
  report: 'reports/mutation/mutation.json',
  threshold: 80,
}

/** A refusal: the command exits 2 with this message and writes nothing. */
export class Refused extends Error {}

/**
 * Runs "proof-first init <options>": sets up the git repository at io.cwd to
 * use proof-first. Resolves to the exit code: 0 when it's set up, 2 when it
 * was refused and nothing was written.
 */
export async function init(argv: string[], io: Io): Promise<number> {
  try {
    const options = readOptions(argv)
    const root = await repoRoot(io.cwd)
    const repo = new Repo(root)

    if (existsSync(join(root, CONFIG_FILE))) {
      throw new Refused(`this project already has ${CONFIG_FILE}. To bring it up to this proof-first, run: proof-first update`)
    }
    const ref = await pinnedRef(options.get('ref'))
    for (const path of [CONFIG_FILE, WORKFLOW_FILE, AGENT_FILE]) insideRepo(root, path)

    // Work out every file first, so a refusal leaves the project as it was.
    const warnings: string[] = []
    const files: [path: string, content: string | null][] = []

    const command = testCommand(root, options.get('test-command'))
    const approver = await approverKey(repo, io.cwd, options.get('approver'), warnings)
    const { protectedPaths, exemptPaths, gates, mutation } = defaultSettings(root)
    const settings = { tests: { command }, protectedPaths, exemptPaths, approvers: [approver], gates, mutation }
    files.push([CONFIG_FILE, JSON.stringify(settings, null, 2) + '\n'])

    files.push([WORKFLOW_FILE, existsSync(join(root, WORKFLOW_FILE)) ? null : workflow(ref)])

    const agentPath = join(root, AGENT_FILE)
    files.push([AGENT_FILE, withRules(existsSync(agentPath) ? readFileSync(agentPath, 'utf8') : null)])

    for (const [path, content] of files) {
      const full = join(root, path)
      const before = existsSync(full) ? readFileSync(full, 'utf8') : null
      if (content === null || content === before) {
        io.stdout(`Kept ${path}\n`)
        continue
      }
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, content)
      io.stdout(`${before === null ? 'Wrote' : 'Updated'} ${path}\n`)
    }
    for (const warning of warnings) io.stderr(`Warning: ${warning}\n`)
    return 0
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    io.stderr(`proof-first init: ${error.message}\n`)
    return 2
  }
}

function readOptions(args: string[]): Map<string, string> {
  const options = new Map<string, string>()
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const match = /^--([a-z-]+)(?:=(.*))?$/s.exec(arg)
    if (!match || !OPTIONS.includes(match[1]!)) throw new Refused(`unknown argument "${arg}". init takes --test-command, --approver and --ref`)
    const value = match[2] ?? args[++i]
    if (value === undefined || value.trim() === '') throw new Refused(`--${match[1]} needs a value`)
    options.set(match[1]!, value)
  }
  return options
}

/** CI-1: the commit CI runs, from --ref or the commit of the proof-first that's running. */
export async function pinnedRef(given: string | undefined): Promise<string> {
  const ref = given ?? (await runningCommit())
  if (ref === null) throw new Refused(`--ref is needed: this proof-first isn't running from a git checkout of bschulzke/proof-first or a package packed from one, so there's no commit to pin for CI`)
  if (!/^[0-9a-f]{40}$/.test(ref)) throw new Refused('--ref must be the full 40-character commit SHA of bschulzke/proof-first to run in CI')
  return ref
}

/** The settings init writes for this project besides the test command and the approvers. */
export function defaultSettings(root: string): {
  protectedPaths: string[]
  exemptPaths: string[]
  gates: { name: string; command: string }[]
  mutation: typeof VITEST_MUTATION | null
} {
  return {
    // SET-5: the test runner's settings and setup files decide which tests run.
    protectedPaths: ['.github/', '.claude/', 'CLAUDE.md', 'AGENTS.md', ...RUNNER_FILES],
    // SET-4: paths that aren't app code, so a change touching only these runs no tests.
    exemptPaths: ['docs/', '**/*.md', CONFIG_FILE, WORKFLOW_FILE],
    gates: gates(root),
    mutation: usesVitest(root) && existsSync(join(root, 'package-lock.json')) ? VITEST_MUTATION : null,
  }
}

/**
 * CI-1, PKG-2: the commit checked out in the git repository whose cli folder
 * holds this package, else the commit an installed package was packed from, or null.
 */
async function runningCommit(): Promise<string | null> {
  const repo = new Repo(PACKAGE)
  try {
    const top = (await repo.text(['rev-parse', '--show-toplevel'])).trim()
    if (realpathSync(join(top, 'cli')) === realpathSync(PACKAGE)) return (await repo.text(['rev-parse', 'HEAD'])).trim()
  } catch {
    // Not in a git repository: an installed package.
  }
  const packed = join(PACKAGE, 'dist', 'packed-commit')
  return existsSync(packed) ? readFileSync(packed, 'utf8').trim() : null
}

export async function repoRoot(cwd: string): Promise<string> {
  try {
    return (await new Repo(cwd).text(['rev-parse', '--show-toplevel'])).trim()
  } catch {
    throw new Refused(`${cwd} isn't inside a git repository`)
  }
}

/** Refuses a path whose existing parts are links that lead outside the repository. */
export function insideRepo(root: string, path: string): void {
  const realRoot = realpathSync(root)
  const parts = path.split('/')
  for (let i = 1; i <= parts.length; i++) {
    const part = parts.slice(0, i).join('/')
    const full = join(root, part)
    let isLink: boolean
    try {
      isLink = lstatSync(full).isSymbolicLink()
    } catch {
      return
    }
    if (!isLink) continue
    let target: string
    try {
      target = realpathSync(full)
    } catch {
      throw new Refused(`${part} is a link that leads nowhere`)
    }
    const rel = relative(realRoot, target)
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`)) {
      throw new Refused(`${part} is a link to somewhere outside the repository`)
    }
  }
}

/** SET-6: typecheck, lint and audit for an npm project with a lock file, then secrets for every project. */
function gates(root: string): { name: string; command: string }[] {
  const list: { name: string; command: string }[] = []
  if (existsSync(join(root, 'package-lock.json'))) {
    let pkg: Record<string, unknown> | null = null
    try {
      pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    } catch {}
    const uses = (name: string) =>
      ['dependencies', 'devDependencies'].some((field) => {
        const deps = pkg?.[field]
        return typeof deps === 'object' && deps !== null && Object.hasOwn(deps, name)
      })
    if (uses('typescript') && existsSync(join(root, 'tsconfig.json'))) list.push({ name: 'typecheck', command: 'npm ci && npx tsc --noEmit' })
    if (uses('eslint')) list.push({ name: 'lint', command: 'npm ci && npx eslint .' })
    list.push({ name: 'audit', command: 'npm audit --audit-level=high' })
  }
  list.push({ name: 'secrets', command: 'npx --yes secretlint@14 "**/*"' })
  return list
}

function testCommand(root: string, given: string | undefined): string {
  if (given !== undefined) return given
  const vitest = usesVitest(root)
  if (vitest && existsSync(join(root, 'package-lock.json'))) return VITEST_COMMAND
  if (vitest) throw new Refused('this Vitest project has no package-lock.json for npm ci to install from. Run npm install to create one, or pass --test-command')
  throw new Refused('--test-command is needed: the command that runs the tests and writes JUnit XML to $PROOF_FIRST_JUNIT')
}

/** Whether the root package.json lists vitest in dependencies or devDependencies. */
function usesVitest(root: string): boolean {
  let pkg: Record<string, unknown> | null = null
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  } catch {}
  return ['dependencies', 'devDependencies'].some((field) => {
    const deps = pkg?.[field]
    return typeof deps === 'object' && deps !== null && 'vitest' in deps
  })
}

/** The approver's public key as one line, from --approver or git's SSH signing key. */
async function approverKey(repo: Repo, cwd: string, given: string | undefined, warnings: string[]): Promise<string> {
  if (given !== undefined) {
    const file = resolve(cwd, given)
    const line = await publicKey(readOrNull(file))
    if (line === null) throw new Refused(`${given} isn't an SSH public key`)
    await warnIfOpen(file.endsWith('.pub') ? file.slice(0, -4) : null, warnings)
    return line
  }
  const format = await gitConfig(repo, 'gpg.format')
  const signingKey = await gitConfig(repo, 'user.signingkey')
  if (format !== 'ssh' || signingKey === null) {
    throw new Refused("--approver is needed: give the approver's SSH public key file, or set git's gpg.format to ssh with user.signingkey")
  }
  if (signingKey.startsWith('key::')) {
    const line = await publicKey(signingKey.slice(5))
    if (line === null) throw new Refused("--approver is needed: git's user.signingkey isn't an SSH public key")
    return line
  }
  const file = resolve(cwd, signingKey.startsWith('~/') ? join(homedir(), signingKey.slice(2)) : signingKey)
  let line = await publicKey(readOrNull(file))
  let privateKey = file.endsWith('.pub') ? file.slice(0, -4) : null
  if (line === null) {
    line = await publicKey(readOrNull(`${file}.pub`))
    privateKey = file
  }
  if (line === null) throw new Refused(`--approver is needed: git's user.signingkey ${signingKey} isn't an SSH key with its public key beside it`)
  await warnIfOpen(privateKey, warnings)
  return line
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** The first line of text as type, key data and comment, when ssh-keygen reads it as an SSH public key. */
async function publicKey(text: string | null): Promise<string | null> {
  const first = text?.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '')
  const match = first === undefined ? null : /^(\S+)\s+(\S+)(?:\s+(.*))?$/.exec(first)
  if (!match) return null
  const line = [match[1], match[2], match[3]].filter((p) => p !== undefined && p !== '').join(' ')
  const dir = mkdtempSync(join(tmpdir(), 'proof-first-key-'))
  try {
    writeFileSync(join(dir, 'key.pub'), `${line}\n`)
    const result = await run('ssh-keygen', ['-l', '-f', join(dir, 'key.pub')], { cwd: dir })
    return result.code === 0 ? line : null
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Warns when the private key exists and opens without a passphrase. */
async function warnIfOpen(privateKey: string | null, warnings: string[]): Promise<void> {
  if (privateKey === null || !existsSync(privateKey)) return
  const result = await run('ssh-keygen', ['-y', '-P', '', '-f', privateKey], { cwd: dirname(privateKey) })
  if (result.code === 0) {
    warnings.push(`the approver's private key ${privateKey} opens without a passphrase, so an agent running as you could sign approvals. Add one with: ssh-keygen -p -f ${privateKey}`)
  }
}

async function gitConfig(repo: Repo, name: string): Promise<string | null> {
  try {
    const value = (await repo.text(['config', '--get', name])).trim()
    return value === '' ? null : value
  } catch {
    return null
  }
}

/** CLAUDE.md with the rules block replaced where it stands, or added after the project's own text. */
export function withRules(own: string | null): string {
  if (own === null) return `${RULES}\n`
  const start = own.indexOf(START)
  const end = start < 0 ? -1 : own.indexOf(END, start)
  if (end >= 0) return own.slice(0, start) + RULES + own.slice(end + END.length)
  return `${own}${own.endsWith('\n') ? '\n' : '\n\n'}${RULES}\n`
}

export function workflow(ref: string): string {
  return `name: proof-first

# Runs proof-first's check on every pull request. Its findings fail the job.
on:
  pull_request:

permissions:
  contents: read

jobs:
  check:
    name: proof-first check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          repository: bschulzke/proof-first
          ref: ${ref}
          path: .proof-first
          persist-credentials: false
      - uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: 22
      - name: Build proof-first
        working-directory: .proof-first/cli
        run: npm ci --ignore-scripts && npm run build
      - name: Check
        env:
          PR_BASE: \${{ github.event.pull_request.base.sha }}
          PR_HEAD: \${{ github.event.pull_request.head.sha }}
        run: node .proof-first/cli/dist/bin.js check --base "$PR_BASE" --head "$PR_HEAD"
`
}
