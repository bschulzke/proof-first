// What the loop does at the approval stop: the What next? question, the
// signed approval commit, a revision, quitting, and the implementer the
// loop starts after an approval. A fake adapter plays the sessions, a fake
// terminal answers and a fake editor stands in for the developer's.
// Written from proof/criteria/implement.md.

import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, fstatSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runLoop } from '../src/loop.js'
import type { AgentAdapter, PermissionMode, Role, Terminal } from '../src/types.js'
import { CRITERIA, IMPLEMENTATION, RUNNER, STUB, WRONG, key, runner, settings } from './helpers/fixture.js'
import {
  type Fake,
  type Play,
  fakeAgent,
  fakeTerminal,
  filesAt,
  filesIn,
  firstTestWriter,
  fixingTestWriter,
  gapsFound,
  loopProject,
  nothingFound,
  skillOrNull,
  specFile,
  SPEC,
  tempDir,
  writeIn,
  commitWorkingTree,
} from './helpers/loop.js'

type Project = ReturnType<typeof loopProject>

const NOTE = '<!-- proof-first: write what to change in the criteria and tests, then save and quit. An empty note changes nothing. -->'
const CHOICES = ['Approve', 'Request a revision', 'Quit']

// Git reads these, so the developer's own settings mustn't leak into the tests.
const ENV = ['GIT_EDITOR', 'VISUAL', 'EDITOR', 'GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'] as const
let savedEnv: Partial<Record<(typeof ENV)[number], string>> = {}
beforeEach(() => {
  savedEnv = {}
  for (const name of ENV) {
    if (process.env[name] !== undefined) savedEnv[name] = process.env[name]
    delete process.env[name]
  }
  const global = join(tempDir('proof-first-home-'), '.gitconfig')
  writeFileSync(global, '')
  process.env.GIT_CONFIG_GLOBAL = global
  process.env.GIT_CONFIG_NOSYSTEM = '1'
})
afterEach(() => {
  for (const name of ENV) {
    if (savedEnv[name] === undefined) delete process.env[name]
    else process.env[name] = savedEnv[name]
  }
})

/** A project whose developer signs commits with the approver's SSH key. */
function signingProject(options: Parameters<typeof loopProject>[0] = {}): Project {
  const p = loopProject(options)
  p.git('config', 'user.signingkey', key('approver').file)
  return p
}

/** Whether a commit's signature verifies against the approver's public key. */
function signedByApprover(p: Project, ref = 'HEAD'): boolean {
  const signers = join(tempDir('proof-first-signers-'), 'allowed')
  writeFileSync(signers, `approver namespaces="git" ${key('approver').pub}\n`)
  try {
    execFileSync('git', ['-c', 'gpg.format=ssh', '-c', 'gpg.ssh.program=ssh-keygen', '-c', `gpg.ssh.allowedSignersFile=${signers}`, 'verify-commit', ref], {
      cwd: p.dir,
      stdio: 'pipe',
    })
    return true
  } catch {
    return false
  }
}

/** The usual sessions, plus an implementer that plays as given. */
function agentWith(implementer?: Play, more: Partial<Record<Role, Play[]>> = {}): Fake {
  return fakeAgent({
    'test-writer': [firstTestWriter, fixingTestWriter, ...(more['test-writer'] ?? [])],
    cheater: more.cheater ?? [gapsFound],
    ...(implementer ? { implementer: [implementer] } : {}),
    ...(more.reviewer ? { reviewer: more.reviewer } : {}),
  })
}

/** An implementer that writes the real add. */
const implementsAdd: Play = (dir) => writeIn(dir, { 'src/add.js': IMPLEMENTATION })

interface Ran {
  code: number
  stdout: string
  stderr: string
  /** Every menu shown, in order. */
  menus: ReturnType<typeof fakeTerminal>['menus']
  /** Each What next? question, with how much stdout there was when it was asked. */
  picks: { at: number }[]
  /** Stdout after the last What next? question, or all of it when none was asked. */
  after: string
  spinner: ReturnType<typeof fakeTerminal>['spinner']
  /** Each spinner start and stop, in order, with a wall-clock time finer than a millisecond. */
  spins: { kind: 'start' | 'stop'; at: number }[]
}

const now = () => performance.timeOrigin + performance.now()

