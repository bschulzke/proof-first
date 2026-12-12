// The loop's first slice, driven through runLoop with a fake agent adapter,
// so no model runs. Written from proof/criteria/loop.md.

import { execFileSync } from 'node:child_process'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONFIG, CRITERIA, RUNNER, STUB, key, repoState, runner, settings } from './helpers/fixture.js'
import {
  GAP_1,
  GAP_2,
  SPEC,
  commitsAfter,
  fakeAgent,
  filesAt,
  firstTestWriter,
  fixingTestWriter,
  gapsFound,
  loopProject,
  loopWith,
  nothingFound,
  skill,
  specFile,
  tempDir,
  usualAgent,
  writeIn,
} from './helpers/loop.js'

const BRANCH = 'proof-first/add'

/** The approval hash of a commit, from APPROVE-2's definition, under a protected-file test. */
function approvalHash(fixture: ReturnType<typeof loopProject>, ref: string, isProtected: (p: string) => boolean): string {
  return fixture.hash(ref, isProtected)
}
const defaultProtected = (p: string) => p === CONFIG || p.startsWith('proof/criteria/') || p.startsWith('test/')

describe('the branch', () => {
  it('[LOOP-1] is made from the start commit and named for the spec', async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(p.git('merge-base', BRANCH, start)).toBe(start)
    expect(commitsAfter(p, start, BRANCH).length).toBeGreaterThan(0)
  })

  it('[LOOP-1] takes its name from the spec file without its extension, wherever the spec is', async () => {
    const p = loopProject({ files: { 'specs/add-negatives.md': SPEC } })
    const ran = await loopWith(usualAgent().agent, p.dir, 'specs/add-negatives.md')
    expect(ran.code).toBe(0)
    expect(p.git('branch', '--list', 'proof-first/add-negatives')).toContain('proof-first/add-negatives')
  })

  it.each([
    ['notes/login.txt', 'proof-first/login'],
    ['notes/signup', 'proof-first/signup'],
  ])('[LOOP-1] strips any extension: %s gives %s', async (spec, branch) => {
    const p = loopProject({ files: { [spec]: SPEC } })
    expect((await loopWith(usualAgent().agent, p.dir, spec)).code).toBe(0)
    expect(p.git('branch', '--list', branch)).toContain(branch)
  })

  it('[LOOP-1] works when run from a subfolder, with the spec relative to it', async () => {
    const p = loopProject({ files: { 'src/specs/login.md': SPEC } })
    const ran = await loopWith(usualAgent().agent, join(p.dir, 'src'), 'specs/login.md')
    expect(ran.code).toBe(0)
    expect(p.git('branch', '--list', 'proof-first/login')).toContain('proof-first/login')
  })
})

describe('the developer checkout', () => {
  const withoutRefs = (state: ReturnType<typeof repoState>) => ({ ...state, refs: undefined })
  const refs = (state: ReturnType<typeof repoState>) => state.refs.split('\n').filter(Boolean)

  it('[LOOP-2] is as it was, apart from the new branch', async () => {
    const p = loopProject()
    p.git('branch', 'other')
    p.write({ 'src/other.js': 'export const other = 2\n', 'notes.txt': 'mine\n' })
    p.git('add', 'notes.txt')
    p.write({ 'scratch.txt': 'untracked\n' })
    const before = repoState(p)
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    const after = repoState(p)
    expect(withoutRefs(after)).toEqual(withoutRefs(before))
    const added = refs(after).filter((r) => !refs(before).includes(r))
    expect(added.map((r) => r.split(' ')[0])).toEqual([`refs/heads/${BRANCH}`])
    expect(refs(before).every((r) => refs(after).includes(r))).toBe(true)
  })

  it('[LOOP-2] is as it was when the loop stops on an error', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const before = repoState(p)
    const fake = fakeAgent({ 'test-writer': [firstTestWriter] }) // the cheater writes no report
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(withoutRefs(repoState(p))).toEqual(withoutRefs(before))
    expect(p.git('worktree', 'list', '--porcelain')).toBe(before.worktrees)
  })

  it('[LOOP-2] never shows a session changes that are not committed', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n', 'scratch.txt': 'untracked\n' })
    p.git('add', 'src/other.js')
    p.write({ 'README.md': '# Changed, not staged\n' })
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const first = fake.seen[0]!
    expect(first.session.role).toBe('test-writer')
    expect(first.files['src/other.js']).toBe('export const other = 1\n')
    expect(first.files['README.md']).toBe('# Adding\n')
    expect(first.files['scratch.txt']).toBeUndefined()
  })
})

