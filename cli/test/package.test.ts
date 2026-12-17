import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { REF, SETTINGS, WORKFLOW, isolateHome, project, pubFile, readWorkflow } from './helpers/init.js'

isolateHome()

/** This repo's cli folder, the package under test. */
const CLI = fileURLToPath(new URL('..', import.meta.url))
const PACK_TIMEOUT = 180_000
const made: string[] = []

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/** The environment for commands run here, without the npm settings of the npm that runs these tests. */
function env(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_/i.test(name)))
}

function run(command: string, args: string[], cwd: string) {
  const ran = spawnSync(command, args, { cwd, env: env(), encoding: 'utf8' })
  return { code: ran.status, stdout: ran.stdout, stderr: ran.stderr, output: `${ran.stdout}\n${ran.stderr}` }
}

/**
 * A checkout: a new git repository holding a copy of this cli folder as it is
 * now, committed. Its dependencies are this folder's, linked in.
 */
function checkout() {
  const dir = temp('proof-first-checkout-')
  const cli = join(dir, 'cli')
  cpSync(CLI, cli, {
    recursive: true,
    filter: (path) => {
      const rel = relative(CLI, path)
      return !/^(node_modules|dist)(\/|$)/.test(rel) && !rel.endsWith('.tgz')
    },
  })
  symlinkSync(join(CLI, 'node_modules'), join(cli, 'node_modules'))
  // The link is a file, which cli's own "node_modules/" ignore doesn't cover.
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n')
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: env() }).trim()
  git('init', '-q', '-b', 'master')
  git('config', 'user.name', 'Checkout Dev')
  git('config', 'user.email', 'dev@example.com')
  git('config', 'commit.gpgsign', 'false')
  git('add', '-A')
  git('commit', '-q', '-m', 'proof-first')
  return { dir, cli, git, head: () => git('rev-parse', 'HEAD') }
}

/** Packs the checkout's cli folder into a new folder. */
function pack(cli: string) {
  const out = temp('proof-first-pack-')
  const ran = run('npm', ['pack', '--pack-destination', out], cli)
  const tarballs = readdirSync(out).filter((name) => name.endsWith('.tgz'))
  return { ...ran, tarballs, out }
}

/** The package's proof-first command, as its package.json names it. */
function binOf(pkgDir: string): string {
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
  const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['proof-first']
  if (typeof bin !== 'string') throw new Error('The package has no proof-first command')
  return join(pkgDir, bin)
}

/** A project with the packed package unpacked into node_modules/proof-first. */
function installed(tarball: string) {
  const p = project()
  const modules = join(p.dir, 'node_modules')
  mkdirSync(modules)
  execFileSync('tar', ['-xzf', tarball, '-C', modules])
  const pkg = join(modules, 'proof-first')
  renameSync(join(modules, 'package'), pkg)
  symlinkSync(join(CLI, 'node_modules'), join(pkg, 'node_modules'))
  writeFileSync(join(p.dir, '.gitignore'), 'node_modules\n')
  const proofFirst = (...args: string[]) => run(process.execPath, [binOf(pkg), ...args], p.dir)
  return { p, pkg, proofFirst }
}

const pinnedRef = (dir: string) => {
  const steps = Object.values(readWorkflow(dir).doc.jobs).flatMap((job) => (job as { steps?: Record<string, any>[] }).steps ?? [])
  const pinned = steps.filter((step) => String(step.uses).startsWith('actions/checkout@') && step.with?.repository === 'bschulzke/proof-first')
  expect(pinned).toHaveLength(1)
  return String(pinned[0]!.with.ref)
}

let packed: { dir: string; cli: string; git: (...args: string[]) => string; head: () => string }
let packedAt = ''
let tarball = ''