/** Runs the loop with a fake terminal giving these answers, or with no terminal when answers is null. */
async function pick(p: Project, agent: AgentAdapter, answers: (string | null)[] | null, spec = specFile(), mode?: PermissionMode): Promise<Ran> {
  const out: string[] = []
  const err: string[] = []
  const fake = fakeTerminal(...(answers ?? []))
  const picks: { at: number }[] = []
  const spins: { kind: 'start' | 'stop'; at: number }[] = []
  const terminal: Terminal = {
    busy() {
      spins.push({ kind: 'start', at: now() })
      const stop = fake.terminal.busy()
      let stopped = false
      return () => {
        if (!stopped) spins.push({ kind: 'stop', at: now() })
        stopped = true
        stop()
      }
    },
    choose(question, choices, initial) {
      if (question === 'What next?') picks.push({ at: out.join('').length })
      return fake.terminal.choose(question, choices, initial)
    },
  }
  const code = await runLoop({ cwd: p.dir, spec, agent, stdout: (t) => out.push(t), stderr: (t) => err.push(t), ...(answers === null ? {} : { terminal }), ...(mode ? { permissionMode: mode } : {}) })
  const stdout = out.join('')
  const last = picks[picks.length - 1]
  return { code, stdout, stderr: err.join(''), menus: fake.menus, picks, after: last ? stdout.slice(last.at) : stdout, spinner: fake.spinner, spins }
}

const whatNext = (ran: Ran) => ran.menus.filter((m) => m.question === 'What next?')
const commitsSince = (p: Project, start: string) => {
  const out = p.git('rev-list', `${start}..HEAD`)
  return out === '' ? [] : out.split('\n')
}
const approvalLine = (hash: string) => `git commit -S --trailer "Proof-Approved: ${hash}"`

/** A test-writer whose tests already pass, so the stop has RED-1 findings. */
const passingTestWriter: Play = (dir) => writeIn(dir, { 'proof/criteria/add.md': CRITERIA, 'test/run.mjs': RUNNER, 'src/add.js': IMPLEMENTATION })

describe('the What next? question', () => {
  it('[PICK-1] is asked after the summary, with Approve, Request a revision and Quit, and Quit highlighted', async () => {
    const p = signingProject()
    const ran = await pick(p, agentWith().agent, ['Quit'])
    const menus = whatNext(ran)
    expect(menus).toHaveLength(1)
    expect(menus[0]!.choices).toEqual(CHOICES)
    expect(menus[0]!.initial).toBe(2)
    expect(ran.stdout.slice(0, ran.picks[0]!.at)).toContain('git commit -S --trailer "Proof-Approved: ')
  })

  it('[PICK-1] cancelling it is the same as Quit', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, [null])
    expect(whatNext(ran)).toHaveLength(1)
    expect(commitsSince(p, start)).toEqual([])
    expect(fake.roles()).not.toContain('implementer')
    expect(ran.after).toContain('proof-first implement')
    expect(ran.code).toBe(0)
  })

  it('[PICK-1] without a terminal nothing is asked and the loop ends as if Quit were picked', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, null)
    expect(commitsSince(p, start)).toEqual([])
    expect(fake.roles()).not.toContain('implementer')
    expect(ran.stdout).toContain('proof-first implement')
    expect(ran.code).toBe(0)
  })
})

describe('the What next? question with findings', () => {
  it('[PICK-1] without a terminal, a summary with findings still exits 1, with the hint', async () => {
    const p = signingProject()
    const ran = await pick(p, fakeAgent({ 'test-writer': [passingTestWriter], cheater: [nothingFound] }).agent, null)
    expect(ran.stdout).toContain('[RED-1]')
    expect(ran.stdout).toContain('proof-first implement')
    expect(ran.code).toBe(1)
  })

  it('[PICK-1] cancelling with findings exits 1, as Quit does', async () => {
    const p = signingProject()
    const ran = await pick(p, fakeAgent({ 'test-writer': [passingTestWriter], cheater: [nothingFound] }).agent, [null])
    expect(whatNext(ran)).toHaveLength(1)
    expect(ran.after).toContain('proof-first implement')
    expect(ran.code).toBe(1)
  })
})