describe('the role instructions', () => {
  it('[ROLE-1] give each session the skill shipped with proof-first, unchanged', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
    for (const seen of fake.seen) expect(seen.session.skill).toBe(skill(seen.session.role))
  })

  it('[ROLE-1] come from the proof-first package wherever the loop is run from', async () => {
    const p = loopProject({ files: { 'skills/test-writer.md': '# Not the shipped skill\n', 'skills/cheater.md': '# Not the shipped skill\n' } })
    const elsewhere = tempDir('proof-first-cwd-')
    writeIn(elsewhere, { 'skills/test-writer.md': '# Decoy\n', 'skills/cheater.md': '# Decoy\n' })
    const fake = usualAgent()
    const was = process.cwd()
    process.chdir(elsewhere)
    try {
      expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    } finally {
      process.chdir(was)
    }
    expect(fake.seen.length).toBe(3)
    for (const seen of fake.seen) expect(seen.session.skill).toBe(skill(seen.session.role))
  })

  it('[ROLE-1] are never written into the project or the branch', async () => {
    const p = loopProject()
    const before = filesAt(p, 'HEAD')
    expect((await loopWith(usualAgent().agent, p.dir, specFile())).code).toBe(0)
    const firstLines = (['test-writer', 'cheater'] as const).map((r) => skill(r).split('\n')[0]!)
    for (const [path, text] of Object.entries(filesAt(p, BRANCH))) {
      if (before[path] === text) continue
      for (const line of firstLines) expect(text, path).not.toContain(line)
    }
    expect(Object.keys(filesAt(p, BRANCH)).some((path) => /skills?\//.test(path))).toBe(false)
  })
})

describe('the session folders', () => {
  it('[ROLE-2] are outside the developer working tree and gone when the loop ends', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.seen.length).toBe(3)
    for (const seen of fake.seen) {
      const inside = relative(p.dir, seen.session.dir)
      expect(inside === '' || !inside.startsWith('..'), seen.session.dir).toBe(false)
      expect(existsSync(seen.session.dir), seen.session.dir).toBe(false)
      const report = relative(seen.session.dir, seen.session.report)
      expect(report.startsWith('..'), seen.session.report).toBe(true)
    }
  })

  it('[ROLE-2] are gone when the loop stops on an error', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter] })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(2)
    for (const seen of fake.seen) expect(existsSync(seen.session.dir), seen.session.dir).toBe(false)
  })

  it.each(['test-writer', 'cheater'] as const)('[ROLE-2] are gone when the %s session fails', async (role) => {
    const p = loopProject()
    const dirs: string[] = []
    const ran = await loopWith(
      {
        async run(session) {
          dirs.push(session.dir)
          if (session.role === role) throw new Error(`The ${role} session failed`)
          if (session.role === 'test-writer') firstTestWriter(session.dir, session)
        },
      },
      p.dir,
      specFile(),
    )
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(role)
    expect(dirs.length).toBeGreaterThan(0)
    for (const dir of dirs) expect(existsSync(dir), dir).toBe(false)
  })

  it("[ROLE-2] the loop never signs its commits, even when the developer's global git settings sign", async () => {
    const p = loopProject()
    const global = join(tempDir('proof-first-global-'), 'gitconfig')
    writeFileSync(global, `[commit]\n\tgpgsign = true\n[gpg]\n\tformat = ssh\n[user]\n\tsigningkey = ${key('approver').file}\n`)
    const saved = process.env.GIT_CONFIG_GLOBAL
    process.env.GIT_CONFIG_GLOBAL = global
    const start = p.git('rev-parse', 'HEAD')
    try {
      expect((await loopWith(usualAgent().agent, p.dir, specFile())).code).toBe(0)
    } finally {
      if (saved === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = saved
    }
    const commits = commitsAfter(p, start, BRANCH)
    expect(commits.length).toBe(2)
    for (const sha of commits) expect(p.git('cat-file', 'commit', sha)).not.toMatch(/^gpgsig /m)
  })

  it('[ROLE-2] the loop never signs its commits, even when git is set to sign', async () => {
    const p = loopProject()
    p.git('config', 'commit.gpgsign', 'true')
    p.git('config', 'user.signingkey', key('approver').file)
    const start = p.git('rev-parse', 'HEAD')
    expect((await loopWith(usualAgent().agent, p.dir, specFile())).code).toBe(0)
    const commits = commitsAfter(p, start, BRANCH)
    expect(commits.length).toBe(2)
    for (const sha of commits) expect(p.git('cat-file', 'commit', sha)).not.toMatch(/^gpgsig /m)
  })
})