beforeAll(() => {
  packed = checkout()
  packedAt = packed.head()
  const ran = pack(packed.cli)
  if (ran.code !== 0 || ran.tarballs.length !== 1) throw new Error(`npm pack failed:\n${ran.output}`)
  tarball = join(ran.out, ran.tarballs[0]!)
}, PACK_TIMEOUT)

afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('the packed package', () => {
  it('[PKG-1] is not marked private and has a 0.x version', () => {
    const { pkg } = installed(tarball)
    const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
    expect(manifest.name).toBe('proof-first')
    expect(manifest.private).not.toBe(true)
    expect(manifest.version).toMatch(/^0\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/)
  })

  it('[PKG-1] holds the role skills, the same as cli/skills', () => {
    const { pkg } = installed(tarball)
    const skills = readdirSync(join(CLI, 'skills'))
    expect(skills.length).toBeGreaterThan(0)
    for (const name of skills) {
      expect(existsSync(join(pkg, 'skills', name)), `skills/${name}`).toBe(true)
      expect(readFileSync(join(pkg, 'skills', name), 'utf8')).toBe(readFileSync(join(CLI, 'skills', name), 'utf8'))
    }
  })

  it('[PKG-1] runs proof-first --help from a project’s node_modules', () => {
    const { proofFirst } = installed(tarball)
    const ran = proofFirst('--help')
    expect(ran.stderr).toBe('')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('proof-first init')
  })

  it('[PKG-2] init without --ref pins the commit the checkout was packed at', () => {
    const { p, proofFirst } = installed(tarball)
    const ran = proofFirst('init', '--test-command', 'node test/run.mjs', '--approver', pubFile())
    expect(ran.stderr).not.toContain('--ref')
    expect(ran.code).toBe(0)
    expect(pinnedRef(p.dir)).toBe(packedAt)
  })

  it('[PKG-2] update without --ref pins the commit the checkout was packed at', () => {
    const { p, proofFirst } = installed(tarball)
    expect(proofFirst('init', '--test-command', 'node test/run.mjs', '--approver', pubFile(), '--ref', REF).code).toBe(0)
    expect(pinnedRef(p.dir)).toBe(REF)
    p.commit('Set up proof-first')
    const ran = proofFirst('update', '--yes')
    expect(ran.stderr).not.toContain('--ref')
    expect(ran.code).toBe(0)
    expect(pinnedRef(p.dir)).toBe(packedAt)
    expect(existsSync(join(p.dir, SETTINGS))).toBe(true)
  })

  it('[PKG-2] run from the checkout after a later commit, pins that later commit', () => {
    appendFileSync(join(packed.cli, 'skills', 'reviewer.md'), '\n')
    packed.git('commit', '-q', '-am', 'A later commit')
    const later = packed.head()
    expect(later).not.toBe(packedAt)
    expect(run('npm', ['run', 'build'], packed.cli).code).toBe(0)

    const p = project()
    const ran = run(process.execPath, [binOf(packed.cli), 'init', '--test-command', 'node test/run.mjs', '--approver', pubFile()], p.dir)
    expect(ran.code).toBe(0)
    expect(pinnedRef(p.dir)).toBe(later)
    expect(existsSync(join(p.dir, WORKFLOW))).toBe(true)
  }, PACK_TIMEOUT)
})

describe('packing a checkout with uncommitted changes', () => {
  it.each([
    ['a changed file', 'src/cli.ts', (cli: string) => appendFileSync(join(cli, 'src', 'cli.ts'), '\n// changed\n')],
    ['a new file', 'src/extra.ts', (cli: string) => writeFileSync(join(cli, 'src', 'extra.ts'), 'export const extra = 1\n')],
  ])('[PKG-3] fails with %s, makes no package and names the file', (_, path, change) => {
    const { cli } = checkout()
    change(cli)
    const ran = pack(cli)
    expect(ran.code).not.toBe(0)
    expect(ran.tarballs).toEqual([])
    expect(ran.output).toContain(path)
  }, PACK_TIMEOUT)
})
