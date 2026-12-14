// The loop's first slice, driven through runLoop with a fake agent adapter,
// so no model runs. The loop works in the developer's working tree.
// Written from proof/criteria/loop.md.

import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AgentAdapter } from '../src/types.js'
import { CONFIG, CRITERIA, RUNNER, STUB, runner, settings } from './helpers/fixture.js'
import {
  GAP_1,
  GAP_2,
  type Play,
  commitWorkingTree,
  fakeAgent,
  fakeTerminal,
  filesIn,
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

type Project = ReturnType<typeof loopProject>

/** Everything git keeps apart from the working tree's files. */
function gitState(p: Project) {
  return {
    head: p.git('rev-parse', 'HEAD'),
    branch: p.git('branch', '--show-current'),
    index: p.git('ls-files', '--stage'),
    refs: p.git('for-each-ref', '--format=%(refname) %(objectname)'),
    stash: p.git('stash', 'list'),
    worktrees: p.git('worktree', 'list', '--porcelain'),
    settings: p.git('config', '--local', '--list'),
  }
}

/** A folder's real path, or the path itself when the folder is gone. */
const real = (dir: string) => (existsSync(dir) ? realpathSync(dir) : dir)

/** The command the loop prints for approval, with this hash, on a line of its own. */
const approveLine = (hash: string) => new RegExp(`^git commit -S --trailer "Proof-Approved: ${hash}"$`, 'm')

/** Protected files under the default settings, from APPROVE-2's definition. */
const defaultProtected = (path: string) => path === CONFIG || path.startsWith('proof/criteria/') || path.startsWith('test/')

describe('the working tree', () => {
  it("[TW-2] gets the test-writer's work, not committed or staged", async () => {
    const p = loopProject()
    const head = p.git('rev-parse', 'HEAD')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    const files = filesIn(p.dir)
    expect(files['proof/criteria/add.md']).toContain('## ADD-2:')
    expect(files['src/add.js']).toBe(STUB)
    expect(p.git('rev-parse', 'HEAD')).toBe(head)
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toContain('src/add.js')
  })

  it('[TW-2] keeps what a session added, changed and removed', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'src/other.js': 'export const other = 3\n' })
          rmSync(join(dir, 'README.md'))
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const files = filesIn(p.dir)
    expect(files['proof/criteria/add.md']).toBe(CRITERIA)
    expect(files['test/run.mjs']).toBe(RUNNER)
    expect(files['src/other.js']).toBe('export const other = 3\n')
    expect(files['README.md']).toBeUndefined()
  })

  it('[TW-2] a first session that changes nothing stops the loop, naming the test-writer', async () => {
    const p = loopProject()
    const fake = fakeAgent({ cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
    expect(fake.roles()).toEqual(['test-writer'])
  })

  it("[TW-2] a first session that changes nothing has its report and last message in the stop", async () => {
    const p = loopProject()
    const agent: AgentAdapter = {
      async run(session) {
        writeFileSync(session.report, 'Report says C6V.\n')
        return { message: 'Last message says D7W.', refused: [] }
      },
    }
    const ran = await loopWith(agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('Report says C6V.')
    expect(ran.stderr).toContain('Last message says D7W.')
  })

  it('[TW-2] a first session that changes nothing and says nothing is stopped saying so', async () => {
    const p = loopProject()
    const ran = await loopWith(fakeAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/nothing to say why/)
  })

  it('[TW-2] with changes there at the start, a first session that changes nothing more still stops the loop', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const fake = fakeAgent({ cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('test-writer')
    expect(fake.roles()).toEqual(['test-writer'])
  })
})

describe('git', () => {
  it('[LOOP-2] is as it was after the loop reaches approval', async () => {
    const p = loopProject()
    p.git('branch', 'other')
    p.git('tag', 'v1')
    const before = gitState(p)
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(gitState(p)).toEqual(before)
  })

  it('[LOOP-2] is as it was when the loop stops on an error', async () => {
    const p = loopProject()
    const before = gitState(p)
    const fake = fakeAgent({ 'test-writer': [firstTestWriter] }) // the cheater writes no report
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(gitState(p)).toEqual(before)
  })

  it("[LOOP-2] keeps the developer's own changes, staged and not, beside the test-writer's work", async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n', 'notes.txt': 'staged note\n' })
    p.git('add', 'notes.txt')
    p.write({ 'README.md': '# Changed, not staged\n', 'scratch.txt': 'untracked\n' })
    const before = gitState(p)
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(gitState(p)).toEqual(before)
    const files = filesIn(p.dir)
    expect(files['src/other.js']).toBe('export const other = 2\n')
    expect(files['notes.txt']).toBe('staged note\n')
    expect(files['README.md']).toBe('# Changed, not staged\n')
    expect(files['scratch.txt']).toBe('untracked\n')
    expect(files['proof/criteria/add.md']).toContain('## ADD-1:')
  })

  it('[LOOP-2] makes no branch', async () => {
    const p = loopProject()
    const before = p.git('for-each-ref', '--format=%(refname)')
    expect((await loopWith(usualAgent().agent, p.dir, specFile())).code).toBe(0)
    expect(p.git('for-each-ref', '--format=%(refname)')).toBe(before)
  })
})

describe('a working tree with changes', () => {
  it('[TREE-1] a clean working tree asks nothing', async () => {
    const p = loopProject()
    const t = fakeTerminal('n')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(), t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
  })

  it.each([
    ['a changed file', (p: Project) => p.write({ 'src/other.js': 'export const other = 2\n' }), 'src/other.js'],
    [
      'a staged file',
      (p: Project) => {
        p.write({ 'src/staged.js': 'export const staged = 1\n' })
        p.git('add', 'src/staged.js')
      },
      'src/staged.js',
    ],
    ['a deleted file', (p: Project) => p.remove('README.md'), 'README.md'],
    ['a new file', (p: Project) => p.write({ 'scratch-N4.txt': 'mine\n' }), 'scratch-N4.txt'],
  ])('[TREE-1] %s is named, and the loop asks before going on', async (_what, change, named) => {
    const p = loopProject()
    change(p)
    const fake = usualAgent()
    const t = fakeTerminal('y')
    const ran = await loopWith(fake.agent, p.dir, specFile(), t.terminal)
    expect(t.asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
    expect(ran.stderr + t.asked.join('\n')).toContain(named)
    expect(ran.code).toBe(0)
    expect(fake.roles()[0]).toBe('test-writer')
  })

  it('[TREE-1] offers Go on and Cancel, with Cancel highlighted at first', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const t = fakeTerminal('Go on')
    await loopWith(usualAgent().agent, p.dir, specFile(), t.terminal)
    expect(t.menus).toMatchObject([{ question: expect.stringContaining('Go on?'), choices: ['Go on', 'Cancel'], initial: 1 }, { question: 'What next?' }])
  })

  it('[TREE-1] picking Go on goes on', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('Go on').terminal)
    expect(ran.code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it.each([
    ['picking Cancel', 'Cancel'],
    ['Enter on the first highlight', ''],
    ['cancelling the menu or input ending', null],
  ])('[TREE-1] %s cancels the loop and changes nothing', async (_what, answer) => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const before = filesIn(p.dir)
    const state = gitState(p)
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal(answer).terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/cancel/i)
    expect(fake.seen).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
    expect(gitState(p)).toEqual(state)
  })

  it('[TREE-1] without a terminal is refused, saying the working tree has changes not committed', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const before = filesIn(p.dir)
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toMatch(/commit/i)
    expect(fake.seen).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[TREE-1] files git ignores are not changes', async () => {
    const p = loopProject({ files: { '.gitignore': 'secret.env\n' } })
    p.write({ 'secret.env': 'TOKEN=synthetic\n' })
    const t = fakeTerminal('n')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(), t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
  })

  it('[TREE-1] the spec file in the working tree is not a change', async () => {
    const p = loopProject()
    p.write({ 'specs/add.md': 'Add two numbers.\n' })
    const t = fakeTerminal('n')
    const ran = await loopWith(usualAgent().agent, p.dir, join(p.dir, 'specs/add.md'), t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
  })

  it('[TREE-1] the spec file is not a change but another new file beside it is', async () => {
    const p = loopProject()
    p.write({ 'specs/add.md': 'Add two numbers.\n', 'specs/later.md': 'Not yet.\n' })
    const t = fakeTerminal('y')
    const ran = await loopWith(usualAgent().agent, p.dir, 'specs/add.md', t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
    const shown = ran.stderr + t.asked.join('\n')
    expect(shown).toContain('specs/later.md')
    expect(shown).not.toContain('specs/add.md')
  })

  it.each([
    ['a missing settings file', { settings: null }, (_p: Project) => specFile(), 'init'],
    ['a missing spec file', {}, (p: Project) => join(p.dir, 'nothing-here.md'), 'nothing-here.md'],
  ] as const)('[TREE-1][LOOP-1] asks nothing when refused for %s', async (_what, options, spec, named) => {
    const p = loopProject(options)
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const t = fakeTerminal('y')
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, spec(p), t.terminal)
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain(named)
    expect(t.asked).toEqual([])
    expect(fake.seen).toEqual([])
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

  it('[ROLE-1] are never written into the working tree', async () => {
    const p = loopProject()
    const before = filesIn(p.dir)
    expect((await loopWith(usualAgent().agent, p.dir, specFile())).code).toBe(0)
    const firstLines = (['test-writer', 'cheater'] as const).map((r) => skill(r).split('\n')[0]!)
    for (const [path, text] of Object.entries(filesIn(p.dir))) {
      if (before[path] === text) continue
      for (const line of firstLines) expect(text, path).not.toContain(line)
    }
  })
})

describe('the session folders', () => {
  it('[ROLE-2] every test-writer session works at the top of the working tree, even when the loop runs from a subfolder', async () => {
    const p = loopProject({ files: { 'src/specs/login.md': 'Log in.\n' } })
    const fake = usualAgent()
    expect((await loopWith(fake.agent, join(p.dir, 'src'), 'specs/login.md')).code).toBe(0)
    const writers = fake.seen.filter((s) => s.session.role === 'test-writer')
    expect(writers).toHaveLength(2)
    for (const w of writers) expect(real(w.session.dir)).toBe(real(p.dir))
  })

  it('[ROLE-2] the cheater works outside the working tree, in a folder gone when the loop ends', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(relative(p.dir, cheater.session.dir).startsWith('..')).toBe(true)
    expect(existsSync(cheater.session.dir)).toBe(false)
  })

  it('[ROLE-2] reports are outside the working tree and the session folder', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    for (const seen of fake.seen) {
      expect(relative(p.dir, seen.session.report).startsWith('..'), seen.session.report).toBe(true)
      expect(relative(seen.session.dir, seen.session.report).startsWith('..'), seen.session.report).toBe(true)
    }
  })

  it('[ROLE-2] the cheater folder is gone when the cheater session fails', async () => {
    const p = loopProject()
    const dirs: string[] = []
    const ran = await loopWith(
      {
        async run(session) {
          if (session.role === 'cheater') {
            dirs.push(session.dir)
            throw new Error('The cheater session failed')
          }
          firstTestWriter(session.dir, session)
        },
      },
      p.dir,
      specFile(),
    )
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('cheater')
    expect(dirs).toHaveLength(1)
    expect(existsSync(dirs[0]!)).toBe(false)
  })

  it('[ROLE-2] the cheater folder is gone when the cheater writes no report', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter] })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(2)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(existsSync(cheater.session.dir)).toBe(false)
  })
})