describe('the test-writer', () => {
  it('[TW-1] runs first, on a checkout of the branch, with the spec exactly as written', async () => {
    const p = loopProject()
    const spec = 'Add two numbers.\r\n\r\n  - negatives too: -2 + -3 = -5  \n\n$HOME `x` "quoted"\n'
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile(spec))).code).toBe(0)
    const first = fake.seen[0]!
    expect(first.session.role).toBe('test-writer')
    expect(first.hasGit).toBe(true)
    expect(first.branch).toBe(BRANCH)
    expect(first.session.task).toContain(spec)
  })

  it('[TW-1] is told the criteria folder, the test paths and the stub marker from the start commit settings', async () => {
    const p = loopProject({
      settings: settings({ criteria: 'docs/criteria/', tests: { command: 'node test/run.mjs', paths: ['tests/unit/', 'tests/e2e/'] }, red: { stubMarker: 'STUB: not built' } }),
    })
    p.write({ [CONFIG]: JSON.stringify(settings({ criteria: 'elsewhere/' })) })
    const fake = fakeAgent({ cheater: [nothingFound], 'test-writer': [(dir) => writeIn(dir, { 'docs/criteria/add.md': CRITERIA })] })
    await loopWith(fake.agent, p.dir, specFile())
    const task = fake.seen[0]!.session.task
    expect(task).toContain('docs/criteria/')
    expect(task).toContain('tests/unit/')
    expect(task).toContain('tests/e2e/')
    expect(task).toContain('STUB: not built')
    expect(task).not.toContain('elsewhere/')
  })

  it('[TW-2] everything the session added, changed or removed is committed on the branch', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir) => {
          firstTestWriter(dir, null as never)
          writeIn(dir, { 'src/other.js': 'export const other = 3\n' })
          rmSync(join(dir, 'README.md'))
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const files = filesAt(p, BRANCH)
    expect(files['proof/criteria/add.md']).toBe(CRITERIA)
    expect(files['test/run.mjs']).toBe(RUNNER)
    expect(files['src/add.js']).toBe(STUB)
    expect(files['src/other.js']).toBe('export const other = 3\n')
    expect(files['README.md']).toBeUndefined()
  })

  it('[TW-2] work the session committed itself and work it left uncommitted both end up on the branch', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir) => {
          writeIn(dir, { 'proof/criteria/add.md': CRITERIA })
          execFileSync('git', ['add', '-A'], { cwd: dir })
          execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Criteria'], { cwd: dir })
          writeIn(dir, { 'test/run.mjs': RUNNER, 'src/add.js': STUB })
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const files = filesAt(p, BRANCH)
    expect(files['proof/criteria/add.md']).toBe(CRITERIA)
    expect(files['test/run.mjs']).toBe(RUNNER)
    expect(files['src/add.js']).toBe(STUB)
  })

  it('[TW-2] a session that commits all its work itself is not taken for one that did nothing', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          execFileSync('git', ['add', '-A'], { cwd: dir })
          execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'All of it'], { cwd: dir })
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
    expect(filesAt(p, BRANCH)['proof/criteria/add.md']).toBe(CRITERIA)
  })

  it('[TW-2] a first session that changes nothing stops the loop, naming the test-writer', async () => {
    const p = loopProject()
    const fake = fakeAgent({ cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
    expect(fake.roles()).toEqual(['test-writer'])
  })
})

