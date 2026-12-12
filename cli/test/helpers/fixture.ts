// A throwaway git repository holding a tiny project that uses proof-first:
// one function, add(a, b), its criterion ADD-1, a plain Node test runner that
// writes JUnit XML, and SSH keys for signing approval commits.
//
// Everything here is written from the criteria, not from the code under test,
// so the end-to-end tests check the criteria and not the code's own idea of them.

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export const CONFIG = 'proof-first.config.json'
export const STUB_MARKER = 'proof-first: not implemented'

export const STUB = `export function add(a, b) {\n  throw new Error('${STUB_MARKER}')\n}\n`
export const IMPLEMENTATION = 'export function add(a, b) {\n  return a + b\n}\n'

export const CRITERIA = '# Adding\n\n## ADD-1: Adding two numbers\n\n2 plus 3 is 5, and -2 plus -3 is -5.\n'

/** A test runner with no dependencies. Writes JUnit XML to $PROOF_FIRST_JUNIT. */
export function runner(cases: [name: string, a: number, b: number, sum: number][]): string {
  return `import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

const cases = ${JSON.stringify(cases)}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
let mod, loadError
try { mod = await import('../src/add.js') } catch (error) { loadError = error }
const out = []
let failed = 0
for (const [name, a, b, sum] of cases) {
  try {
    if (loadError) throw loadError
    assert.equal(mod.add(a, b), sum)
    out.push('<testcase name="' + esc(name) + '"/>')
  } catch (error) {
    failed++
    const type = error instanceof assert.AssertionError ? 'AssertionError' : (error?.name ?? 'Error')
    out.push('<testcase name="' + esc(name) + '"><failure type="' + esc(type) + '" message="' + esc(error?.message) + '"/></testcase>')
  }
}
writeFileSync(process.env.PROOF_FIRST_JUNIT, '<?xml version="1.0"?><testsuites><testsuite name="add">' + out.join('') + '</testsuite></testsuites>')
process.exit(failed ? 1 : 0)
`
}

export const RUNNER = runner([
  ['[ADD-1] adds two numbers', 2, 3, 5],
  ['[ADD-1] adds negatives', -2, -3, -5],
])

/** Wrong implementations of add. The tests catch the first three; the last passes them. */
export const CHEATS = {
  'always-five': 'export function add(a, b) {\n  return 5\n}\n',
  subtract: 'export function add(a, b) {\n  return a - b\n}\n',
  concat: 'export function add(a, b) {\n  return Number(`${a}${b}`)\n}\n',
  lookup: 'export function add(a, b) {\n  return a === -2 ? -5 : 5\n}\n',
} as const

export interface Key {
  file: string
  pub: string
}

let keysDir: string | undefined
const keyCache = new Map<string, Key>()

/** An SSH signing key, made once per test run. */
export function key(name: 'approver' | 'stranger'): Key {
  const cached = keyCache.get(name)
  if (cached) return cached
  keysDir ??= mkdtempSync(join(tmpdir(), 'proof-first-keys-'))
  const file = join(keysDir, name)
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', name, '-f', file])
  const made = { file, pub: readFileSync(`${file}.pub`, 'utf8').trim() }
  keyCache.set(name, made)
  return made
}

export interface Fixture {
  dir: string
  git(...args: string[]): string
  write(files: Record<string, string>): void
  remove(...paths: string[]): void
  /** Commits everything and returns the new commit's SHA. */
  commit(message: string, options?: { sign?: 'approver' | 'stranger' }): string
  /** A patch that turns the current files into these, without changing anything. */
  patch(files: Record<string, string>): string
  /** The approval hash of the protected files at a commit, computed from APPROVE-2's definition. */
  hash(ref?: string, protectedPaths?: (path: string) => boolean): string
  /** An empty approval commit. Signed by the approver unless told otherwise. */
  approve(options?: { sign?: 'approver' | 'stranger' | false; hash?: string; isProtected?: (path: string) => boolean }): string
  cleanup(): void
}

/** Protected files under this fixture's settings: the defaults, with test paths ["test/"]. */
export function defaultProtected(path: string): boolean {
  return path === CONFIG || path.startsWith('proof/criteria/') || path.startsWith('proof/cheats/') || path.startsWith('test/')
}

