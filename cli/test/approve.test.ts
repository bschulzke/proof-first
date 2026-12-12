// "proof-first approve": the command that approves the working tree.
// Written from CLI-3 in proof/criteria/check.md.

import { describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { CONFIG, CRITERIA, RUNNER, STUB, defaultProtected, settings } from './helpers/fixture.js'
import { commitWorkingTree, filesIn, loopProject, tempDir } from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

async function cli(cwd: string, ...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, { cwd, stdout: (t) => out.push(t), stderr: (t) => err.push(t) })
  return { code, stdout: out.join(''), stderr: err.join('') }
}

/** The command, with this hash, on a line of its own. */
const approveLine = (hash: string) => new RegExp(`^git commit -S --trailer "Proof-Approved: ${hash}"$`, 'm')

/** Everything git keeps apart from the working tree's files. */
function gitState(p: Project) {
  return {
    head: p.git('rev-parse', 'HEAD'),
    index: p.git('ls-files', '--stage'),
    refs: p.git('for-each-ref', '--format=%(refname) %(objectname)'),
    stash: p.git('stash', 'list'),
    settings: p.git('config', '--local', '--list'),
  }
}

/** A project with new criteria and tests in the working tree, not committed. */
function withNewWork(options: Parameters<typeof loopProject>[0] = {}): Project {
  const p = loopProject(options)
  p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })
  return p
}

describe('proof-first approve', () => {
  it('[CLI-3] prints the command with the hash a commit of the working tree has', async () => {
    const p = withNewWork()
    const ran = await cli(p.dir, 'approve')
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
  })

  it("[CLI-3] counts a protected file deleted in the working tree as gone", async () => {
    const p = loopProject({ files: { 'test/old.mjs': '// old\n' } })
    p.remove('test/old.mjs')
    const ran = await cli(p.dir, 'approve')
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
  })

  it('[CLI-3] prints the same note as the loop', async () => {
    const p = withNewWork()
    const ran = await cli(p.dir, 'approve')
    const after = ran.stdout.slice(ran.stdout.search(/^git commit -S --trailer/m))
    expect(after).toMatch(/protected files/i)
    expect(after).toContain('2.32')
  })

  it('[CLI-3] judges by the settings committed at HEAD, not ones changed in the working tree', async () => {
    const p = withNewWork()
    p.write({ [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/'] }), null, 2) + '\n' })
    const ran = await cli(p.dir, 'approve')
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
    expect(ran.stdout).not.toContain(p.hash('HEAD', (path) => defaultProtected(path) || path.startsWith('src/')))
  })

  it("[CLI-3] uses the working tree's settings when HEAD has none", async () => {
    const p = loopProject({ settings: null })
    p.write({ [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/'] }), null, 2) + '\n', 'src/add.js': STUB, 'test/run.mjs': RUNNER })
    const ran = await cli(p.dir, 'approve')
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', (path) => defaultProtected(path) || path.startsWith('src/'))))
  })

  it('[CLI-3] changes nothing in the working tree or in git', async () => {
    const p = withNewWork()
    p.git('add', 'test/run.mjs')
    const files = filesIn(p.dir)
    const state = gitState(p)
    expect((await cli(p.dir, 'approve')).code).toBe(0)
    expect(filesIn(p.dir)).toEqual(files)
    expect(gitState(p)).toEqual(state)
  })

  it('[CLI-3] works from a subfolder', async () => {
    const p = withNewWork()
    const ran = await cli(`${p.dir}/src`, 'approve')
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
  })

  it('[CLI-3] is refused outside a git repository', async () => {
    const ran = await cli(tempDir('proof-first-no-repo-'), 'approve')
    expect(ran.code).toBe(2)
    expect(ran.stdout).not.toContain('git commit')
  })

  it('[CLI-3] is refused with no settings at HEAD or in the working tree', async () => {
    const p = loopProject({ settings: null })
    const ran = await cli(p.dir, 'approve')
    expect(ran.code).toBe(2)
    expect(ran.stdout).not.toContain('git commit')
  })

  it.each([['--base', 'HEAD'], ['now']])('[CLI-3] refuses an argument, naming it: %s', async (...args) => {
    const p = withNewWork()
    const ran = await cli(p.dir, 'approve', ...args)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(args[0])
    expect(ran.stdout).not.toContain('git commit')
  })

  it('[CLI-3] is listed in the help', async () => {
    const ran = await cli(tempDir(), '--help')
    expect(ran.stdout).toContain('proof-first approve')
  })
})