describe('the cheater', () => {
  it('[CHEATER-1] runs exactly once, right after the first test-writer, however many gaps it finds', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it('[CHEATER-1] runs once when nothing gets through', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter], cheater: [nothingFound, gapsFound] })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
  })

  it("[CHEATER-1] gets exactly the files of the test-writer's commit, with no git history", async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    const first = commitsAfter(p, start, BRANCH)[0]!
    expect(cheater.hasGit).toBe(false)
    expect(cheater.branch === null || cheater.branch === '').toBe(true)
    expect(cheater.files).toEqual(filesAt(p, first))
  })

  it("[CHEATER-1] never sees the spec or the test-writer's report", async () => {
    const p = loopProject()
    const spec = 'Add two numbers. Secret spec marker 7Q2.\n'
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeFileSync(session.report, 'Reasoning marker Z9K: I skipped overflow.\n')
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile(spec))).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    for (const marker of ['7Q2', 'Z9K']) {
      expect(cheater.session.task).not.toContain(marker)
      for (const [path, text] of Object.entries(cheater.files)) expect(text, path).not.toContain(marker)
    }
  })

  it('[CHEATER-1] nothing it writes reaches the branch', async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = fakeAgent({
      'test-writer': [firstTestWriter],
      cheater: [
        (dir, session) => {
          writeIn(dir, { 'src/add.js': 'export function add(a, b) {\n  return 5\n}\n', 'cheat.txt': 'mine\n' })
          writeFileSync(session.report, 'Nothing got through.\n')
        },
      ],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const commits = commitsAfter(p, start, BRANCH)
    expect(commits.length).toBe(1)
    const files = filesAt(p, BRANCH)
    expect(files['src/add.js']).toBe(STUB)
    expect(files['cheat.txt']).toBeUndefined()
  })

  it('[CHEATER-2] every report line starting with "- " is a gap, and other lines are not', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [firstTestWriter, fixingTestWriter],
      cheater: [(_dir, session) => writeFileSync(session.report, `Two cheats got through.\n${GAP_1}\nnot a gap line\n${GAP_2}\n`)],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    const second = fake.seen[2]!.session
    expect(second.role).toBe('test-writer')
    expect(second.task).toContain(GAP_1)
    expect(second.task).toContain(GAP_2)
  })

  it('[CHEATER-2] a gap line counts whatever follows the "- "', async () => {
    const p = loopProject()
    const plain = '- ADD-1 returns 5 whenever the first number is 2.'
    const fake = fakeAgent({
      'test-writer': [firstTestWriter, fixingTestWriter],
      cheater: [(_dir, session) => writeFileSync(session.report, `One cheat got through.\n${plain}\n`)],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
    expect(fake.seen[2]!.session.task).toContain(plain)
  })

  it('[CHEATER-2] a report with no gap lines means nothing got through', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [firstTestWriter, fixingTestWriter],
      cheater: [(_dir, session) => writeFileSync(session.report, 'Nothing got through.\nI tried 3 cheats on ADD-1 - all caught.\n')],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
  })

  it("[CHEATER-2] no report stops the loop naming the cheater, and the branch keeps the test-writer's commit", async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('cheater')
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
    expect(commitsAfter(p, start, BRANCH).length).toBe(1)
    expect(filesAt(p, BRANCH)['proof/criteria/add.md']).toBe(CRITERIA)
  })
})

