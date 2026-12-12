// Read-only access to a repository, and copies of its commits outside it.
// Nothing here writes to the repository: no index, ref, config or worktree changes.

import { spawn } from 'node:child_process'
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

export class GitError extends Error {
  override name = 'GitError'
}

export interface TreeEntry {
  mode: string
  type: 'blob' | 'commit' | 'tree'
  sha: string
  path: string
}

export interface RunResult {
  code: number | null
  stdout: Buffer
  stderr: string
}

/** The environment for git and for commands run on copies: without variables that point git elsewhere. */
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']) delete env[name]
  return { ...env, ...extra }
}

export function run(file: string, args: string[], options: { cwd: string; input?: Buffer | string; env?: NodeJS.ProcessEnv }): Promise<RunResult> {
  return new Promise((done, failed) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env ?? cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    const out: Buffer[] = []
    const err: Buffer[] = []
    child.stdout.on('data', (b: Buffer) => out.push(b))
    child.stderr.on('data', (b: Buffer) => err.push(b))
    child.on('error', failed)
    child.on('close', (code) => done({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') }))
    child.stdin.on('error', () => {})
    child.stdin.end(options.input ?? '')
  })
}

export class Repo {
  constructor(readonly dir: string) {}

  async git(args: string[], input?: Buffer | string): Promise<Buffer> {
    const result = await run('git', args, { cwd: this.dir, ...(input === undefined ? {} : { input }) })
    if (result.code !== 0) throw new GitError(`git ${args[0]} failed: ${result.stderr.trim()}`)
    return result.stdout
  }

  async text(args: string[]): Promise<string> {
    return (await this.git(args)).toString('utf8')
  }

  /** The commit a ref names, or null when there's no such commit. */
  async resolve(ref: string): Promise<string | null> {
    if (ref === '' || ref.startsWith('-')) return null
    const result = await run('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: this.dir })
    if (result.code !== 0) return null
    return result.stdout.toString('utf8').trim()
  }

  /** Every file in a commit. */
  async tree(commit: string): Promise<TreeEntry[]> {
    const out = await this.text(['ls-tree', '-r', '-z', '--full-tree', commit])
    const entries: TreeEntry[] = []
    for (const record of out.split('\0')) {
      if (record === '') continue
      const tab = record.indexOf('\t')
      const [mode, type, sha] = record.slice(0, tab).split(' ')
      entries.push({ mode: mode!, type: type as TreeEntry['type'], sha: sha!, path: record.slice(tab + 1) })
    }
    return entries
  }

  /** The contents of blobs, by SHA. */
  async blobs(shas: string[]): Promise<Map<string, Buffer>> {
    const wanted = [...new Set(shas)]
    const found = new Map<string, Buffer>()
    if (wanted.length === 0) return found
    const out = await this.git(['cat-file', '--batch'], wanted.join('\n') + '\n')
    let at = 0
    for (const sha of wanted) {
      const newline = out.indexOf(0x0a, at)
      const header = out.subarray(at, newline).toString('utf8').split(' ')
      if (header[1] === 'missing' || header.length < 3) throw new GitError(`git can't find the object ${sha}`)
      const size = Number(header[2])
      found.set(sha, out.subarray(newline + 1, newline + 1 + size))
      at = newline + 1 + size + 1
    }
    return found
  }

  /** One file's contents at a commit, or null when the commit doesn't have it. */
  async file(commit: string, path: string): Promise<Buffer | null> {
    const out = await this.text(['--literal-pathspecs', 'ls-tree', '-z', '--full-tree', commit, '--', path])
    const record = out.split('\0').find((r) => r.endsWith(`\t${path}`))
    if (!record) return null
    const [, type, sha] = record.slice(0, record.indexOf('\t')).split(' ')
    if (type !== 'blob') return null
    return (await this.blobs([sha!])).get(sha!) ?? null
  }

  /** Writes exactly the files of a commit into an empty folder. */
  async copy(commit: string, into: string): Promise<void> {
    const entries = await this.tree(commit)
    const root = resolve(into)
    const safe = (path: string) => {
      const parts = path.split('/')
      const target = resolve(root, path)
      if (parts.some((p) => p === '' || p === '.' || p === '..' || p.toLowerCase() === '.git') || !target.startsWith(root + sep)) {
        throw new GitError(`The commit ${commit} holds a path that can't be copied safely: ${path}`)
      }
      return target
    }
    const blobs = entries.filter((e) => e.type === 'blob')
    const contents = await this.blobs(blobs.map((e) => e.sha))
    // Links are made last, so no file is ever written through one.
    for (const entry of blobs.filter((e) => e.mode !== '120000')) {
      const target = safe(entry.path)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, contents.get(entry.sha)!)
      if (entry.mode === '100755') await chmod(target, 0o755)
    }
    for (const entry of entries.filter((e) => e.type === 'commit')) {
      await mkdir(safe(entry.path), { recursive: true })
    }
    for (const entry of blobs.filter((e) => e.mode === '120000')) {
      const target = safe(entry.path)
      await mkdir(dirname(target), { recursive: true })
      await symlink(contents.get(entry.sha)!.toString('utf8'), target)
    }
  }
}

