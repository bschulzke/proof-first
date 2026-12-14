// Helpers for the loop tests: a project set up for proof-first, a fake agent
// adapter that plays each role with canned work, and readers for what the
// loop left behind.
//
// Written from the criteria in proof/criteria/loop.md, not from the code under test.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach } from 'vitest'
import { runLoop } from '../../src/loop.js'
import type { AgentAdapter, Role, Session, Terminal } from '../../src/types.js'
import { CONFIG, CRITERIA, RUNNER, STUB, createFixture, type Fixture, runner, settings } from './fixture.js'

export const SKILLS = join(dirname(fileURLToPath(import.meta.url)), '../../skills')
export const skill = (role: Role) => readFileSync(join(SKILLS, `${role}.md`), 'utf8')
/** A role's skill, or null when the package has none for it yet. */
export const skillOrNull = (role: Role): string | null => (existsSync(join(SKILLS, `${role}.md`)) ? skill(role) : null)

export const SPEC = 'Add two numbers.\n\nadd(a, b) returns their sum, negatives included.  \n'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

export function tempDir(prefix = 'proof-first-loop-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  made.push(dir)
  return dir
}

/** A project with settings committed, ready for the loop. */
export function loopProject(options: { settings?: Record<string, unknown> | null; files?: Record<string, string> } = {}): Fixture {
  const fixture = createFixture()
  made.push(fixture.dir)
  const config = options.settings === undefined ? settings() : options.settings
  fixture.write({
    'README.md': '# Adding\n',
    'src/other.js': 'export const other = 1\n',
    ...(config ? { [CONFIG]: JSON.stringify(config, null, 2) + '\n' } : {}),
    ...options.files,
  })
  fixture.commit('Start the project')
  return fixture
}

/** Writes a spec file outside the project and returns its path. */
export function specFile(text = SPEC, name = 'add.md'): string {
  const file = join(tempDir('proof-first-spec-'), name)
  writeFileSync(file, text)
  return file
}

/** What a session saw when it started, recorded by the fake adapter. */
export interface Seen {
  session: Session
  /** Every file in its folder except .git, with its text. */
  files: Record<string, string>
  /** Whether its folder has .git at the top. */
  hasGit: boolean
  /** The branch checked out in its folder, if it's a git checkout. */
  branch: string | null
}

export type Play = (dir: string, session: Session) => void

/** Writes files into a session's folder. */
export function writeIn(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
}