describe('the gaps going back', () => {
  it('[FIX-1] a second test-writer session works on the branch and its work is a second commit', async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const second = fake.seen[2]!
    expect(second.branch).toBe(BRANCH)
    expect(second.files['proof/criteria/add.md']).toBe(CRITERIA)
    const commits = commitsAfter(p, start, BRANCH)
    expect(commits.length).toBe(2)
    expect(filesAt(p, BRANCH)['proof/criteria/add.md']).toContain('## ADD-2:')
    expect(filesAt(p, commits[0]!)['proof/criteria/add.md']).toBe(CRITERIA)
  })

  it('[FIX-1] there is never a third test-writer session', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter, fixingTestWriter], cheater: [gapsFound, gapsFound] })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it('[FIX-1] a second session that changes nothing still reaches approval', async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [gapsFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
    expect(commitsAfter(p, start, BRANCH).length).toBe(1)
  })
})

describe('the approval stop', () => {
  it('[STOP-1] lists each criterion the branch added, as ID: title', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('ADD-1: Adding two numbers')
    expect(ran.stdout).toContain('ADD-2: Adding a positive and a negative')
  })

  it('[STOP-1] lists a criterion the branch changed, and not one it left alone', async () => {
    const p = loopProject({
      files: {
        'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nKept as is.\n\n## OLD-2: Changing things\n\nBefore.\n',
        'test/old.mjs': '// old tests\n',
      },
    })
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nKept as is.\n\n## OLD-2: Changing things\n\nAfter.\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.stdout).toContain('OLD-2: Changing things')
    expect(ran.stdout).toContain('ADD-1: Adding two numbers')
    expect(ran.stdout).not.toContain('OLD-1: Keeping things')
  })

  it('[STOP-1] shows criteria and tests after the first session and at the end', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.stdout).toMatch(/^Criteria: 1 → 2$/m)
    expect(ran.stdout).toMatch(/^Tests: 2 → 3$/m)
  })

  it('[STOP-1] shows the same counts twice when nothing went back to the test-writer', async () => {
    const p = loopProject()
    const ran = await loopWith(fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.stdout).toMatch(/^Criteria: 1 → 1$/m)
    expect(ran.stdout).toMatch(/^Tests: 2 → 2$/m)
  })

  it("[STOP-1] shows the cheater's gaps and the last test-writer report", async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeFileSync(session.report, 'First report R1X.\n')
        },
        (dir, session) => {
          fixingTestWriter(dir, session)
          writeFileSync(session.report, 'Left open: overflow past MAX_SAFE_INTEGER, R2Y.\n')
        },
      ],
      cheater: [gapsFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.stdout).toContain(GAP_1.slice(2))
    expect(ran.stdout).toContain(GAP_2.slice(2))
    expect(ran.stdout).toContain('Left open: overflow past MAX_SAFE_INTEGER, R2Y.')
  })

  it('[STOP-1] names each file the branch changed outside the criteria and the tests', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'src/types.d.ts': 'export type Add = (a: number, b: number) => number\n', [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/types.d.ts'] }), null, 2) + '\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    for (const path of ['src/add.js', 'src/types.d.ts', CONFIG]) expect(ran.stdout).toContain(path)
  })

  it('[STOP-1] names files the second test-writer session changed outside the criteria and tests', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        firstTestWriter,
        (dir, session) => {
          fixingTestWriter(dir, session)
          writeIn(dir, { 'src/limits.js': "export function limits() {\n  throw new Error('proof-first: not implemented')\n}\n" })
        },
      ],
      cheater: [gapsFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.stdout).toContain('src/limits.js')
    expect(ran.stdout).toContain('src/add.js')
  })

  it('[STOP-1] runs the tests with a results path outside the copy and no file there yet, as check does', async () => {
    const guard = [
      "const p = require('path'), fs = require('fs'), f = process.env.PROOF_FIRST_JUNIT;",
      "const rel = p.relative(fs.realpathSync(process.cwd()), p.resolve(f));",
      "if (!f || fs.existsSync(f) || !(rel.startsWith('..') || p.isAbsolute(rel))) process.exit(0);",
      "require('child_process').execSync('node test/run.mjs', { stdio: 'inherit' });",
    ].join(' ')
    const p = loopProject({ settings: settings({ tests: { command: `node -e "${guard.replace(/"/g, '\\"')}"` } }) })
    const ran = await loopWith(fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.stdout).not.toContain('JUNIT-2')
    expect(ran.code).toBe(0)
    expect(ran.stdout).toMatch(/^Tests: 2 → 2$/m)
  })

  it('[STOP-1] names the branch and gives the approval hash under the start commit settings', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          // At head this would also protect src/add.js, but the start commit's settings judge the approval.
          writeIn(dir, { [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/'] }), null, 2) + '\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.stdout).toContain(BRANCH)
    const hash = approvalHash(p, BRANCH, defaultProtected)
    expect(ran.stdout).toMatch(new RegExp(`^Proof-Approved: ${hash}$`, 'm'))
    expect(ran.stdout).not.toContain(approvalHash(p, BRANCH, (path) => defaultProtected(path) || path.startsWith('src/')))
  })

  it('[STOP-1] reaches approval with exit 0 and makes no approval commit', async () => {
    const p = loopProject()
    const start = p.git('rev-parse', 'HEAD')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    for (const sha of commitsAfter(p, start, BRANCH)) {
      expect(p.git('log', '-1', '--format=%B', sha)).not.toMatch(/Proof-Approved:/)
    }
  })

  it('[STOP-1] a test that passes on the stub is a RED-1 finding, with exit 1', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'src/add.js': 'export function add(a, b) {\n  return a + b\n}\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(1)
    expect(ran.stdout).toContain('RED-1')
    expect(ran.stdout).toContain('[ADD-1] adds two numbers')
  })

  it('[STOP-1] a test that fails for the wrong reason is a RED-2 finding', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [(dir) => writeIn(dir, { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER })], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(1)
    expect(ran.stdout).toContain('RED-2')
  })

  it('[STOP-1] a criterion with no test, and a test with no criterion, are TRACE findings', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir) =>
          writeIn(dir, {
            'proof/criteria/add.md': CRITERIA + '\n## ADD-2: Adding zero\n\n0 plus 4 is 4.\n',
            'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5], ['adds with no tag', 1, 1, 2]]),
            'src/add.js': STUB,
          }),
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(1)
    expect(ran.stdout).toContain('TRACE-1')
    expect(ran.stdout).toContain('ADD-2')
    expect(ran.stdout).toContain('TRACE-2')
    expect(ran.stdout).toContain('adds with no tag')
  })

  it('[STOP-1] tests that write no results are a JUNIT finding', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [(dir) => writeIn(dir, { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': '// writes nothing\n', 'src/add.js': STUB })],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(1)
    expect(ran.stdout).toContain('JUNIT-2')
  })

  it('[STOP-1] judges the last commit, not the first', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir) => writeIn(dir, { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': 'export function add(a, b) {\n  return a + b\n}\n' }),
        (dir) => writeIn(dir, { 'src/add.js': STUB }),
      ],
      cheater: [gapsFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(ran.stdout).not.toContain('RED-1')
  })
})