describe('the test-writer', () => {
  it('[TW-1] runs first, with the spec exactly as written', async () => {
    const p = loopProject()
    const spec = 'Add two numbers.\r\n\r\n  - negatives too: -2 + -3 = -5  \n\n$HOME `x` "quoted"\n'
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile(spec))).code).toBe(0)
    const first = fake.seen[0]!
    expect(first.session.role).toBe('test-writer')
    expect(first.session.task).toContain(spec)
  })

  it('[TW-1] is told that existing criteria are earlier asks the spec may change, keeping IDs, and removed only when dropped', async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const task = fake.seen[0]!.session.task
    expect(task).toMatch(/already in the working tree/)
    expect(task).toMatch(/keeping its ID/)
    expect(task).toMatch(/remove a criterion[^.]*only when the spec drops it/)
  })

  it("[TW-1] the test-writer's skill says the same about existing criteria", () => {
    const text = skill('test-writer')
    expect(text).toMatch(/already in the working tree/)
    expect(text).toMatch(/keeping its ID/)
    expect(text).toMatch(/only when the spec drops it/)
  })

  it('[TW-1] is told the criteria folder, the test paths and the stub marker from the settings at the start, committed or not', async () => {
    const p = loopProject()
    p.write({
      [CONFIG]: JSON.stringify(
        settings({ criteria: 'docs/criteria/', tests: { command: 'node test/run.mjs', paths: ['tests/unit/', 'tests/e2e/'] }, red: { stubMarker: 'STUB: not built' } }),
      ),
    })
    const fake = fakeAgent({ cheater: [nothingFound], 'test-writer': [(dir) => writeIn(dir, { 'docs/criteria/add.md': CRITERIA })] })
    await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    const task = fake.seen[0]!.session.task
    expect(task).toContain('docs/criteria/')
    expect(task).toContain('tests/unit/')
    expect(task).toContain('tests/e2e/')
    expect(task).toContain('STUB: not built')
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

  it('[CHEATER-1] gets exactly the working tree files the first test-writer left, with no git history', async () => {
    const p = loopProject()
    let afterFirst: Record<string, string> = {}
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          afterFirst = filesIn(dir)
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(cheater.hasGit).toBe(false)
    expect(cheater.branch === null || cheater.branch === '').toBe(true)
    expect(cheater.files).toEqual(afterFirst)
  })

  it("[CHEATER-1] gets the developer's uncommitted files too, but not ones git ignores", async () => {
    const p = loopProject({ files: { '.gitignore': 'secret.env\n' } })
    p.write({ 'src/other.js': 'export const other = 2\n', 'scratch.txt': 'untracked\n', 'secret.env': 'TOKEN=synthetic\n' })
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] })
    expect((await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(cheater.files['src/other.js']).toBe('export const other = 2\n')
    expect(cheater.files['scratch.txt']).toBe('untracked\n')
    expect(cheater.files['secret.env']).toBeUndefined()
  })

  it("[CHEATER-1] never sees the spec, the spec file in the tree or the test-writer's report", async () => {
    const p = loopProject()
    p.write({ 'specs/add.md': 'Add two numbers. Secret spec marker 7Q2.\n' })
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeFileSync(session.report, 'Reasoning marker Z9K: I skipped overflow.\n')
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, 'specs/add.md')).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(cheater.files['specs/add.md']).toBeUndefined()
    for (const marker of ['7Q2', 'Z9K']) {
      expect(cheater.session.task).not.toContain(marker)
      for (const [path, text] of Object.entries(cheater.files)) expect(text, path).not.toContain(marker)
    }
  })

  it('[CHEATER-1] nothing it writes reaches the working tree', async () => {
    const p = loopProject()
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
    const files = filesIn(p.dir)
    expect(files['src/add.js']).toBe(STUB)
    expect(files['cheat.txt']).toBeUndefined()
  })

  it('[CHEATER-2] every report line starting with "- " is a gap, and other lines are not', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [firstTestWriter, fixingTestWriter],
      cheater: [(_dir, session) => writeFileSync(session.report, `Two cheats got through.\n${GAP_1}\nnot a gap line\n${GAP_2}\n`)],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const second = fake.seen[2]!.session
    expect(second.role).toBe('test-writer')
    expect(second.task).toContain(GAP_1)
    expect(second.task).toContain(GAP_2)
    expect(second.task).not.toContain('not a gap line')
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

  it("[CHEATER-2] no report stops the loop naming the cheater, and the working tree keeps the test-writer's work", async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('cheater')
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
    expect(filesIn(p.dir)['proof/criteria/add.md']).toBe(CRITERIA)
  })

  it('[CHEATER-2] no report stops the loop with the last message and refused tool uses', async () => {
    const p = loopProject()
    const agent: AgentAdapter = {
      async run(session) {
        if (session.role === 'test-writer') return firstTestWriter(session.dir, session)
        return { message: 'Cheater says F9L.', refused: ['Write /scratch/G1K.md'] }
      },
    }
    const ran = await loopWith(agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('Cheater says F9L.')
    expect(ran.stderr).toContain('Write /scratch/G1K.md')
  })
})