/** The usual first test-writer: one criterion, two tests and a stub. */
export const firstTestWriter: Play = (dir) =>
  writeIn(dir, { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': STUB })

export const GAP_1 = '- [ADD-1] returns a + b only when both are positive, and no test adds a positive to a negative.'
export const GAP_2 = '- [ADD-1] returns 5 for 2 and 3 without adding.'

/** A cheater that reports two gaps. */
export const gapsFound: Play = (_dir, session) => writeFileSync(session.report, `Two cheats got through.\n${GAP_1}\n${GAP_2}\n`)

/** A cheater that reports nothing got through. */
export const nothingFound: Play = (_dir, session) => writeFileSync(session.report, 'Nothing got through.\n')

/** A second test-writer that adds a criterion and a test. */
export const fixingTestWriter: Play = (dir, session) => {
  writeIn(dir, {
    'proof/criteria/add.md': CRITERIA + '\n## ADD-2: Adding a positive and a negative\n\n2 plus -3 is -1.\n',
    'test/run.mjs': runner([
      ['[ADD-1] adds two numbers', 2, 3, 5],
      ['[ADD-1] adds negatives', -2, -3, -5],
      ['[ADD-2] adds a positive and a negative', 2, -3, -1],
    ]),
  })
  writeFileSync(session.report, 'Left open: nothing.\n')
}

export interface Fake {
  agent: AgentAdapter
  seen: Seen[]
  roles: () => Role[]
}

/** A reviewer that finds nothing (REV-2). */
export const cleanReview: Play = (_dir, session) => writeFileSync(session.report, 'Nothing to report.\n')

/**
 * A fake adapter. Each role's plays run in turn, one per session; a role with
 * no play left does nothing, except the reviewer, which then finds nothing.
 */
export function fakeAgent(plays: Partial<Record<Role, Play[]>> = {}): Fake {
  const seen: Seen[] = []
  const used: Record<Role, number> = { 'test-writer': 0, cheater: 0, implementer: 0, reviewer: 0 }
  const agent: AgentAdapter = {
    async run(session) {
      seen.push({ session: { ...session }, files: filesIn(session.dir), hasGit: existsSync(join(session.dir, '.git')), branch: branchOf(session.dir) })
      const play = plays[session.role]?.[used[session.role]++] ?? (session.role === 'reviewer' ? cleanReview : undefined)
      play?.(session.dir, session)
    },
  }
  return { agent, seen, roles: () => seen.map((s) => s.session.role) }
}

/** The usual run: a first test-writer, a cheater who finds gaps, and a fixing test-writer. */
export function usualAgent(): Fake {
  return fakeAgent({ 'test-writer': [firstTestWriter, fixingTestWriter], cheater: [gapsFound] })
}

function branchOf(dir: string): string | null {
  try {
    return execFileSync('git', ['branch', '--show-current'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

/** Every file in a folder except .git, with its text. */
export function filesIn(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const full = join(folder, entry.name)
      if (entry.name === '.git') continue
      if (entry.isDirectory()) walk(full)
      else files[relative(dir, full)] = readFileSync(full, 'utf8')
    }
  }
  walk(dir)
  return files
}

export interface Looped {
  code: number
  stdout: string
  stderr: string
  output: string
}

/** Runs the loop with an adapter, in a folder, with a terminal when one is given. */
export async function loopWith(agent: AgentAdapter, cwd: string, spec: string, terminal?: Terminal): Promise<Looped> {
  const out: string[] = []
  const err: string[] = []
  const code = await runLoop({ cwd, spec, agent, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(terminal ? { terminal } : {}) })
  return { code, stdout: out.join(''), stderr: err.join(''), output: out.join('') + err.join('') }
}

/** The files of a commit, with their text. */
export function filesAt(fixture: Fixture, ref: string): Record<string, string> {
  const files: Record<string, string> = {}
  for (const path of fixture.git('ls-tree', '-r', '--name-only', ref).split('\n').filter(Boolean)) {
    files[path] = execFileSync('git', ['show', `${ref}:${path}`], { cwd: fixture.dir, encoding: 'utf8' })
  }
  return files
}

/** The fake terminal's spinner: each start and stop, in order, and whether one is running now. */
export interface Spinner {
  events: { kind: 'start' | 'stop'; at: number }[]
  on: () => boolean
}

/** One menu shown in the fake terminal. */
export interface Asked {
  question: string
  choices: string[]
  initial: number
  /** Whether the spinner was running when it was asked. */
  spinner: boolean
}

/**
 * A terminal that gives these answers in turn, then reports that input ended.
 * An answer is a choice's label, "y" for the first choice, "n" for the last,
 * "" for the one highlighted at first, or null for cancelling.
 */
export function fakeTerminal(...answers: (string | null)[]): { terminal: Terminal; asked: string[]; menus: Asked[]; spinner: Spinner } {
  const asked: string[] = []
  const menus: Asked[] = []
  const left = [...answers]
  const spinner: Spinner = { events: [], on: () => spinner.events.filter((e) => e.kind === 'start').length - spinner.events.filter((e) => e.kind === 'stop').length > 0 }
  return {
    asked,
    menus,
    spinner,
    terminal: {
      busy() {
        spinner.events.push({ kind: 'start', at: Date.now() })
        let stopped = false
        return () => {
          if (stopped) return
          stopped = true
          spinner.events.push({ kind: 'stop', at: Date.now() })
        }
      },
      async choose(question, choices, initial) {
        asked.push(question)
        menus.push({ question, choices, initial, spinner: spinner.on() })
        if (left.length === 0) return null
        const answer = left.shift()!
        if (answer === null) return null
        if (answer === '') return initial
        if (answer === 'y') return 0
        if (answer === 'n') return choices.length - 1
        const at = choices.findIndex((c) => c.toLowerCase() === answer.toLowerCase())
        if (at === -1) throw new Error(`No choice "${answer}" in ${JSON.stringify(choices)}`)
        return at
      },
    },
  }
}

/** Commits the whole working tree, as the developer would after the loop, and returns the commit. */
export function commitWorkingTree(fixture: Fixture): string {
  return fixture.commit('Commit what the loop wrote')
}

/** The commits on a branch after the start commit, oldest first. */
export function commitsAfter(fixture: Fixture, start: string, branch: string): string[] {
  const out = fixture.git('rev-list', '--reverse', `${start}..${branch}`)
  return out === '' ? [] : out.split('\n')
}