describe('refusals', () => {
  const branches = (p: ReturnType<typeof loopProject>) => p.git('branch', '--list', 'proof-first/*')

  it('[LOOP-1] is refused naming init when the start commit has no settings file', async () => {
    const p = loopProject({ settings: null })
    p.write({ [CONFIG]: JSON.stringify(settings()) }) // there, but not committed
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('init')
    expect(fake.seen).toEqual([])
    expect(branches(p)).toBe('')
  })

  it('[LOOP-1] refuses a missing spec file, naming it', async () => {
    const p = loopProject()
    const missing = join(p.dir, 'specs', 'nothing-here.md')
    const ran = await loopWith(usualAgent().agent, p.dir, missing)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('nothing-here.md')
    expect(branches(p)).toBe('')
  })

  it('[LOOP-1] refuses a spec that holds only whitespace, naming it', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(' \n\t\n', 'blank.md'))
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('blank.md')
    expect(branches(p)).toBe('')
  })

  it('[LOOP-1] refuses a branch that already exists, naming it, and leaves it alone', async () => {
    const p = loopProject()
    p.git('branch', BRANCH)
    const was = p.git('rev-parse', BRANCH)
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(BRANCH)
    expect(p.git('rev-parse', BRANCH)).toBe(was)
    expect(fake.seen).toEqual([])
  })
})