describe('the gaps going back', () => {
  it("[FIX-1] a second test-writer session works on the first one's work, in the working tree", async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const second = fake.seen[2]!
    expect(real(second.session.dir)).toBe(real(p.dir))
    expect(second.files['proof/criteria/add.md']).toBe(CRITERIA)
    expect(filesIn(p.dir)['proof/criteria/add.md']).toContain('## ADD-2:')
  })

  it('[FIX-1] there is never a third test-writer session', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter, fixingTestWriter], cheater: [gapsFound, gapsFound] })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it('[FIX-1] a second session that changes nothing still reaches approval', async () => {
    const p = loopProject()
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [gapsFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })
})

describe('the approval stop', () => {
  it('[STOP-1] lists each criterion added, as ID: title', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('ADD-1: Adding two numbers')
    expect(ran.stdout).toContain('ADD-2: Adding a positive and a negative')
  })

  it('[STOP-1] lists a criterion changed since the start, and not one left alone', async () => {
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

  it('[STOP-1] lists each criterion removed since the start under Criteria removed', async () => {
    const p = loopProject({
      files: {
        'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nKept as is.\n\n## OLD-2: Dropping things\n\nGoing away.\n',
        'test/old.mjs': '// old tests\n',
      },
    })
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nKept as is.\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    const at = ran.stdout.indexOf('Criteria removed:')
    expect(at).toBeGreaterThan(-1)
    const section = ran.stdout.slice(at).split('\n\n')[0]!
    expect(section).toContain('OLD-2: Dropping things')
    expect(section).not.toContain('OLD-1')
    expect(section).not.toContain('ADD-1')
  })

  it('[STOP-1] has no Criteria removed heading when none were removed', async () => {
    const p = loopProject({ files: { 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nKept as is.\n' } })
    const ran = await loopWith(usualAgent().agent, p.dir, specFile())
    expect(ran.stdout).toContain('Criteria added or changed:')
    expect(ran.stdout).not.toContain('Criteria removed')
  })

  it("[STOP-1] doesn't list a criterion the developer changed before the start and no session touched", async () => {
    const p = loopProject({ files: { 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nBefore.\n' } })
    p.write({ 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nChanged by the developer.\n' })
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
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

  it('[STOP-1] names each file changed since the start outside the criteria and the tests', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, {
            'src/types.d.ts': 'export type Add = (a: number, b: number) => number\n',
            [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/types.d.ts'] }), null, 2) + '\n',
          })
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

  it("[STOP-1] doesn't name a file the developer changed before the start", async () => {
    const p = loopProject()
    p.write({ 'src/mine-H3.js': 'export const mine = 1\n' })
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('src/add.js')
    expect(ran.stdout).not.toContain('src/mine-H3.js')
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

  it('[STOP-1] runs the tests on a copy, leaving nothing behind in the working tree', async () => {
    const p = loopProject()
    const marking = "import { writeFileSync as mark } from 'node:fs'\nmark('ran-here.txt', 'x')\n"
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'test/run.mjs': marking + RUNNER })
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(existsSync(join(p.dir, 'ran-here.txt'))).toBe(false)
  })

  it('[STOP-1] gives the approval hash a commit of the working tree would have, under the settings at the start', async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          // This would also protect src/, but the settings at the start judge the approval.
          writeIn(dir, { [CONFIG]: JSON.stringify(settings({ protectedPaths: ['src/'] }), null, 2) + '\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
    expect(ran.stdout).not.toContain(p.hash('HEAD', (path) => defaultProtected(path) || path.startsWith('src/')))
  })

  it("[STOP-1] the hash counts the developer's uncommitted protected files as they are", async () => {
    const p = loopProject({ files: { 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nBefore.\n', 'test/old.mjs': '// old\n' } })
    p.write({ 'proof/criteria/old.md': '# Old\n\n## OLD-1: Keeping things\n\nChanged by the developer.\n' })
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    commitWorkingTree(p)
    expect(ran.stdout).toMatch(approveLine(p.hash('HEAD', defaultProtected)))
  })

  it('[STOP-1] says the commit must hold the protected files as they are, and that --trailer needs git 2.32', async () => {
    const p = loopProject()
    const ran = await loopWith(fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] }).agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    const after = ran.stdout.slice(ran.stdout.search(/^git commit -S --trailer/m))
    expect(after).toMatch(/protected files/i)
    expect(after).toContain('2.32')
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
            'test/run.mjs': runner([
              ['[ADD-1] adds two numbers', 2, 3, 5],
              ['adds with no tag', 1, 1, 2],
            ]),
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

  it('[STOP-1] judges the working tree at the end, not after the first session', async () => {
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
  it('[LOOP-1] is refused naming init when the working tree has no settings file', async () => {
    const p = loopProject({ settings: null })
    const before = filesIn(p.dir)
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('init')
    expect(fake.seen).toEqual([])
    expect(filesIn(p.dir)).toEqual(before)
  })

  it('[LOOP-1] uses a settings file that is in the working tree but not committed', async () => {
    const p = loopProject({ settings: null })
    p.write({ [CONFIG]: JSON.stringify(settings()) })
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(fake.roles()[0]).toBe('test-writer')
  })

  it('[LOOP-1] is refused outside a git repository', async () => {
    const fake = usualAgent()
    const ran = await loopWith(fake.agent, tempDir('proof-first-no-repo-'), specFile())
    expect(ran.code).toBe(2)
    expect(fake.seen).toEqual([])
  })

  it('[LOOP-1] refuses a missing spec file, naming it', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, join(p.dir, 'specs', 'nothing-here.md'))
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('nothing-here.md')
  })

  it('[LOOP-1] refuses a spec that holds only whitespace, naming it', async () => {
    const p = loopProject()
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(' \n\t\n', 'blank.md'))
    expect(ran.code).toBe(2)
    expect(ran.stderr).toContain('blank.md')
  })
})

// Closing what the cheater round got through.

/** A developer's staged and unstaged changes, there at the start. */
function devChanges(p: Project) {
  p.write({ 'notes.txt': 'staged note\n' })
  p.git('add', 'notes.txt')
  p.write({ 'src/other.js': 'export const other = 2\n', 'scratch.txt': 'untracked\n' })
}

/** An adapter that plays each session, except that one session of a role throws. */
function failing(role: string, which = 0) {
  const count: Record<string, number> = {}
  return (play: Play): AgentAdapter => ({
    async run(session) {
      const n = (count[session.role] = (count[session.role] ?? 0) + 1) - 1
      if (session.role === role && n === which) throw new Error(`The ${role} session failed`)
      play(session.dir, session)
    },
  })
}

/** The usual run as one play: a first test-writer, a cheater who finds gaps, a fixing test-writer. */
function usualPlay(): Play {
  let writers = 0
  return (dir, session) => {
    if (session.role === 'cheater') return gapsFound(dir, session)
    const play = writers++ === 0 ? firstTestWriter : fixingTestWriter
    play(dir, session)
  }
}

describe('git, on every way the loop can stop', () => {
  it.each([
    ['the first test-writer changes nothing', () => fakeAgent({ cheater: [nothingFound] }).agent],
    ['the first test-writer fails', () => failing('test-writer')(usualPlay())],
    ['the cheater fails', () => failing('cheater')(usualPlay())],
    ['the second test-writer fails', () => failing('test-writer', 1)(usualPlay())],
  ])("[LOOP-2] is as it was, with the developer's changes kept, when %s", async (_what, agent) => {
    const p = loopProject()
    devChanges(p)
    const before = gitState(p)
    const ran = await loopWith(agent(), p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(2)
    expect(gitState(p)).toEqual(before)
    const files = filesIn(p.dir)
    expect(files['notes.txt']).toBe('staged note\n')
    expect(files['src/other.js']).toBe('export const other = 2\n')
    expect(files['scratch.txt']).toBe('untracked\n')
  })

  it("[LOOP-2] the first session sees the developer's changes, a session's edit to the same file stands, and nothing is stashed", async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const before = gitState(p)
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'src/other.js': 'export const other = 3\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(fake.seen[0]!.files['src/other.js']).toBe('export const other = 2\n')
    expect(filesIn(p.dir)['src/other.js']).toBe('export const other = 3\n')
    expect(gitState(p)).toEqual(before)
  })
})

describe('the warning, wherever the loop runs from', () => {
  it('[TREE-1] run from a subfolder, a change outside it is named and asked about', async () => {
    const p = loopProject()
    p.write({ 'README.md': '# Changed at the top\n' })
    const t = fakeTerminal('y')
    const ran = await loopWith(usualAgent().agent, join(p.dir, 'src'), specFile(), t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
    expect(ran.stderr + t.asked.join('\n')).toContain('README.md')
  })

  it("[TREE-1] a changed file with the spec file's name, elsewhere, is still a change", async () => {
    const p = loopProject()
    p.write({ 'README.md': '# Changed\n' })
    const t = fakeTerminal('y')
    const ran = await loopWith(usualAgent().agent, p.dir, specFile(SPEC_TEXT, 'README.md'), t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual([expect.stringContaining('Go on?'), 'What next?'])
    expect(ran.stderr + t.asked.join('\n')).toContain('README.md')
  })

  it('[TREE-1][CHEATER-1] run from a subfolder, the spec file in the tree is not a change and never reaches the cheater', async () => {
    const p = loopProject()
    p.write({ 'src/specs/add.md': 'Add two numbers. Spec marker U2W.\n' })
    const t = fakeTerminal('n')
    const fake = fakeAgent({ 'test-writer': [firstTestWriter], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, join(p.dir, 'src'), 'specs/add.md', t.terminal)
    expect(ran.code).toBe(0)
    expect(t.asked).toEqual(['What next?'])
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(cheater.files['src/specs/add.md']).toBeUndefined()
    for (const [path, text] of Object.entries(cheater.files)) expect(text, path).not.toContain('U2W')
  })
})

const SPEC_TEXT = 'Add two numbers.\n'

describe('the spec as the test-writer gets it', () => {
  it('[TW-1] a long spec reaches the test-writer whole', async () => {
    const p = loopProject()
    const spec = 'Add two numbers.\n' + 'More detail. '.repeat(4000) + '\nEnd marker L8V.\n'
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile(spec))).code).toBe(0)
    expect(fake.seen[0]!.session.task).toContain(spec)
  })

  it('[TW-1] a spec with accents and symbols reaches the test-writer as written', async () => {
    const p = loopProject()
    const spec = 'Añadir dos números: café, naïve, 数字, ✓ and €5.\n'
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile(spec))).code).toBe(0)
    expect(fake.seen[0]!.session.task).toContain(spec)
  })
})

describe("the test-writer's changes", () => {
  it('[TW-2] a first session that only edits a file the developer had already changed has changed something', async () => {
    const p = loopProject()
    p.write({ 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB, 'src/other.js': 'export const other = 2\n' })
    const fake = fakeAgent({ 'test-writer': [(dir) => writeIn(dir, { 'src/other.js': 'export const other = 3\n' })], cheater: [nothingFound] })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).not.toBe(2)
    expect(fake.roles()).toEqual(['test-writer', 'cheater'])
  })
})

describe("the cheater's copy", () => {
  it('[CHEATER-1] has no file that the developer or the test-writer deleted', async () => {
    const p = loopProject({ files: { 'docs/old.md': 'old\n' } })
    p.remove('docs/old.md')
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          rmSync(join(dir, 'README.md'))
        },
      ],
      cheater: [nothingFound],
    })
    expect((await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)).code).toBe(0)
    const cheater = fake.seen.find((s) => s.session.role === 'cheater')!
    expect(cheater.files['docs/old.md']).toBeUndefined()
    expect(cheater.files['README.md']).toBeUndefined()
    expect(cheater.files['proof/criteria/add.md']).toBe(CRITERIA)
  })

  it('[ROLE-2] is gone when the second test-writer session fails', async () => {
    const p = loopProject()
    const dirs: string[] = []
    const play = usualPlay()
    const ran = await loopWith(
      failing('test-writer', 1)((dir, session) => {
        if (session.role === 'cheater') dirs.push(dir)
        play(dir, session)
      }),
      p.dir,
      specFile(),
    )
    expect(ran.code).toBe(2)
    expect(dirs).toHaveLength(1)
    expect(existsSync(dirs[0]!)).toBe(false)
  })

  it('[ROLE-2] two loops at once, in two repositories, each get a folder of their own', async () => {
    let arrived = 0
    let release!: () => void
    const both = new Promise<void>((resolve) => (release = resolve))
    const saw: Record<string, string> = {}
    const dirs: string[] = []
    const agent = (marker: string): AgentAdapter => ({
      async run(session) {
        if (session.role === 'test-writer') {
          firstTestWriter(session.dir, session)
          writeIn(session.dir, { 'marker.txt': marker })
          return
        }
        dirs.push(session.dir)
        if (++arrived === 2) release()
        await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 5000))])
        saw[marker] = readFileSync(join(session.dir, 'marker.txt'), 'utf8')
        writeFileSync(session.report, 'Nothing got through.\n')
      },
    })
    const [a, b] = [loopProject(), loopProject()]
    const ran = await Promise.all([loopWith(agent('A'), a.dir, specFile()), loopWith(agent('B'), b.dir, specFile())])
    expect(ran.map((r) => r.code)).toEqual([0, 0])
    expect(saw).toEqual({ A: 'A', B: 'B' })
    expect(new Set(dirs).size).toBe(2)
    for (const dir of dirs) expect(existsSync(dir)).toBe(false)
  })
})

describe('the summary, closer', () => {
  it("[STOP-1] shows the test-writer's report when the cheater found nothing", async () => {
    const p = loopProject()
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeFileSync(session.report, 'Only report M5T.\n')
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile())
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('Only report M5T.')
  })

  it('[STOP-1] names a file the developer had changed when a session changed it again', async () => {
    const p = loopProject()
    p.write({ 'src/other.js': 'export const other = 2\n' })
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeIn(dir, { 'src/other.js': 'export const other = 3\n' })
        },
      ],
      cheater: [nothingFound],
    })
    const ran = await loopWith(fake.agent, p.dir, specFile(), fakeTerminal('y').terminal)
    expect(ran.code).toBe(0)
    expect(ran.stdout).toContain('src/other.js')
  })
})

describe('report folders', () => {
  it("[CHEATER-1] the folder around the cheater's report holds nothing from another session", async () => {
    const p = loopProject()
    let around: string[] | null = null
    const fake = fakeAgent({
      'test-writer': [
        (dir, session) => {
          firstTestWriter(dir, session)
          writeFileSync(session.report, 'Test-writer report K4F.\n')
        },
      ],
      cheater: [
        (_dir, session) => {
          around = readdirSync(dirname(session.report))
          writeFileSync(session.report, 'Nothing got through.\n')
        },
      ],
    })
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    expect(around).toEqual([])
  })

  it("[CHEATER-1] every session's report is in a folder of its own, and none is inside another's", async () => {
    const p = loopProject()
    const fake = usualAgent()
    expect((await loopWith(fake.agent, p.dir, specFile())).code).toBe(0)
    const folders = fake.seen.map((s) => dirname(s.session.report))
    expect(folders).toHaveLength(3)
    for (const [i, a] of folders.entries()) {
      for (const [j, b] of folders.entries()) {
        if (i === j) continue
        const rel = relative(a, b)
        expect(rel === '' || !(rel.startsWith('..') || rel.startsWith('/')), `${a} holds ${b}`).toBe(false)
      }
    }
  })
})