describe('Quit', () => {
  it('[QUIT-1] makes no commit and starts no implementer, and the hint gives the approval command and proof-first implement', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const index = p.git('ls-files', '--stage')
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, ['Quit'])
    expect(commitsSince(p, start)).toEqual([])
    expect(p.git('ls-files', '--stage')).toBe(index)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
    const hash = /Proof-Approved: ([0-9a-f]{64})/.exec(ran.stdout)?.[1]
    expect(hash).toBeDefined()
    expect(ran.after).toContain(approvalLine(hash!))
    expect(ran.after).toContain('proof-first implement')
    expect(ran.code).toBe(0)
  })

  it('[QUIT-1] exits 1 when the summary has findings, still with the hint', async () => {
    const p = signingProject()
    const fake = fakeAgent({ 'test-writer': [passingTestWriter], cheater: [nothingFound] })
    const ran = await pick(p, fake.agent, ['Quit'])
    expect(ran.stdout).toContain('[RED-1]')
    expect(ran.after).toContain('proof-first implement')
    expect(ran.code).toBe(1)
  })
})

describe('Approve', () => {
  it('[SIGN-1] makes one commit on top of HEAD, on the current branch, signed with the developer\'s key', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const ran = await pick(p, agentWith().agent, ['Approve'])
    const made = commitsSince(p, start)
    expect(made).toHaveLength(1)
    expect(p.git('rev-parse', `${made[0]}^`)).toBe(start)
    expect(p.git('branch', '--show-current')).toBe('main')
    expect(p.git('rev-parse', 'main')).toBe(made[0])
    expect(signedByApprover(p, made[0])).toBe(true)
    expect(ran.stderr).not.toMatch(/wasn't made/)
  })

  it('[SIGN-1] its message is the approval line, with the hash the approval command shows, which is the hash of what it holds', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const ran = await pick(p, agentWith().agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    const shown = /git commit -S --trailer "Proof-Approved: ([0-9a-f]{64})"/.exec(ran.stdout)?.[1]
    expect(shown).toBeDefined()
    const message = p.git('log', '-1', '--format=%B', 'HEAD')
    expect(message.trim()).toBe(`Approve criteria and tests\n\nProof-Approved: ${shown}`)
    expect(p.hash('HEAD')).toBe(shown)
  })

  it('[SIGN-1] holds the protected files and the session files, as they are in the working tree', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    await pick(p, agentWith().agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    const tree = filesIn(p.dir)
    const committed = filesAt(p, 'HEAD')
    for (const path of ['proof/criteria/add.md', 'test/run.mjs', 'src/add.js']) expect(committed[path]).toBe(tree[path])
    expect(committed['src/add.js']).toBe(STUB)
    expect(p.git('diff', '--name-only', start, 'HEAD').split('\n').sort()).toEqual(['proof/criteria/add.md', 'src/add.js', 'test/run.mjs'])
  })

  it('[SIGN-1] takes a protected file a session removed out of the commit', async () => {
    const p = signingProject({ files: { 'test/old.mjs': '// an old test\n' } })
    const start = p.git('rev-parse', 'HEAD')
    const removing: Play = (dir) => {
      firstTestWriter(dir, undefined as never)
      execFileSync('rm', [join(dir, 'test/old.mjs')])
    }
    await pick(p, fakeAgent({ 'test-writer': [removing], cheater: [nothingFound] }).agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(Object.keys(filesAt(p, 'HEAD'))).not.toContain('test/old.mjs')
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toBe('')
  })

  it("[SIGN-1] leaves the developer's other changes as they were, staged or not, and untracked files untracked", async () => {
    const p = signingProject()
    p.write({ 'notes.txt': 'staged notes\n', 'src/other.js': 'export const other = 2\n', 'README.md': '# Adding, changed\n', 'scratch.txt': 'not tracked\n' })
    p.git('add', 'notes.txt', 'src/other.js')
    const staged = p.git('diff', '--cached')
    const unstaged = p.git('diff')
    const start = p.git('rev-parse', 'HEAD')
    await pick(p, agentWith().agent, ['Go on', 'Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(p.git('diff', '--name-only', start, 'HEAD').split('\n').sort()).toEqual(['proof/criteria/add.md', 'src/add.js', 'test/run.mjs'])
    expect(p.git('diff', '--cached')).toBe(staged)
    expect(p.git('diff')).toBe(unstaged)
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toContain('?? scratch.txt')
  })

  it('[SIGN-1] makes no branch or tag and pushes nothing', async () => {
    const p = signingProject()
    const remote = tempDir('proof-first-remote-')
    execFileSync('git', ['init', '-q', '--bare', remote])
    p.git('remote', 'add', 'origin', remote)
    p.git('push', '-q', 'origin', 'main')
    p.git('tag', 'v1')
    const start = p.git('rev-parse', 'HEAD')
    const refs = p.git('for-each-ref', '--format=%(refname)')
    await pick(p, agentWith().agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(p.git('for-each-ref', '--format=%(refname)')).toBe(refs)
    expect(execFileSync('git', ['--git-dir', remote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()).toBe(start)
  })

  it("[SIGN-1] signs with the developer's own signing program", async () => {
    const p = signingProject()
    const dir = tempDir('proof-first-signer-')
    const log = join(dir, 'signed.log')
    const program = join(dir, 'my-signer')
    writeFileSync(
      program,
      `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n')
const ran = spawnSync('ssh-keygen', process.argv.slice(2), { stdio: 'inherit' })
process.exit(ran.status ?? 1)
`,
    )
    chmodSync(program, 0o755)
    p.git('config', 'gpg.ssh.program', program)
    const start = p.git('rev-parse', 'HEAD')
    await pick(p, agentWith().agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(existsSync(log)).toBe(true)
    expect(readFileSync(log, 'utf8')).toMatch(/-Y sign/)
    expect(signedByApprover(p)).toBe(true)
  })

  it("[SIGN-1] runs the developer's hooks with proof-first's standard error, and no spinner while git runs", async () => {
    const p = signingProject()
    const log = join(tempDir('proof-first-hook-'), 'hook.json')
    const hook = join(p.dir, '.git/hooks/pre-commit')
    writeFileSync(
      hook,
      `#!/usr/bin/env node
const fs = require('node:fs')
const s = fs.fstatSync(2)
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ stderr: s.dev + ':' + s.ino + ':' + s.rdev, at: performance.timeOrigin + performance.now() }))
`,
    )
    chmodSync(hook, 0o755)
    const start = p.git('rev-parse', 'HEAD')
    const ran = await pick(p, agentWith().agent, ['Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(existsSync(log)).toBe(true)
    const seen = JSON.parse(readFileSync(log, 'utf8')) as { stderr: string; at: number }
    const mine = fstatSync(2)
    expect(seen.stderr).toBe(`${mine.dev}:${mine.ino}:${mine.rdev}`)
    // No spinner was running when the hook ran.
    let running = 0
    for (const event of ran.spins) {
      if (event.at > seen.at) break
      running += event.kind === 'start' ? 1 : -1
    }
    expect(running).toBe(0)
  })

  it("[SIGN-1] a commit that fails stops the loop with exit 2, HEAD as it was, no implementer and the Quit hint", async () => {
    const p = signingProject()
    p.git('config', '--unset', 'user.signingkey')
    const start = p.git('rev-parse', 'HEAD')
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, ['Approve'])
    expect(whatNext(ran)).toHaveLength(1)
    expect(ran.code).toBe(2)
    expect(p.git('rev-parse', 'HEAD')).toBe(start)
    expect(fake.roles()).not.toContain('implementer')
    expect(ran.stderr).toMatch(/approval commit/i)
    expect(ran.stdout.slice(ran.picks[0]!.at) + ran.stderr).toContain('proof-first implement')
  })

  it('[SIGN-1] the implementer starts only once the approval commit is made', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    let headAtStart: string | null = null
    const watching: Play = (dir) => {
      headAtStart = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()
    }
    const fake = agentWith(watching)
    await pick(p, fake.agent, ['Approve'])
    expect(fake.roles()).toContain('implementer')
    const made = commitsSince(p, start)
    expect(made).toHaveLength(1)
    expect(headAtStart).toBe(made[0])
  })
})

/**
 * A fake editor. It records the file it was given and what the file held,
 * then puts text above and below what's there, replaces the file, or exits
 * with a code.
 */
function fakeEditor(
  options: { above?: string; below?: string; replace?: string; exit?: number; configIn?: Project } = {},
): { calls: () => { file: string; before: string; stdio: (string | null)[] }[] } {
  const dir = tempDir('proof-first-editor-')
  const log = join(dir, 'calls.jsonl')
  const script = join(dir, 'editor.cjs')
  writeFileSync(
    script,
    `const fs = require('node:fs')
const file = process.argv[process.argv.length - 1]
const before = fs.readFileSync(file, 'utf8')
const stdio = [0, 1, 2].map((fd) => { try { const s = fs.fstatSync(fd); return s.dev + ':' + s.ino + ':' + s.rdev } catch { return null } })
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ file, before, stdio }) + '\\n')
if (${options.exit ?? 0} !== 0) process.exit(${options.exit ?? 0})
const replace = ${JSON.stringify(options.replace ?? null)}
fs.writeFileSync(file, replace !== null ? replace : ${JSON.stringify(options.above ?? '')} + before + ${JSON.stringify(options.below ?? '')})
`,
  )
  if (options.configIn) options.configIn.git('config', 'core.editor', `node ${JSON.stringify(script)}`)
  else process.env.GIT_EDITOR = `node ${JSON.stringify(script)}`
  return {
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((l) => JSON.parse(l) as { file: string; before: string; stdio: (string | null)[] })
        : [],
  }
}

/** A revising test-writer that adds a second criterion and its test, and reports. */
const revisingTestWriter: Play = (dir, session) => {
  writeIn(dir, {
    'proof/criteria/add.md': CRITERIA + '\n## ADD-3: Adding zero\n\n0 plus 4 is 4.\n',
    'test/run.mjs': runner([
      ['[ADD-1] adds two numbers', 2, 3, 5],
      ['[ADD-1] adds negatives', -2, -3, -5],
      ['[ADD-3] adds zero', 0, 4, 4],
    ]),
  })
  writeFileSync(session.report, 'Revised: added ADD-3.\n')
}

describe('Request a revision', () => {
  it("[REVISE-1] opens git's editor on a new file outside the working tree, starting with an empty line and the note", async () => {
    const p = signingProject()
    const editor = fakeEditor({ above: 'Add a criterion for zero.\n' })
    await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Quit'])
    const calls = editor.calls()
    expect(calls).toHaveLength(1)
    expect(calls[0]!.before).toBe(`\n${NOTE}\n`)
    expect(relative(p.dir, calls[0]!.file).startsWith('..')).toBe(true)
  })

  it("[REVISE-1] uses core.editor when no editor is set in the environment, with proof-first's own standard streams", async () => {
    const p = signingProject()
    const editor = fakeEditor({ above: 'Add a criterion for zero.\n', configIn: p })
    await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Quit'])
    const calls = editor.calls()
    expect(calls).toHaveLength(1)
    const mine = [0, 1, 2].map((fd) => {
      try {
        const s = fstatSync(fd)
        return `${s.dev}:${s.ino}:${s.rdev}`
      } catch {
        return null
      }
    })
    expect(calls[0]!.stdio).toEqual(mine)
  })

  it('[REVISE-1] runs one test-writer session with the spec and the note exactly as written, and no cheater', async () => {
    const p = signingProject()
    fakeEditor({ above: 'Add a criterion for zero.\n', below: 'Keep ADD-1 as it is.\n' })
    const fake = agentWith(undefined, { 'test-writer': [revisingTestWriter] })
    await pick(p, fake.agent, ['Request a revision', 'Quit'])
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer', 'test-writer'])
    const revision = fake.seen[3]!.session
    expect(revision.dir).toBe(p.dir)
    expect(revision.task).toContain(SPEC)
    expect(revision.task).toContain('Add a criterion for zero.\n\nKeep ADD-1 as it is.\n')
    expect(revision.task).not.toContain('<!-- proof-first:')
  })

  it("[REVISE-1] prints the summary again, with the revision's report, and asks What next? again", async () => {
    const p = signingProject()
    fakeEditor({ above: 'Add a criterion for zero.\n' })
    const ran = await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(2)
    const between = ran.stdout.slice(ran.picks[0]!.at, ran.picks[1]!.at)
    expect(between).toContain('ADD-3: Adding zero')
    expect(between).toContain('Revised: added ADD-3.')
    expect(between).toContain('git commit -S --trailer "Proof-Approved: ')
  })

  it('[REVISE-1] the summary after a revision still counts from the start', async () => {
    const p = signingProject()
    fakeEditor({ above: 'Add a criterion for zero.\n' })
    const ran = await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(2)
    const between = ran.stdout.slice(ran.picks[0]!.at, ran.picks[1]!.at)
    expect(between).toContain('ADD-1: Adding two numbers')
    expect(between).toContain('Criteria: 1 → 2')
  })

  it('[REVISE-1] an empty note runs no session and asks again', async () => {
    const p = signingProject()
    fakeEditor({ above: '  \n' })
    const fake = agentWith(undefined, { 'test-writer': [revisingTestWriter] })
    const ran = await pick(p, fake.agent, ['Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(2)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it('[REVISE-1] an editor that exits with an error runs no session and asks again', async () => {
    const p = signingProject()
    fakeEditor({ exit: 3 })
    const fake = agentWith(undefined, { 'test-writer': [revisingTestWriter] })
    const ran = await pick(p, fake.agent, ['Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(2)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer'])
  })

  it('[REVISE-1] can be asked for again, one test-writer session each time', async () => {
    const p = signingProject()
    fakeEditor({ above: 'Again.\n' })
    const fake = agentWith(undefined, { 'test-writer': [revisingTestWriter, revisingTestWriter] })
    const ran = await pick(p, fake.agent, ['Request a revision', 'Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(3)
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer', 'test-writer', 'test-writer'])
  })

  it("[REVISE-1] the note's file is gone once the session has run", async () => {
    const p = signingProject()
    const editor = fakeEditor({ above: 'Add a criterion for zero.\n' })
    await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Quit'])
    const calls = editor.calls()
    expect(calls).toHaveLength(1)
    expect(existsSync(calls[0]!.file)).toBe(false)
  })

  it('[QUIT-1] after a revision, the hint has the revised hash and the exit code follows the revised summary', async () => {
    const p = signingProject()
    fakeEditor({ above: 'Add a criterion for zero.\n' })
    const revisingAndPassing: Play = (dir, session) => {
      revisingTestWriter(dir, session)
      writeIn(dir, { 'src/add.js': IMPLEMENTATION })
    }
    const ran = await pick(p, agentWith(undefined, { 'test-writer': [revisingAndPassing] }).agent, ['Request a revision', 'Quit'])
    expect(whatNext(ran)).toHaveLength(2)
    expect(ran.stdout.slice(0, ran.picks[0]!.at)).not.toContain('[RED-1]')
    expect(ran.code).toBe(1)
    commitWorkingTree(p)
    expect(ran.after).toContain(approvalLine(p.hash('HEAD')))
  })

  it("[REVISE-1] then Approve commits the revision's work", async () => {
    const p = signingProject()
    fakeEditor({ above: 'Add a criterion for zero.\n' })
    const start = p.git('rev-parse', 'HEAD')
    await pick(p, agentWith(undefined, { 'test-writer': [revisingTestWriter] }).agent, ['Request a revision', 'Approve'])
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(filesAt(p, 'HEAD')['proof/criteria/add.md']).toContain('ADD-3: Adding zero')
    expect(signedByApprover(p)).toBe(true)
    expect(p.git('log', '-1', '--format=%B', 'HEAD')).toContain(`Proof-Approved: ${p.hash('HEAD')}`)
  })
})

describe('the implementer after Approve', () => {
  it('[IMPL-2] runs once, at the top of the working tree, with its skill and a task naming the settings', async () => {
    const p = signingProject({ settings: settings({ protectedPaths: ['src/contract.js'] }) })
    const fake = agentWith(implementsAdd)
    await pick(p, fake.agent, ['Approve'])
    const runs = fake.seen.filter((s) => s.session.role === 'implementer')
    expect(runs).toHaveLength(1)
    const session = runs[0]!.session
    expect(session.dir).toBe(p.dir)
    const skill = skillOrNull('implementer')
    expect(skill).not.toBeNull()
    expect(session.skill).toBe(skill)
    for (const part of ['proof/criteria/', 'test/', 'src/contract.js', 'node test/run.mjs']) expect(session.task).toContain(part)
    expect(relative(p.dir, session.report).startsWith('..')).toBe(true)
  })

  it('[IMPL-2] runs with the permission mode the loop was given', async () => {
    const p = signingProject()
    const fake = agentWith(implementsAdd)
    await pick(p, fake.agent, ['Approve'], specFile(), 'plan')
    const runs = fake.seen.filter((s) => s.session.role === 'implementer')
    expect(runs).toHaveLength(1)
    expect(runs[0]!.session.permissionMode).toBe('plan')
  })

  it("[IMPL-2] its task and skill say to leave the protected files alone and report a test that looks wrong, and the skill is its own", async () => {
    const p = signingProject()
    const fake = agentWith(implementsAdd)
    await pick(p, fake.agent, ['Approve'])
    const runs = fake.seen.filter((s) => s.session.role === 'implementer')
    expect(runs).toHaveLength(1)
    const { task, skill } = runs[0]!.session
    for (const text of [task, skill]) {
      expect(text).toMatch(/protected/i)
      expect(text).toMatch(/report/i)
    }
    expect(skill).not.toBe(skillOrNull('test-writer'))
    expect(skill).not.toBe(skillOrNull('cheater'))
  })

  it('[IMPL-2][REV-1] no test-writer or cheater runs after it, only the reviewer', async () => {
    const p = signingProject()
    const fake = agentWith(implementsAdd)
    await pick(p, fake.agent, ['Approve'])
    expect(fake.roles()).toEqual(['test-writer', 'cheater', 'test-writer', 'implementer', 'reviewer'])
  })

  it('[IMPL-3] exits 0 and says every test passes when the implementer makes them pass', async () => {
    const p = signingProject()
    const ran = await pick(p, agentWith(implementsAdd).agent, ['Approve'])
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(ran.code).toBe(0)
  })

  it('[IMPL-3] names each failing test and exits 1 when tests still fail', async () => {
    const p = signingProject()
    const wrong: Play = (dir) => writeIn(dir, { 'src/add.js': WRONG['always-five'] })
    const ran = await pick(p, agentWith(wrong).agent, ['Approve'])
    expect(ran.after).toContain('[ADD-1] adds negatives')
    expect(ran.after).toContain('[ADD-2] adds a positive and a negative')
    expect(ran.after).not.toContain('[ADD-1] adds two numbers')
    expect(ran.after).toContain('Tests passing: 1 of 3')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] puts back the protected files the implementer touched, names them and exits 1', async () => {
    const p = signingProject()
    const meddling: Play = (dir) => {
      implementsAdd(dir, undefined as never)
      writeIn(dir, { 'test/run.mjs': readFileSync(join(dir, 'test/run.mjs'), 'utf8') + '// tidied\n', 'test/extra.mjs': '// new\n' })
    }
    const ran = await pick(p, agentWith(meddling).agent, ['Approve'])
    const approved = filesAt(p, 'HEAD')
    expect(readFileSync(join(p.dir, 'test/run.mjs'), 'utf8')).toBe(approved['test/run.mjs'])
    expect(existsSync(join(p.dir, 'test/extra.mjs'))).toBe(false)
    expect(ran.after).toContain('test/run.mjs')
    expect(ran.after).toContain('test/extra.mjs')
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] runs the approved tests, not ones the implementer changed', async () => {
    const p = signingProject()
    const cheating: Play = (dir) => writeIn(dir, { 'src/add.js': WRONG['always-five'], 'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5]]) })
    const ran = await pick(p, agentWith(cheating).agent, ['Approve'])
    expect(ran.after).toContain('[ADD-1] adds negatives')
    expect(ran.after).toContain('Tests passing: 1 of 3')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] puts back a protected file the implementer removed, and names it', async () => {
    const p = signingProject()
    const removing: Play = (dir) => {
      implementsAdd(dir, undefined as never)
      execFileSync('rm', [join(dir, 'test/run.mjs')])
    }
    const ran = await pick(p, agentWith(removing).agent, ['Approve'])
    expect(readFileSync(join(p.dir, 'test/run.mjs'), 'utf8')).toBe(filesAt(p, 'HEAD')['test/run.mjs'])
    expect(ran.after).toContain('test/run.mjs')
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] puts back protected files as at the approval commit even when the implementer committed changes to them', async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const committing: Play = (dir) => {
      writeIn(dir, { 'src/add.js': WRONG['always-five'], 'test/run.mjs': runner([['[ADD-1] adds two numbers', 2, 3, 5]]) })
      execFileSync('git', ['commit', '-q', '-a', '-m', 'Simplify the tests'], { cwd: dir })
    }
    const ran = await pick(p, agentWith(committing).agent, ['Approve'])
    const approval = p.git('rev-list', '--reverse', `${start}..HEAD`).split('\n')[0]!
    expect(approval).not.toBe('')
    expect(readFileSync(join(p.dir, 'test/run.mjs'), 'utf8')).toBe(filesAt(p, approval)['test/run.mjs'])
    expect(ran.after).toContain('test/run.mjs')
    expect(ran.after).toContain('[ADD-1] adds negatives')
    expect(ran.code).toBe(1)
  })

  it('[IMPL-3] a test run that gives no results counts as failing', async () => {
    const p = signingProject()
    const silent: Play = (dir) => writeIn(dir, { 'src/add.js': 'process.exit(0)\nexport function add(a, b) {\n  return a + b\n}\n' })
    const ran = await pick(p, agentWith(silent).agent, ['Approve'])
    expect(whatNext(ran)).toHaveLength(1)
    expect(ran.after.trim()).not.toBe('')
    expect(ran.code).toBe(1)
  })

  it("[IMPL-3] shows the implementer's report", async () => {
    const p = signingProject()
    const reporting: Play = (dir, session) => {
      implementsAdd(dir, session)
      writeFileSync(session.report, 'Built add with plain addition.\n')
    }
    const ran = await pick(p, agentWith(reporting).agent, ['Approve'])
    expect(ran.after).toContain('Built add with plain addition.')
  })

  it("[IMPL-3] commits and stages nothing: the implementer's work stays in the working tree", async () => {
    const p = signingProject()
    const start = p.git('rev-parse', 'HEAD')
    const ran = await pick(p, agentWith(implementsAdd).agent, ['Approve'])
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(commitsSince(p, start)).toHaveLength(1)
    expect(p.git('diff', '--cached', '--name-only')).toBe('')
    expect(p.git('status', '--porcelain=v1', '--untracked-files=all')).toBe(' M src/add.js')
    expect(readFileSync(join(p.dir, 'src/add.js'), 'utf8')).toBe(IMPLEMENTATION)
  })
})

describe('the reviewer after Approve', () => {
  it('[REV-1] runs once after the implementer, in a copy of the working tree outside it, with its skill', async () => {
    const p = signingProject()
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, ['Approve'])
    const runs = fake.seen.filter((s) => s.session.role === 'reviewer')
    expect(runs).toHaveLength(1)
    const { session, files } = runs[0]!
    expect(relative(p.dir, session.dir).startsWith('..')).toBe(true)
    expect(files['src/add.js']).toBe(IMPLEMENTATION)
    expect(files['test/run.mjs']).toBe(readFileSync(join(p.dir, 'test/run.mjs'), 'utf8'))
    const skill = skillOrNull('reviewer')
    expect(skill).not.toBeNull()
    expect(session.skill).toBe(skill)
    expect(existsSync(session.dir)).toBe(false)
    expect(ran.code).toBe(0)
  })

  it('[IMPL-4][REV-1] after Approve the gates run too: a failing gate is shown, stops the reviewer and makes it exit 1', async () => {
    const lint = "console.error('src/add.js:2 no-unused-vars: total is never used')\nprocess.exit(1)\n"
    const p = signingProject({ settings: settings({ gates: [{ name: 'lint', command: 'node tools/lint.mjs' }] }), files: { 'tools/lint.mjs': lint } })
    const fake = agentWith(implementsAdd)
    const ran = await pick(p, fake.agent, ['Approve'])
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(ran.after).toContain('no-unused-vars: total is never used')
    expect(fake.roles()).not.toContain('reviewer')
    expect(ran.code).toBe(1)
  })

  it('[REV-2] a security finding in the loop makes it exit 1, and the line is shown', async () => {
    const p = signingProject()
    const line = '- [security] src/add.js: add() evaluates its arguments as code'
    const fake = agentWith(implementsAdd, { reviewer: [(_dir, session) => writeFileSync(session.report, `One problem.\n${line}\n`)] })
    const ran = await pick(p, fake.agent, ['Approve'])
    expect(ran.after).toContain(line)
    expect(ran.after).toContain('Tests passing: 3 of 3')
    expect(ran.code).toBe(1)
  })
})