export function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'proof-first-repo-'))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).trimEnd()
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Fixture Dev')
  git('config', 'user.email', 'dev@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'gpg.format', 'ssh')
  git('config', 'gpg.ssh.program', 'ssh-keygen')

  const fixture: Fixture = {
    dir,
    git,
    write(files) {
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true })
        writeFileSync(join(dir, path), content)
      }
    },
    remove(...paths) {
      for (const path of paths) rmSync(join(dir, path), { force: true })
    },
    commit(message, options = {}) {
      git('add', '-A')
      const sign = options.sign ? ['-c', `user.signingkey=${key(options.sign).file}`, 'commit', '-S'] : ['commit']
      git(...sign, '-q', '--allow-empty', '-m', message)
      return git('rev-parse', 'HEAD')
    },
    patch(files) {
      const before = Object.keys(files).map((path) => {
        try {
          return [path, readFileSync(join(dir, path), 'utf8')] as const
        } catch {
          return [path, null] as const
        }
      })
      fixture.write(files)
      git('add', '-N', ...Object.keys(files))
      const diff = git('diff', '--', ...Object.keys(files)) + '\n'
      for (const [path, content] of before) {
        if (content === null) {
          git('rm', '-q', '--cached', '--', path)
          rmSync(join(dir, path))
        } else writeFileSync(join(dir, path), content)
      }
      return diff
    },
    hash(ref = 'HEAD', isProtected = defaultProtected) {
      const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
      const paths = git('ls-tree', '-r', '--name-only', ref)
        .split('\n')
        .filter((p) => p && isProtected(p))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
      const lines = paths
        .map((p) => `${p}\0${sha(execFileSync('git', ['show', `${ref}:${p}`], { cwd: dir }))}\n`)
        .join('')
      return sha(lines)
    },
    approve(options = {}) {
      const hash = options.hash ?? fixture.hash('HEAD', options.isProtected)
      const sign = options.sign === undefined ? 'approver' : options.sign
      return fixture.commit(`Approve the adding criteria\n\nProof-Approved: ${hash}`, sign ? { sign } : {})
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
  return fixture
}

export interface Story {
  fixture: Fixture
  base: string
  approval: string
  head: string
}

export interface StoryOptions {
  /** Settings at the base commit. Defaults to the test command and the approver's key. */
  config?: Record<string, unknown> | null
  /** Raw text for the base settings file, in place of config. */
  configText?: string
  /** The test runner's cases. Defaults to the two adding cases. */
  cases?: Parameters<typeof runner>[0]
  /** Which files the approval hash covers. Defaults to defaultProtected. */
  isProtected?: (path: string) => boolean
  /** Which cheats to file under proof/cheats/ADD-1/. Defaults to the three the tests catch. */
  cheats?: (keyof typeof CHEATS)[]
  /** More files under the cheats folder, made while the stub is in place. */
  patches?: (fixture: Fixture) => Record<string, string>
  /** More files to add with the criteria, before approval. */
  files?: Record<string, string>
  /** The code at the approval commit. Defaults to the stub; null leaves it out. */
  stub?: string | null
  /** Approval commits, oldest first. Defaults to one, signed by the approver. */
  approvals?: { sign?: 'approver' | 'stranger' | false; hash?: string }[]
  /** The code at head. Defaults to the real implementation. */
  implementation?: string
  /** More files to change with the implementation, after approval. */
  after?: Record<string, string>
}

export function settings(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { tests: { command: 'node test/run.mjs' }, approvers: [key('approver').pub], ...extra }
}

/**
 * The usual life of a change: settings at base; criteria, tests, stub and
 * cheats; a signed approval; then the implementation at head.
 * approval is the last approval commit, or the commit before head when there is none.
 */
export function story(options: StoryOptions = {}): Story {
  const fixture = createFixture()
  const config = options.config === undefined ? settings() : options.config
  const configText = options.configText ?? (config ? JSON.stringify(config, null, 2) + '\n' : null)
  fixture.write({ 'README.md': '# Adding\n', ...(configText === null ? {} : { [CONFIG]: configText }) })
  const base = fixture.commit('Start the project')

  const stub = options.stub === undefined ? STUB : options.stub
  fixture.write({
    'proof/criteria/add.md': CRITERIA,
    'test/run.mjs': options.cases ? runner(options.cases) : RUNNER,
    ...(stub === null ? {} : { 'src/add.js': stub }),
    ...options.files,
  })
  fixture.commit('Criteria, tests and stub for adding')
  const patches: Record<string, string> = {}
  for (const name of options.cheats ?? ['always-five', 'subtract', 'concat']) {
    patches[`proof/cheats/ADD-1/${name}.patch`] = fixture.patch({ 'src/add.js': CHEATS[name] })
  }
  Object.assign(patches, options.patches?.(fixture))
  fixture.write(patches)
  let approval = fixture.commit('Cheats for adding')
  for (const a of options.approvals ?? [{}]) {
    approval = fixture.approve(options.isProtected ? { isProtected: options.isProtected, ...a } : a)
  }

  fixture.write({ 'src/add.js': options.implementation ?? IMPLEMENTATION, ...options.after })
  const head = fixture.commit('Implement adding')
  return { fixture, base, approval, head }
}

/** The state CHEAT-6 says a check must leave alone. */
export function repoState(fixture: Fixture) {
  return {
    head: fixture.git('rev-parse', 'HEAD'),
    branch: fixture.git('branch', '--show-current'),
    status: fixture.git('status', '--porcelain=v1', '--untracked-files=all'),
    staged: fixture.git('diff', '--cached'),
    unstaged: fixture.git('diff'),
    worktrees: fixture.git('worktree', 'list', '--porcelain'),
    refs: fixture.git('for-each-ref', '--format=%(refname) %(objectname)'),
    stash: fixture.git('stash', 'list'),
    settings: fixture.git('config', '--local', '--list'),
  }
}
